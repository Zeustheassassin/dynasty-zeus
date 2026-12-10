"use client";
// ============================================================
// useAutoDraftSnapshots — the board and every finished rookie draft, saved on
// their own (stage R14a of the 2026-12-02 site revamp plan; the rules are in
// lib/helpers/autoSnapshots.ts).
// ============================================================
// Reads what the app already holds, so it costs Sleeper nothing: the draft
// watch (hooks/useMyDrafts.ts: every rookie draft the user is in and each
// finished one's picks, outside Weeks 1–17), the League Overview (rosters and
// team names), the market's order of the class (pool ranks for REACH /
// VALUE) and the user's board (Scouting prospects in board order). Writes go
// to the account's own rows (league_draft_snapshots, big_board_snapshots,
// RLS auth.uid() = user_id). Only the signed-in account's watch feeds it:
// User Scout (useSpyState) has its own data and never reaches this.
// ============================================================
import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { getFcValuesRaw } from "../lib/fcValuesStore";
import { currentLeagueId } from "../lib/leagueChain";
import { normalizeRookieName } from "../lib/helpers/formatting";
import { nflDraftOver } from "../lib/helpers/draftClass";
import {
  boardFcValue, draftBoardSnapshotRows, draftBoardTiers, fcClassValues, fcSleeperValues, type DraftBoardProspect,
} from "../lib/helpers/draftBoard";
import {
  autoDraftName, boardSnapshotDue, draftKey, draftsToSave, leagueDraftSnapshotData, leagueSeasonKey, savedDraftKeys,
  uniqueName, type SavedDraftRef,
} from "../lib/helpers/autoSnapshots";
import { isStartupDraft } from "../lib/helpers/myDrafts";
import { useLeagueChainIndex } from "./useLeagueChain";
import type { MyDraftsCheck } from "./useMyDrafts";
import type { LeagueOverviewEntry, RookieBoardPlayer, SleeperLeague, SleeperPlayer } from "../lib/types";

const log = logger("hooks/useAutoDraftSnapshots");

/** A draft finished this recently waits for the market's order to load before it's saved (its REACH / VALUE flags
 *  read it); an older one is saved with whatever ranks there are (none, for a past class). */
const WAIT_FOR_MARKET_MS = 7 * 24 * 60 * 60 * 1000;

export interface UseAutoDraftSnapshotsArgs {
  supabaseUserId: string | null;
  /** Outside Weeks 1–17 with Sleeper's NFL state read (the watch runs then too). */
  enabled: boolean;
  check: MyDraftsCheck | null;
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Readonly<Record<string, LeagueOverviewEntry>>;
  /** The market's order of the class (the Live Draft Board's pool order). */
  market: readonly RookieBoardPlayer[];
  players: Readonly<Record<string, SleeperPlayer>>;
  /** The user's board: the class's Scouting prospects in board order. */
  prospects: readonly DraftBoardProspect[];
}

export interface UseAutoDraftSnapshotsReturn {
  /** League drafts saved this visit. */
  draftsSaved: number;
  /** Board snapshots written this visit. */
  boardsSaved: number;
}

interface Known {
  userId: string;
  draftKeys: Set<string>;
  draftNames: Set<string>;
  boardSavedAt: Map<string, string>;
}

type SavedDraftRow = { name: string; league: string | null; season: string | null; draft: string | null };

