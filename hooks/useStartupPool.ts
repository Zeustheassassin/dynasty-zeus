"use client";
// ============================================================
// The startup pool for one league (startup draft plan S4, 2026-12-10): what a
// startup can take, each row with FantasyCalc's league value, the model's
// dynasty value, the blend it is ordered by and Sleeper's ADP. The maths is
// lib/helpers/startupPool.ts; this hook only gathers what it reads, each from
// the one place the rest of the app reads it:
//
//   the market   the league's own values (ValuesContext.valuesByLeague, i.e.
//                scoringValue.ts leagueValues); worked out here the same way
//                for a league the overview hasn't loaded
//   the model    the model's two longer saves (useModelOutlook, shared and
//                cached), valued as Players → Model vs Market values them
//   picks        the pick value map every screen reads (the user's Pick
//                Values over FantasyCalc's), at the kicker's exact slot
//   rookies      the user's draft board in the league's order, as the Live
//                Draft Board reads it (useLiveDraftLeagueOrder)
//   ADP          Sleeper's dynasty ADP list for the startup's season: the
//                same list the rookie market pool reads, veterans included
//
// Nothing is read until `enabled`; the ADP list (about 320 KB gzipped) and, in
// a startup that takes rookies, the board and the NFL seasons its order rests
// on are read once per season while it is.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { usePlayers } from "../lib/PlayersContext";
import { useValues } from "../lib/ValuesContext";
import { getFcValuesRaw } from "../lib/fcValuesStore";
import { logger } from "../lib/logger";
import { sleeperApi } from "../lib/sleeperApi";
import { fcClassRookies } from "../lib/helpers/draftBoard";
import { sleeperClassRookies } from "../lib/helpers/rookiePool";
import { getLeagueNumQbs } from "../lib/helpers/scoring";
import { leagueValues, type LeagueValues } from "../lib/helpers/scoringValue";
import { readStartup, type StartupClass, type StartupRead } from "../lib/helpers/startupClass";
import {
  buildStartupPool, sleeperAdpMap, startupAdpKey, startupBoardRookies, startupModelValues,
  type SleeperAdpKey, type StartupPool,
} from "../lib/helpers/startupPool";
import type { DraftBoardProspect } from "../lib/helpers/draftBoard";
import type { LeaguePlace } from "../lib/helpers/leagueBoard";
import { hubSeason } from "../lib/projections/hubRows";
import type { SleeperLeague, SleeperNFLState } from "../lib/types";
import { useDraftBoardProspects } from "./useDraftBoardProspects";
import { useLiveDraftLeagueOrder } from "./useLiveDraftLeagueOrder";
import { useModelOutlook, type OutlookRun } from "./useOutlook";

const log = logger("hooks/useStartupPool");

export interface UseStartupPoolInput {
  /** The league holding the startup. */
  league: SleeperLeague | null;
  /** Every league the app lists: the usual format a rookie startup's board order is read against. */
  leagues: readonly SleeperLeague[];
  /** Rosters read for the league (its team count when the league carries none of its own). */
  rosterCount: number;
  /** The startup's season: the class its kickers stand for or whose rookies it takes, and the year of Sleeper's ADP. */
  season: string | null;
  /** The startup as read (startupClass.ts readStartup). Null before the draft exists: its timing decides what it takes
   *  and no kicker is taken. */
  read: Pick<StartupRead, "kind" | "teams" | "rookieRounds" | "kickers"> | null;
  /** Who is taken so far (myDrafts.ts draftedKeys). */
  drafted?: ReadonlySet<string> | null;
  /** The signed-in account (the draft board is the account's). */
  supabaseUserId: string | null;
  nflState: SleeperNFLState | null;
  /** 0 outside the regular season. */
  currentNflWeek: number;
  enabled?: boolean;
}

export interface StartupPoolSources {
  /** How the league's market values were priced (scoringValue.ts LeagueValues.source). */
  values: LeagueValues["source"] | null;
  /** The model's next-season save behind the model's values (null: none read, every player reads on his peers). */
  modelRun: OutlookRun | null;
  /** Players the model has a value for. */
  modeled: number;
  /** Which of Sleeper's ADP columns the league reads, and how many players it has one for (0: the list didn't load). */
  adpKey: SleeperAdpKey;
  adpCount: number;
  /** A rookie startup: the board is in the league's order ("league"), in its own order because the league's can't be
   *  read yet ("board"), or not read at all (null: no board for the class, or no pick values for it). */
  boardOrder: "league" | "board" | null;
}

export interface UseStartupPoolReturn {
  /** Null until the league's values and the model's saves are in. */
  pool: StartupPool | null;
  kind: StartupClass | null;
  status: "off" | "loading" | "ready";
  sources: StartupPoolSources | null;
}

interface AdpRead { season: string; numQbs: number; entries: unknown[]; fcRaw: unknown[] }

const NO_ROWS: readonly DraftBoardProspect[] = [];

