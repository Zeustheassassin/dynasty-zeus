"use client";
// ============================================================
// useWinNowValues — the projection model's win-now values for the selected
// league (stage 15 of the 2026-11-29 prediction-model plan;
// lib/projections/winNow.ts). Follows the lineup tools' one Consensus | Model
// choice: while the model is the wanted source, the Direction grid's redraft
// rank reads these instead of the market's redraft values. In season they
// come from the rest-of-season save; once its games are over, from the
// next-season save. Null (the market's values) while the model isn't wanted,
// the save isn't loaded, or nothing is saved.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { logger } from "../../lib/logger";
import { loadOutlook, nextRowFromDb, rosRowFromDb } from "../../hooks/useOutlook";
import { nextSeasonSummary, rookieStrength, type NextSeasonRow, type RosRow } from "../../lib/projections/outlook";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import {
  nextWinNowLines, rosWinNowLines, startingSlots, winNowHorizon, winNowValues, type WinNowHorizon, type WinNowResult,
} from "../../lib/projections/winNow";

const log = logger("app/hooks/useWinNowValues");

export interface WinNowState {
  /** Sleeper id → win-now value for the selected league (null: read the market's redraft values). */
  values: Record<string, number> | null;
  horizon: WinNowHorizon | null;
  result: WinNowResult | null;
  /** "loading": the model is wanted and its save is still being read. */
  status: "off" | "loading" | "ready" | "none";
  /** Outside the regular season: next season's points per game by Sleeper id, the selected league's scoring (the
   *  Simulator's offseason strengths). Null in season, or with nothing saved. */
  nextPpg: ReadonlyMap<string, number> | null;
}

interface Inputs {
  /** The model is the wanted source (the user's choice, or the switch rule). */
  enabled: boolean;
  season: number;
  /** A regular-season week is under way or ahead (0 = not the regular season). */
  week: number;
  rosterPositions: readonly string[] | null | undefined;
  teams: number;
  scoring: Record<string, number> | null | undefined;
  /** The market's redraft values for the selected league (league-adjusted). */
  redraftValues: Readonly<Record<string, number>>;
}

interface Loaded { key: string; ros: RosRow[]; next: NextSeasonRow[] }

export function useWinNowValues({ enabled, season, week, rosterPositions, teams, scoring, redraftValues }: Inputs): WinNowState {
  const inSeason = week > 0;
  const key = `${season}:${inSeason ? "ros" : "next"}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // The rest-of-season save only while its games are ahead; next season's is the fallback either way.
    Promise.all([inSeason ? loadOutlook(season, "ros") : Promise.resolve(null), loadOutlook(season, "next")])
      .then(([ros, next]) => {
        if (cancelled) return;
        setLoaded({ key, ros: (ros?.rows ?? []).map(rosRowFromDb), next: next.rows.map(nextRowFromDb) });
      })
      .catch((err) => {
        if (cancelled) return;
        log.warn("win-now save read failed: Direction reads the market's redraft values", { key, err: String(err) });
        setLoaded({ key, ros: [], next: [] });
      });
    return () => { cancelled = true; };
  }, [enabled, season, inSeason, key]);

  const current = enabled && loaded?.key === key ? loaded : null;
  const slots = useMemo(() => startingSlots(rosterPositions), [rosterPositions]);

  const result = useMemo((): { horizon: WinNowHorizon; result: WinNowResult } | null => {
    if (!current || slots.length === 0 || teams <= 0 || Object.keys(redraftValues).length === 0) return null;
    const horizon = winNowHorizon(inSeason ? current.ros : [], current.next);
    if (!horizon) return null;
    const rules = scoring ?? DEFAULT_SCORING;
    const lines = horizon === "ros" ? rosWinNowLines(current.ros, rules) : nextWinNowLines(current.next, rules);
    const res = winNowValues({ lines, slots, teams, redraftValues });
    return res.scale > 0 ? { horizon, result: res } : null;
  }, [current, slots, teams, scoring, redraftValues, inSeason]);

  const nextPpg = useMemo((): ReadonlyMap<string, number> | null => {
    if (!current || inSeason || current.next.length === 0) return null;
    const rules = scoring ?? DEFAULT_SCORING;
    const map = new Map<string, number>();
    for (const r of current.next) {
      if (!r.sleeperId) continue;
      const s = nextSeasonSummary(r, rules);
      // Stage 16: a rookie plays the games he's expected to, so his weekly strength counts them.
      map.set(r.sleeperId, r.rookie ? rookieStrength(s.ppg, s.games) : s.ppg);
    }
    return map;
  }, [current, inSeason, scoring]);

  if (!enabled) return { values: null, horizon: null, result: null, status: "off", nextPpg: null };
  if (!current) return { values: null, horizon: null, result: null, status: "loading", nextPpg: null };
  if (!result) return { values: null, horizon: null, result: null, status: "none", nextPpg };
  return { values: result.result.values, horizon: result.horizon, result: result.result, status: "ready", nextPpg };
}
