"use client";
// ============================================================
// The user's past kicker startups (startup draft plan S6, 2026-12-10): where
// his rooms took each kicker, for the Startup Board's kicker row (Sleeper's
// kicker ADP is of leagues that start a kicker; lib/helpers/startupLive.ts
// kickerRoom).
//
// Read once a page life, only while the Startup Board is open on a kicker
// startup: Sleeper's list of the user's drafts for each season since
// FIRST_SEASON (1 call a season), then the picks of each finished startup that
// began before that season's NFL draft (every kicker startup on the account
// did; every one after it took rookies), 15 or so on the account. What a
// finished draft held never changes, so each is kept in the browser
// (STORAGE_KEY: its teams and its kickers' pick numbers, a few hundred bytes a
// draft) and never read from Sleeper again.
// ============================================================
import { useEffect, useState } from "react";
import { logger } from "../lib/logger";
import { sleeperApi } from "../lib/sleeperApi";
import { withConcurrency } from "../lib/concurrency";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { nflDraftStart } from "../lib/helpers/draftClass";
import { draftStage, isStartupDraft, type ListedDraft } from "../lib/helpers/myDrafts";
import { pastKickerPickNos, type PastKickerStartup } from "../lib/helpers/startupLive";

const log = logger("hooks/useKickerStartupHistory");

/** The first season read: the account's startups measured in S2 run from 2024. */
export const FIRST_SEASON = 2024;
export const STORAGE_KEY = "startupKickerHistory_v1";

/** Draft id → its teams and kicker pick numbers (empty: a startup that took no kicker picks). */
type Kept = Record<string, PastKickerStartup>;

export interface KickerStartupHistory {
  /** The past kicker startups (the one on screen left out). */
  startups: PastKickerStartup[];
  status: "off" | "loading" | "ready" | "failed";
}

let memo: { key: string; drafts: ListedDraft[] } | null = null;

/** Tests only. */
export function resetKickerStartupHistory(): void { memo = null; }

export function useKickerStartupHistory(userId: string | null, lastSeason: number, excludeDraftId: string | null, enabled: boolean): KickerStartupHistory {
  const [state, setState] = useState<{ key: string; kept: Kept; status: KickerStartupHistory["status"] }>({ key: "", kept: {}, status: "off" });
  const key = `${userId ?? ""}|${lastSeason}`;
  const on = enabled && !!userId && lastSeason >= FIRST_SEASON;

  useEffect(() => {
    if (!on || !userId) return;
    let cancelled = false;
    (async () => {
      const kept: Kept = { ...getLocalStorageItem<Kept>(STORAGE_KEY, {}) };
      let drafts: ListedDraft[];
      if (memo?.key === key) drafts = memo.drafts;
      else {
        const seasons = Array.from({ length: lastSeason - FIRST_SEASON + 1 }, (_, i) => String(FIRST_SEASON + i));
        const lists = await Promise.all(seasons.map((s) => sleeperApi.getUserDrafts(userId, s).catch(() => null)));
        if (lists.some((l) => l == null)) throw new Error("a season's drafts couldn't be read");
        drafts = lists.flatMap((l) => (Array.isArray(l) ? (l as ListedDraft[]) : []));
        memo = { key, drafts };
      }
      const candidates = drafts.filter((d) =>
        isStartupDraft(d) && draftStage(d.status) === "done" && Number(d.start_time) > 0
        && Number(d.start_time) < nflDraftStart(Number(d.season)).getTime());
      const toRead = candidates.filter((d) => !kept[d.draft_id]);
      await withConcurrency(toRead, async (d) => {
        const picks = await sleeperApi.getDraftPicksFresh(d.draft_id).catch(() => null);
        if (!Array.isArray(picks)) return;
        const teams = Number(d.settings?.teams) || 0;
        kept[d.draft_id] = { teams, kickerPickNos: pastKickerPickNos(picks, teams) };
      }, 4);
      if (toRead.length) setLocalStorageItem(STORAGE_KEY, kept);
      // The season comes from the draft's own listing each time: what is kept in the browser has none.
      const known = Object.fromEntries(candidates.filter((d) => kept[d.draft_id]).map((d) => [d.draft_id, { ...kept[d.draft_id], season: Number(d.season) || undefined }]));
      if (!cancelled) setState({ key, kept: known, status: "ready" });
    })().catch((err: unknown) => {
      log.warn("past startups read failed", { err: String(err) });
      if (!cancelled) setState({ key, kept: {}, status: "failed" });
    });
    return () => { cancelled = true; };
  }, [on, userId, key, lastSeason]);

  if (!on) return { startups: [], status: "off" };
  if (state.key !== key) return { startups: [], status: "loading" };
  const startups = Object.entries(state.kept)
    .filter(([id, s]) => id !== excludeDraftId && s.kickerPickNos.length > 0)
    .map(([, s]) => s);
  return { startups, status: state.status };
}