export function useAutoDraftSnapshots({
  supabaseUserId, enabled, check, leagues, leagueOverviewData, market, players, prospects,
}: UseAutoDraftSnapshotsArgs): UseAutoDraftSnapshotsReturn {
  const chain = useLeagueChainIndex();
  const knownRef = useRef<Known | null>(null);
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [counts, setCounts] = useState<UseAutoDraftSnapshotsReturn>({ draftsSaved: 0, boardsSaved: 0 });
  // Drafts tried this visit (saved, or failed: a failure isn't retried until the next visit).
  const triedRef = useRef(new Set<string>());
  const boardBusyRef = useRef(false);

  // What's saved already: once per account, when the watch is on.
  useEffect(() => {
    if (!enabled || !supabaseUserId) return;
    if (knownRef.current?.userId === supabaseUserId) return;
    let cancelled = false;
    Promise.all([
      supabase
        .from("league_draft_snapshots")
        .select("name,league:snapshot_data->>leagueId,season:snapshot_data->>season,draft:snapshot_data->>draftId")
        .eq("user_id", supabaseUserId),
      supabase.from("big_board_snapshots").select("name,saved_at").eq("user_id", supabaseUserId),
    ]).then(([drafts, boards]) => {
      if (cancelled) return;
      const err = drafts.error ?? boards.error;
      // Without the list nothing is saved: a draft can't be told apart from one saved by hand.
      if (err) { log.warn("saved snapshots read failed", { err: err.message }); return; }
      const rows = (drafts.data ?? []) as unknown as SavedDraftRow[];
      const refs: SavedDraftRef[] = rows.map((r) => ({ name: r.name, leagueId: r.league, season: r.season, draftId: r.draft }));
      knownRef.current = {
        userId: supabaseUserId,
        draftKeys: savedDraftKeys(refs, (id) => currentLeagueId(chain, id)),
        draftNames: new Set(refs.map((r) => r.name)),
        boardSavedAt: new Map(((boards.data ?? []) as { name: string; saved_at: string }[]).map((b) => [b.name, b.saved_at])),
      };
      setReadyFor(supabaseUserId);
    }, (e: unknown) => log.warn("saved snapshots read failed", { err: String(e) }));
    return () => { cancelled = true; };
    // The chain only maps older rows' league ids; it is read again with each save below.
  }, [enabled, supabaseUserId]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = enabled && !!supabaseUserId && readyFor === supabaseUserId;

  // ── Finished league drafts ──
  useEffect(() => {
    const known = knownRef.current;
    if (!ready || !check || !known || !supabaseUserId) return;
    const chainOf = (id: string) => currentLeagueId(chain, id);
    const due = draftsToSave(check.drafts, (id) => check.entries.get(id)?.picks.length ?? 0, known.draftKeys, triedRef.current, chainOf);
    if (!due.length) return;
    const places = new Map<string, number>();
    const byName = new Map<string, number>();
    market.forEach((r, i) => {
      if (r.player_id && !places.has(String(r.player_id))) places.set(String(r.player_id), i + 1);
      const n = r.name ? normalizeRookieName(r.name) : "";
      if (n && !byName.has(n)) byName.set(n, i + 1);
    });
    const now = Date.now();
    const work = due.filter((d) => {
      // The league's rosters and team names name the columns; wait for them.
      if (!leagueOverviewData[String(d.league_id)]) return false;
      const recent = now - (Number(d.last_picked) || now) < WAIT_FOR_MARKET_MS;
      return !(recent && market.length === 0);
    });
    if (!work.length) return;
    for (const d of work) triedRef.current.add(String(d.draft_id));
    void (async () => {
      let saved = 0;
      for (const d of work) {
        const ov = leagueOverviewData[String(d.league_id)];
        const leagueName = leagues.find((l) => l.league_id === String(d.league_id))?.name ?? ov?.league?.name ?? "League";
        const data = leagueDraftSnapshotData({
          draft: d,
          picks: check.entries.get(String(d.draft_id))?.picks ?? [],
          rosters: ov?.rosters ?? [],
          userMap: ov?.userMap ?? {},
          leagueName,
          poolRankOf: (id, name) => places.get(id) ?? byName.get(normalizeRookieName(name)) ?? 0,
          playerOf: (id) => players[id],
        });
        // A name the user (or an earlier save) already used gets a number; a clash with a row this list didn't know
        // of is tried once more under the next number.
        for (let attempt = 0; attempt < 2; attempt++) {
          const name = uniqueName(autoDraftName(leagueName, String(d.season)), known.draftNames);
          const { error } = await supabase
            .from("league_draft_snapshots")
            .insert({ user_id: supabaseUserId, name, snapshot_data: data, saved_at: new Date().toISOString() });
          if (!error) {
            known.draftNames.add(name);
            known.draftKeys.add(draftKey(String(d.draft_id)));
            known.draftKeys.add(leagueSeasonKey(currentLeagueId(chain, String(d.league_id)), String(d.season)));
            saved++;
            break;
          }
          if (error.code === "23505") { known.draftNames.add(name); continue; }
          log.error("draft snapshot save failed", { draftId: d.draft_id, err: error.message });
          break;
        }
      }
      if (saved) {
        log.info("draft snapshots saved", { saved });
        setCounts((c) => ({ ...c, draftsSaved: c.draftsSaved + saved }));
      }
    })().catch((e: unknown) => log.error("draft snapshot save failed", { err: String(e) }));
  }, [ready, check, leagueOverviewData, market, players, leagues, chain, supabaseUserId]);

  // ── The board, before and after the NFL draft ──
  useEffect(() => {
    const known = knownRef.current;
    if (!ready || !known || !supabaseUserId || boardBusyRef.current || !prospects.length) return;
    const classYear = prospects[0].draft_class_year ?? null;
    const now = new Date();
    const over = classYear != null && nflDraftOver(classYear, now);
    const due = boardSnapshotDue({
      classYear,
      ranked: prospects.filter((p) => p.overall_rank != null).length,
      dormant: !enabled,
      nflDraftOver: over,
      // The class's rookie drafts: a startup of the same season isn't one (startup draft plan S1).
      classDrafts: (check?.drafts ?? []).filter((d) => String(d.season) === String(classYear) && !isStartupDraft(d)),
      savedAt: known.boardSavedAt,
      now,
    });
    if (!due || classYear == null) return;
    boardBusyRef.current = true;
    void (async () => {
      try {
        const fcRaw = await getFcValuesRaw(2, true);
        const fc = fcClassValues(fcRaw, classYear);
        const fcById = fcSleeperValues(fcRaw);
        const rows = draftBoardSnapshotRows(prospects, draftBoardTiers([...prospects], over), (p) => boardFcValue(p, fc, fcById));
        const savedAt = new Date().toISOString();
        const { error } = await supabase
          .from("big_board_snapshots")
          .upsert({ user_id: supabaseUserId, name: due.name, snapshot_data: rows, saved_at: savedAt }, { onConflict: "user_id,name" });
        if (error) {
          log.error("board snapshot save failed", { err: error.message });
          // Not again this visit.
          known.boardSavedAt.set(due.name, savedAt);
          return;
        }
        known.boardSavedAt.set(due.name, savedAt);
        setCounts((c) => ({ ...c, boardsSaved: c.boardsSaved + 1 }));
      } catch (e: unknown) {
        log.error("board snapshot save failed", { err: String(e) });
        // Not again this visit.
        known.boardSavedAt.set(due.name, new Date().toISOString());
      } finally {
        boardBusyRef.current = false;
      }
    })();
  }, [ready, enabled, prospects, check, supabaseUserId]);

  return counts;
}
