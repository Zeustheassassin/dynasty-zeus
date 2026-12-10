"use client";
// ============================================================
// useAutoStartupSnapshots — every startup the user is in, saved on its own
// (startup draft plan S8, 2026-12-10; the rules are in
// lib/helpers/startupSnapshot.ts).
// ============================================================
// A startup is saved twice at most: its board (with the picks so far) the
// first time the app's draft watch sees it under way or finished, and its
// final picks when it is finished. Rows go to the account's own
// startup_snapshots (migration 137, RLS auth.uid() = user_id).
//
// One startup at a time. The board is the Startup Board's own
// (hooks/useStartupPool.ts → lib/helpers/startupBoard.ts), built for the
// startup's league whether or not it is the league on screen: the league's
// values, the model's saves and Sleeper's ADP list are read only while a board
// is owed (none on most visits). The save waits SETTLE_MS after the board last
// changed, so the ADP list and a rookie startup's board order are in.
//
// Costs Sleeper nothing but that ADP list: the drafts, picks and trades are
// the watch's (hooks/useMyDrafts.ts), the rosters and team names the League
// Overview's. A board with no model value on it (the model's save couldn't be
// read) is not saved: it would be FantasyCalc's order alone, and the grade a
// season on reads the two sides against each other.
// ============================================================
import { useEffect, useMemo, useRef, useState } from "react";
import { useAppSettingsContext } from "../lib/AppSettingsContext";
import { useAuth } from "../lib/AuthContext";
import { useDraftNightState } from "../lib/DraftNightContext";
import { logger } from "../lib/logger";
import { supabase } from "../lib/supabaseclient";
import { draftPickOrder } from "../lib/helpers/myDrafts";
import { getCurrentNflWeek } from "../lib/helpers/season";
import { startupBoard } from "../lib/helpers/startupBoard";
import { readStartup } from "../lib/helpers/startupClass";
import {
  buildStartupSnapshot, isStartupSnapshot, startupSaveKey, startupsToSave, withFinalPicks,
  type StartupSnapshotData, type StartupSnapshotStatus,
} from "../lib/helpers/startupSnapshot";
import type { LeagueOverviewEntry, SleeperLeague, SleeperNFLState, SleeperUser } from "../lib/types";
import { useStartupPool } from "./useStartupPool";

const log = logger("hooks/useAutoStartupSnapshots");

/** The board is saved once it has stood unchanged this long (Sleeper's ADP list and a rookie startup's board order
 *  arrive after the first build). */
export const STARTUP_SAVE_SETTLE_MS = 5_000;

export interface UseAutoStartupSnapshotsArgs {
  /** The Sleeper user (null: signed out of Sleeper, or User Scout). */
  user: Pick<SleeperUser, "user_id"> | null;
  leagues: readonly SleeperLeague[];
  /** Every league's rosters and team names (the League Overview). */
  leagueOverviewData: Readonly<Record<string, LeagueOverviewEntry>>;
  nflState: SleeperNFLState | null;
}

interface Known { userId: string; status: Map<string, StartupSnapshotStatus> }

