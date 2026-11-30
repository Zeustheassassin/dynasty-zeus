"use client";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import type { SourceHubRow } from "../lib/projections/hubRows";
import type { PlayerCallRow } from "../lib/projections/playerCalls";
import { readPlayerCalls } from "./useProjectionCalls";

// ============================================================
// usePlayerSeason — one player's season for the Projections Hub's player
// page (stage 11 of the 2026-11-29 prediction-model plan): every graded
// week's finals by source (projection_week_finals) and his real lines
// (nfl_weekly_actuals), his role game by game (nfl_player_games: snaps,
// targets, designed runs; nfl_team_games: his team's totals; PFF's offense
// report: routes), and the user's calls on him. Shared tables, read-only.
// ============================================================

const log = logger("hooks/usePlayerSeason");

export interface RoleGame {
  week: number;
  team: string | null;
  opponent: string | null;
  snapPct: number | null;
  targets: number;
  carries: number;
  /** His share of the team's targets / designed runs that game (null: team totals not loaded). */
  tgtShare: number | null;
  carryShare: number | null;
  /** PFF routes run ÷ the team's dropbacks (null: PFF hasn't read the game). */
  routes: number | null;
  routeShare: number | null;
}

export interface PlayerSeason {
  /** Each graded week's finals (every source) for him, by week. */
  finalsByWeek: Map<number, SourceHubRow[]>;
  actuals: Map<number, { position: string; team: string | null; stats: Record<string, number> }>;
  role: RoleGame[];
  calls: PlayerCallRow[];
}

type FinalRow = SourceHubRow & { week: number };
type GameRow = { week: number; game_id: string | null; team: string | null; opponent: string | null; offense_pct: number | null; stats: Record<string, number>; usage: Record<string, number>; gsis_id: string };
type TeamRow = { game_id: string; team: string; targets: number | null; designed: number | null; dropbacks: number | null };

export function usePlayerSeason(season: number, sleeperId: string | null, gsis: string | null) {
  const [data, setData] = useState<PlayerSeason | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!sleeperId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [finals, actuals, games] = await Promise.all([
          selectAll<FinalRow>((from, to) => supabase.from("projection_week_finals").select("week, source, sleeper_id, name, position, team, fpts, stats")
            .eq("sleeper_id", sleeperId).eq("season", season).order("week").order("source").range(from, to)),
          selectAll<{ week: number; position: string; team: string | null; stats: Record<string, number> }>((from, to) =>
            supabase.from("nfl_weekly_actuals").select("week, position, team, stats").eq("season", season).eq("sleeper_id", sleeperId).order("week").range(from, to)),
          selectAll<GameRow>((from, to) => {
            const q = supabase.from("nfl_player_games").select("week, game_id, team, opponent, offense_pct, stats, usage, gsis_id").eq("season", season);
            return (gsis ? q.eq("gsis_id", gsis) : q.eq("sleeper_id", sleeperId)).order("week").range(from, to);
          }),
        ]);
        const id = gsis ?? games[0]?.gsis_id ?? null;
        const teams = [...new Set(games.map((g) => g.team).filter((t): t is string => !!t))];
        const [teamRows, pff, calls] = await Promise.all([
          teams.length === 0 ? Promise.resolve([] as TeamRow[]) : selectAll<TeamRow>((from, to) => supabase.from("nfl_team_games")
            .select("game_id, team, targets:box->targets, designed:pbp->designed_rushes, dropbacks:pbp->dropbacks")
            .eq("season", season).in("team", teams).order("game_id").range(from, to).overrideTypes<TeamRow[], { merge: false }>()),
          !id ? Promise.resolve([] as { week: number; routes: number | null }[]) : selectAll<{ week: number; routes: number | null }>((from, to) =>
            supabase.from("nfl_pff_player_games").select("week, routes:stats->snap_counts_pass_route")
              .eq("gsis_id", id).eq("season", season).eq("report", "offense").order("week").range(from, to)
              .overrideTypes<{ week: number; routes: number | null }[], { merge: false }>()),
          id ? readPlayerCalls(season, id) : Promise.resolve([] as PlayerCallRow[]),
        ]);
        if (cancelled) return;
        const teamOf = new Map(teamRows.map((t) => [`${t.game_id}|${t.team}`, t]));
        const routesOf = new Map(pff.map((r) => [r.week, typeof r.routes === "number" ? r.routes : null]));
        const role = games.map((g): RoleGame => {
          const t = g.game_id && g.team ? teamOf.get(`${g.game_id}|${g.team}`) : undefined;
          const targets = g.stats?.rec_tgt ?? 0;
          const carries = g.usage?.rush_designed ?? 0;
          const routes = routesOf.get(g.week) ?? null;
          return {
            week: g.week, team: g.team, opponent: g.opponent, snapPct: g.offense_pct, targets, carries, routes,
            tgtShare: t?.targets ? targets / t.targets : null,
            carryShare: t?.designed ? carries / t.designed : null,
            routeShare: routes != null && t?.dropbacks ? Math.min(1, routes / t.dropbacks) : null,
          };
        });
        const finalsByWeek = new Map<number, SourceHubRow[]>();
        for (const f of finals) (finalsByWeek.get(f.week) ?? finalsByWeek.set(f.week, []).get(f.week)!).push(f);
        setData({ finalsByWeek, actuals: new Map(actuals.map((a) => [a.week, a])), role, calls });
        setError(null);
      } catch (err) {
        if (cancelled) return;
        log.error("player season read failed", { err: String(err) });
        setError(String(err instanceof Error ? err.message : err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [season, sleeperId, gsis]);

  return { data, error, loading };
}