export function useStartupPool(input: UseStartupPoolInput): UseStartupPoolReturn {
  const { league, leagues, rosterCount, season, read, drafted, supabaseUserId, nflState, currentNflWeek } = input;
  const on = (input.enabled ?? true) && league != null && !!season;
  const players = usePlayers();
  const { valuesByLeague, rawFcValues, rawRedraftValues, pickFcValues, marketPickFcValues } = useValues();
  const outlook = useModelOutlook(hubSeason(), currentNflWeek > 0, on);

  // What the startup takes: as read, else (no draft yet) by its timing against the NFL draft.
  const startup = useMemo(() => {
    if (!league || !season) return null;
    if (read) return read;
    const teams = Number(league.total_rosters) || rosterCount || 0;
    // No start time: readStartup reads the timing as of now.
    return readStartup({ draft: { season, start_time: 0, settings: { teams }, rounds: 0 }, picks: [], league });
  }, [league, season, read, rosterCount]);
  const kind = startup?.kind ?? null;

  // ── The market: the league's own values ──
  const leagueId = league?.league_id ?? null;
  const shared = leagueId ? valuesByLeague[leagueId] : undefined;
  const market = useMemo((): LeagueValues | null => {
    if (!on || !league) return null;
    if (shared) return shared;
    if (Object.keys(rawFcValues).length === 0) return null;
    return leagueValues({ dynasty: rawFcValues, redraft: rawRedraftValues, players, league, rosterCount, next: outlook.status === "ready" ? outlook.next : null });
  }, [on, league, shared, rawFcValues, rawRedraftValues, players, rosterCount, outlook]);

  // ── The model: the same read as Model vs Market ──
  const teams = Number(league?.total_rosters) || rosterCount || 12;
  const model = useMemo(() => {
    if (!league || !market || outlook.status !== "ready") return null;
    return startupModelValues({ ros: outlook.ros, next: outlook.next, league, teams, marketDynasty: market.dynasty, marketRedraft: market.redraft });
  }, [league, market, outlook, teams]);

  // ── Sleeper's ADP list for the season, and FantasyCalc's raw list (the class's rookies) ──
  const numQbs = getLeagueNumQbs(league) >= 2 ? 2 : 1;
  const [adpRead, setAdpRead] = useState<AdpRead | null>(null);
  useEffect(() => {
    if (!on || !season) return;
    let cancelled = false;
    Promise.all([
      sleeperApi.getRookieBoardADP(season).catch(() => []),
      getFcValuesRaw(numQbs, true).catch(() => []),
    ]).then(([entries, fcRaw]) => {
      if (cancelled) return;
      setAdpRead({ season, numQbs, entries: Array.isArray(entries) ? entries : [], fcRaw: Array.isArray(fcRaw) ? fcRaw : [] });
    }).catch((err: unknown) => {
      if (!cancelled) log.warn("startup ADP read failed", { err: String(err) });
    });
    return () => { cancelled = true; };
  }, [on, season, numQbs]);
  const listRead = adpRead && adpRead.season === season && adpRead.numQbs === numQbs ? adpRead : null;
  const adpKey = startupAdpKey(league);
  const adp = useMemo(() => (listRead ? sleeperAdpMap(listRead.entries, adpKey) : null), [listRead, adpKey]);
  const classRookies = useMemo(() => {
    const classYear = Number(season);
    if (!listRead || !Number.isFinite(classYear)) return [];
    const out = sleeperClassRookies(listRead.entries, classYear).map((r) => ({ playerId: r.player_id, name: r.name }));
    for (const r of fcClassRookies(listRead.fcRaw, classYear)) if (r.sleeperId) out.push({ playerId: r.sleeperId, name: r.name });
    return out;
  }, [listRead, season]);

  // ── A startup that takes the class: the user's board in the league's order ──
  const boardOn = on && kind === "rookies";
  const { rows: boardRows } = useDraftBoardProspects(supabaseUserId, nflState, boardOn);
  // The board loads one class (the Draft Hub's): it counts only when that is the startup's.
  const board = boardOn && boardRows.length > 0 && String(boardRows[0].draft_class_year) === String(season) ? boardRows : NO_ROWS;
  const ordered = useLiveDraftLeagueOrder(board, leagues, leagueId, pickFcValues, boardOn && board.length > 0);
  const rookies = useMemo(() => {
    if (!boardOn || board.length === 0) return { list: [], order: null as StartupPoolSources["boardOrder"] };
    const inLeagueOrder = ordered.view.places.size > 0;
    // useLiveDraftLeagueOrder keys each place by the place itself; the ranked rows come first, in that order.
    const places = new Map<DraftBoardProspect, Pick<LeaguePlace, "place" | "ovr">>();
    if (inLeagueOrder) {
      let place = 0;
      for (const row of ordered.rows) {
        if (row.overall_rank == null) continue;
        place++;
        const at = ordered.view.places.get(place);
        if (at) places.set(row, at);
      }
    }
    const list = startupBoardRookies(ordered.rows, inLeagueOrder ? places : null, ordered.view.curve);
    return { list, order: list.length === 0 ? null : inLeagueOrder ? ("league" as const) : ("board" as const) };
  }, [boardOn, board, ordered]);

  const pool = useMemo((): StartupPool | null => {
    if (!on || !startup || !kind || !market || !season) return null;
    if (outlook.status === "loading") return null;
    return buildStartupPool({
      kind, players, market: market.dynasty, model: model ?? new Map(), adp, drafted, classRookies,
      picks: kind === "kickers"
        ? { season, teams: startup.teams || teams, rounds: startup.rookieRounds, taken: startup.kickers.length, values: pickFcValues, marketValues: marketPickFcValues }
        : null,
      rookies: kind === "rookies" ? rookies.list : null,
    });
  }, [on, startup, kind, market, season, outlook.status, players, model, adp, drafted, classRookies, teams, pickFcValues, marketPickFcValues, rookies]);

  const sources = useMemo((): StartupPoolSources | null => (pool ? {
    values: market?.source ?? null,
    modelRun: outlook.status === "ready" ? outlook.nextRun : null,
    modeled: model?.size ?? 0,
    adpKey, adpCount: adp?.size ?? 0,
    boardOrder: kind === "rookies" ? rookies.order : null,
  } : null), [pool, market, outlook, model, adpKey, adp, kind, rookies]);

  return { pool, kind, status: !on ? "off" : pool ? "ready" : "loading", sources };
}