export function useAutoStartupSnapshots({ user, leagues, leagueOverviewData, nflState }: UseAutoStartupSnapshotsArgs): { saved: number } {
  const { supabaseUser } = useAuth();
  const { settings } = useAppSettingsContext();
  const night = useDraftNightState();
  const check = night.watch.check;
  const accountId = supabaseUser?.id ?? null;
  const on = !!accountId && !!user?.user_id && !!check;

  // What is saved already (null until read), and the saves tried this visit (done, or failed: a failure waits for the
  // next visit). Both change only when a save ends, which is what moves on to the next startup owed.
  const [known, setKnown] = useState<Known | null>(null);
  const [tried, setTried] = useState<ReadonlySet<string>>(() => new Set<string>());
  const busyRef = useRef(false);
  const [saved, setSaved] = useState(0);

  // What is saved already: once per account, the first time the watch has anything.
  useEffect(() => {
    if (!on || !accountId) return;
    let cancelled = false;
    supabase.from("startup_snapshots").select("draft_id,status").eq("user_id", accountId).then(({ data, error }) => {
      if (cancelled) return;
      // Without the list nothing is saved (a board must never be written over). Until migration 137 runs this is the
      // one line the feature logs.
      if (error) { log.warn("saved startups read failed", { err: error.message }); return; }
      const status = new Map<string, StartupSnapshotStatus>();
      for (const r of (data ?? []) as { draft_id: string; status: StartupSnapshotStatus }[]) status.set(String(r.draft_id), r.status === "done" ? "done" : "live");
      setKnown({ userId: accountId, status });
    }, (e: unknown) => log.warn("saved startups read failed", { err: String(e) }));
    return () => { cancelled = true; };
  }, [on, accountId]);

  const ready = on && known?.userId === accountId;

  // The startup to save now: the first one owed whose league the overview has loaded (its rosters and team names).
  const next = useMemo(() => {
    if (!ready || !check || !known) return null;
    const due = startupsToSave(check.drafts, (id) => check.entries.get(id)?.picks.length ?? 0, known.status, tried, check.checkedAt);
    return due.find((d) => !!leagueOverviewData[String(d.draft.league_id)]?.rosters?.length) ?? null;
  }, [ready, check, known, tried, leagueOverviewData]);

  const draft = next?.draft ?? null;
  const leagueId = draft ? String(draft.league_id) : null;
  const overview = leagueId ? leagueOverviewData[leagueId] : undefined;
  const league = useMemo(
    () => (leagueId ? leagues.find((l) => l.league_id === leagueId) ?? overview?.league ?? null : null),
    [leagueId, leagues, overview],
  );
  const entry = draft ? check?.entries.get(String(draft.draft_id)) : undefined;
  const read = useMemo(
    () => (draft && league && entry
      ? readStartup({ draft, picks: entry.picks, league, call: settings.startupCalls[String(draft.draft_id)] ?? null, now: check?.checkedAt })
      : null),
    [draft, league, entry, settings.startupCalls, check],
  );

  // The board, only while one is owed.
  const boardOwed = next?.action === "board" && !!league && !!read;
  const { pool, status, sources } = useStartupPool({
    league: boardOwed ? league : null, leagues, rosterCount: overview?.rosters.length ?? 0,
    season: boardOwed && draft ? String(draft.season) : null, read: boardOwed ? read : null, drafted: null,
    supabaseUserId: accountId, nflState, currentNflWeek: getCurrentNflWeek(nflState), enabled: boardOwed,
  });

  const myRosterIds = useMemo(() => {
    if (!draft || !overview) return [];
    const row = night.rows.find((r) => r.draftId === String(draft.draft_id));
    if (row?.myRosterIds.length) return row.myRosterIds;
    const me = user?.user_id;
    return me ? overview.rosters.filter((r) => r.owner_id === me || (r.co_owners ?? []).includes(me)).map((r) => r.roster_id) : [];
  }, [draft, overview, night.rows, user]);

  useEffect(() => {
    if (!next || !draft || !league || !read || !entry || !overview || !accountId || busyRef.current) return;
    if (next.action === "board" && (status !== "ready" || !pool || !sources)) return;
    const key = startupSaveKey(String(draft.draft_id), next.action);
    const made = draftPickOrder(draft, overview.rosters, [...(entry.tradedPicks ?? [])]);
    const order = entry.tradedPicks && made.length > 0 ? made : null;
    const markSaved = (id: string, as: StartupSnapshotStatus) =>
      setKnown((k) => (k && k.userId === accountId ? { userId: k.userId, status: new Map(k.status).set(id, as) } : k));
    const finish = () => { busyRef.current = false; setTried((t) => new Set(t).add(key)); };

    const saveBoard = async () => {
      if (!pool || !sources) return;
      if (sources.modeled === 0) { log.warn("startup not saved: no model values to put on its board", { draftId: draft.draft_id }); return; }
      const data = buildStartupSnapshot({
        draft, league, read, rows: startupBoard(pool).rows, modelShare: pool.modelShare,
        sources: { modelRunAt: sources.modelRun?.taken_at ?? null, modeled: sources.modeled, values: sources.values, adpKey: sources.adpKey, adpCount: sources.adpCount },
        picks: entry.picks, order, rosters: overview.rosters, userMap: overview.userMap, myRosterIds, now: new Date(),
      });
      const { error } = await supabase.from("startup_snapshots").insert({
        user_id: accountId, draft_id: data.draftId, league_id: data.leagueId, season: data.season, league_name: data.leagueName,
        status: data.status, board_at: data.boardAt, finished_at: data.finishedAt, snapshot: data,
      });
      // 23505: another tab saved it first. Its board stands; its picks are finished on a later visit if need be.
      if (error && error.code !== "23505") { log.error("startup save failed", { draftId: draft.draft_id, err: error.message }); return; }
      markSaved(data.draftId, error ? "live" : data.status);
      if (!error) { log.info("startup saved", { draftId: data.draftId, status: data.status, rows: data.rows.length }); setSaved((n) => n + 1); }
    };

    const savePicks = async () => {
      const id = String(draft.draft_id);
      const { data: row, error } = await supabase.from("startup_snapshots").select("snapshot").eq("user_id", accountId).eq("draft_id", id).maybeSingle();
      if (error) { log.error("saved startup read failed", { draftId: id, err: error.message }); return; }
      const before = (row as { snapshot?: unknown } | null)?.snapshot;
      if (!isStartupSnapshot(before)) { log.warn("saved startup isn't one this version reads; left as it is", { draftId: id }); markSaved(id, "done"); return; }
      const data: StartupSnapshotData = withFinalPicks(before, { draft, read, picks: entry.picks, order, now: new Date() });
      const { error: writeError } = await supabase.from("startup_snapshots")
        .update({ status: data.status, finished_at: data.finishedAt, snapshot: data, updated_at: new Date().toISOString() })
        .eq("user_id", accountId).eq("draft_id", id);
      if (writeError) { log.error("startup final picks save failed", { draftId: id, err: writeError.message }); return; }
      markSaved(id, "done");
      log.info("startup final picks saved", { draftId: id, picks: data.picks.length });
      setSaved((n) => n + 1);
    };

    const run = () => {
      if (busyRef.current) return;
      busyRef.current = true;
      (next.action === "board" ? saveBoard() : savePicks())
        .catch((e: unknown) => log.error("startup save failed", { draftId: draft.draft_id, err: String(e) }))
        .finally(finish);
    };
    // The final picks need nothing more; a board waits until it has stopped changing.
    if (next.action === "finish") { run(); return; }
    const timer = setTimeout(run, STARTUP_SAVE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [next, draft, league, read, entry, overview, accountId, status, pool, sources, myRosterIds]);

  return { saved };
}
