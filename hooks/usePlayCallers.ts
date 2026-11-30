"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import { callerRowFromDb, mergeCallerRows, PLAY_CALLER_SEED, type CallerRole, type PlayCallerDbRow, type PlayCallerRow } from "../lib/projections/playCallers";

// ============================================================
// usePlayCallers — who calls each offense's plays this season (stage 8 of
// the 2026-11-29 prediction-model plan; migration 115): the built-in table
// (lib/projections/playCallers.ts) with the user's saved rows on top, and
// each team's head coach from nflverse (the default caller). Save confirms
// or corrects a row (the projection-model cron reads it on its next run);
// undo removes the user's row, back to the built-in one.
// ============================================================

const log = logger("hooks/usePlayCallers");
const isMissingRelation = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

export interface TeamCallers {
  team: string;
  /** nflverse's head coach (the latest game's). */
  headCoach: string | null;
  /** This season's rows, built-in and saved, by from week. */
  rows: (PlayCallerRow & { saved: boolean; builtIn: PlayCallerRow | null })[];
}

export interface CallerEdit {
  team: string;
  fromWeek: number;
  caller: string;
  role: CallerRole;
  mentor: string | null;
  note: string | null;
}

export function usePlayCallers(season: number) {
  const [saved, setSaved] = useState<PlayCallerRow[]>([]);
  const [coaches, setCoaches] = useState<Map<string, string | null>>(new Map());
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [callers, games] = await Promise.all([
        supabase.from("nfl_play_callers").select("season, team, from_week, caller, role, mentor, note, updated_at").eq("season", season),
        selectAll<{ week: number; home_team: string; away_team: string; home_coach: string | null; away_coach: string | null; kickoff_at: string | null }>((from, to) =>
          supabase.from("nfl_games").select("week, home_team, away_team, home_coach, away_coach, kickoff_at").eq("season", season).order("week").order("game_id").range(from, to))
          .catch((err) => { log.warn("nfl_games read failed", { err: String(err) }); return []; }),
      ]);
      if (cancelled) return;
      // The latest game's head coach (played games first: a coach fired mid-season shows his replacement).
      const now = Date.now();
      const byTeam = new Map<string, { week: number; coach: string | null; played: boolean }>();
      for (const g of games) {
        const played = g.kickoff_at != null && Date.parse(g.kickoff_at) < now;
        for (const [team, coach] of [[g.home_team, g.home_coach], [g.away_team, g.away_coach]] as const) {
          const cur = byTeam.get(team);
          if (!cur || (played && (!cur.played || g.week > cur.week)) || (!cur.played && !played && g.week < cur.week)) byTeam.set(team, { week: g.week, coach, played });
        }
      }
      setCoaches(new Map([...byTeam].map(([t, v]) => [t, v.coach])));
      if (callers.error) {
        if (isMissingRelation(callers.error.message)) {
          setMissing(true);
          setSaved([]);
        } else {
          log.warn("nfl_play_callers read failed", { err: callers.error.message });
          setError(callers.error.message);
        }
      } else {
        setMissing(false);
        setError(null);
        setSaved(((callers.data ?? []) as PlayCallerDbRow[]).map(callerRowFromDb));
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [season, reloadKey]);

  const teams = useMemo((): TeamCallers[] => {
    const seed = PLAY_CALLER_SEED.filter((r) => r.season === season);
    const merged = mergeCallerRows(seed, saved);
    const savedKeys = new Set(saved.map((r) => `${r.team}|${r.fromWeek}`));
    const seedBy = new Map(seed.map((r) => [`${r.team}|${r.fromWeek}`, r]));
    const all = new Set([...coaches.keys(), ...merged.map((r) => r.team)]);
    return [...all].sort().map((team) => ({
      team, headCoach: coaches.get(team) ?? null,
      rows: merged.filter((r) => r.team === team).map((r) => ({ ...r, saved: savedKeys.has(`${team}|${r.fromWeek}`), builtIn: seedBy.get(`${team}|${r.fromWeek}`) ?? null })),
    }));
  }, [season, saved, coaches]);

  const save = useCallback(async (e: CallerEdit): Promise<string | null> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return "sign in to save";
    const { error: err } = await supabase.from("nfl_play_callers").upsert({
      season, team: e.team, from_week: e.fromWeek, caller: e.caller.trim() || "?", role: e.role, mentor: e.mentor?.trim() || null,
      note: e.note?.trim() || null, updated_by: user.id, updated_at: new Date().toISOString(),
    }, { onConflict: "season,team,from_week" });
    if (err) {
      log.warn("nfl_play_callers save failed", { err: err.message });
      return err.message;
    }
    setReloadKey((k) => k + 1);
    return null;
  }, [season]);

  const undo = useCallback(async (team: string, fromWeek: number): Promise<string | null> => {
    const { error: err } = await supabase.from("nfl_play_callers").delete().eq("season", season).eq("team", team).eq("from_week", fromWeek);
    if (err) {
      log.warn("nfl_play_callers undo failed", { err: err.message });
      return err.message;
    }
    setReloadKey((k) => k + 1);
    return null;
  }, [season]);

  return { teams, missing, error, loading, save, undo };
}
