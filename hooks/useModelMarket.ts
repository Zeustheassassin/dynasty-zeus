"use client";
// ============================================================
// The model's value next to the market's for the selected league's format
// (stage 17 of the 2026-11-29 prediction-model plan), shared by Players →
// Model vs Market and the player card (site revamp R10, 2026-12-03). The
// maths is lib/projections/modelValue.ts; this hook only gathers the inputs:
// the model's two longer saves (useModelOutlook, cached for 30 minutes and
// shared), the league's lineup, team count and scoring, and the market's
// league-adjusted values.
// ============================================================
import { useMemo } from "react";
import { usePlayers } from "../lib/PlayersContext";
import { useValues } from "../lib/ValuesContext";
import { DEFAULT_SCORING } from "../lib/helpers/scoring";
import { useModelOutlook, type ModelOutlook } from "./useOutlook";
import { hubSeason } from "../lib/projections/hubRows";
import { modelLineupSlots } from "../lib/projections/teamOutlook";
import {
  modelValues, playerSeasons, rankModelVsMarket,
  type ModelValueModel, type PlayerSeasons, type RankedPlayer,
} from "../lib/projections/modelValue";
import type { ModelPosition } from "../lib/projections/playerLayer";
import type { SleeperLeague } from "../lib/types";
import modelValueJson from "../lib/projections/models/modelValue.json";

export const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;
export const MODEL_POSITIONS: readonly ModelPosition[] = ["QB", "RB", "WR", "TE"];
export type ValueMode = "dynasty" | "redraft";

export interface ModelMarket {
  outlook: ModelOutlook;
  slots: ReturnType<typeof modelLineupSlots>;
  teams: number;
  scoring: Record<string, number>;
  seasons: PlayerSeasons[];
  seasonsById: ReadonlyMap<string, PlayerSeasons>;
  result: ReturnType<typeof modelValues> | null;
  /** Model and market ranks for each mode, everyone either side values. */
  ranked: Readonly<Record<ValueMode, RankedPlayer[]>>;
}

const NO_RANKS: Readonly<Record<ValueMode, RankedPlayer[]>> = { dynasty: [], redraft: [] };

/**
 * Read for `league` (null = no league: no values, the screen asks for one). `enabled` false reads nothing (a
 * closed card). `currentNflWeek` 0 outside the regular season: next season is the redraft horizon then.
 */
export function useModelMarket(league: SleeperLeague | null, rosterCount: number, currentNflWeek: number, enabled = true): ModelMarket {
  const players = usePlayers();
  const { leagueAdjustedFcValues, leagueAdjustedRedraftValues } = useValues();
  const outlook = useModelOutlook(hubSeason(), currentNflWeek > 0, enabled && league != null);

  const slots = useMemo(() => modelLineupSlots(league?.roster_positions), [league?.roster_positions]);
  const teams = rosterCount || league?.total_rosters || 12;
  const scoring = league?.scoring_settings ?? DEFAULT_SCORING;

  const seasons = useMemo((): PlayerSeasons[] => {
    if (outlook.status !== "ready") return [];
    return playerSeasons(outlook.ros, outlook.next, scoring, MODEL_VALUE);
  }, [outlook, scoring]);
  const seasonsById = useMemo(() => new Map(seasons.map((s) => [s.id, s])), [seasons]);

  const result = useMemo(() => {
    if (seasons.length === 0 || slots.length === 0) return null;
    return modelValues({
      players: seasons, slots, teams, marketDynasty: leagueAdjustedFcValues, marketRedraft: leagueAdjustedRedraftValues, model: MODEL_VALUE,
    });
  }, [seasons, slots, teams, leagueAdjustedFcValues, leagueAdjustedRedraftValues]);

  const ranked = useMemo((): Readonly<Record<ValueMode, RankedPlayer[]>> => {
    if (!result) return NO_RANKS;
    const marketPos = (id: string): ModelPosition | null => {
      const p = players[id]?.position;
      return p && (MODEL_POSITIONS as readonly string[]).includes(p) ? (p as ModelPosition) : null;
    };
    const rank = (mode: ValueMode) => {
      const model = new Map<string, { pos: ModelPosition; value: number }>();
      for (const [id, v] of result.values) {
        const p = seasonsById.get(id);
        if (p) model.set(id, { pos: p.pos, value: mode === "dynasty" ? v.dynasty : v.redraft });
      }
      return rankModelVsMarket(model, mode === "dynasty" ? leagueAdjustedFcValues : leagueAdjustedRedraftValues, marketPos);
    };
    return { dynasty: rank("dynasty"), redraft: rank("redraft") };
  }, [result, seasonsById, leagueAdjustedFcValues, leagueAdjustedRedraftValues, players]);

  return { outlook, slots, teams, scoring, seasons, seasonsById, result, ranked };
}
