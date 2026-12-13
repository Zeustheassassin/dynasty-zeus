// ============================================================
// A roster's age picture (stage W6 of the 2026-12-12 competitor sweep: the
// numbers behind W8's). Pure.
// ============================================================
// Who starts for a team in each of the three seasons, how old that lineup
// is, and how much of today's points come from players on the way down. The
// lineups are Direction's starters: the best lineup in the league's slots
// from each player's expected points a week that season, which are the value
// engine's by-season player values (`PlayerAsset.perWeek`), so `fadingShare`
// is Direction's old-core share, to the digit (scripts/model/three-years-
// check.ts holds it to that). A season's points are those starters' alone:
// the team's strength on the three-season table also counts the bench
// filling in for them (since 2026-12-13), so it sits a little over them.
//
//   age        Sleeper's age today + the seasons until then, weighted by the
//              points each starter gives the lineup: who carries it, not who
//              fills a spot
//   ageRank    1 = the youngest lineup in the league that season
//   core       the players in the lineup in all three seasons
//   fading     this season's starters whose later season projects under 80%
//              of the earlier one (Direction's line: by the fitted curves
//              about RB 27, WR 28, TE 30, QB 37), and their share of this
//              season's points: the number behind "old core"
//   seasonsLeft  how many more seasons this season's lineup has as starters,
//              weighted by points (./seasonsLeft.ts; the model's saves only)
// ============================================================

import { bestLineup, oldCoreShare, type PlayerHorizon } from "../direction/horizons";
import type { ValueEngine } from "./engine";

export interface AgeStarter {
  id: string;
  name: string;
  pos: string;
  /** His age that season (null: Sleeper has none for him). */
  age: number | null;
  /** Expected points a week that season, and his share of the lineup's. */
  perWeek: number;
  share: number;
}

export interface AgeYear {
  season: number;
  /** The starters' points a week (no picks, no bench: the team's strength counts both). */
  points: number;
  /** The lineup's age, weighted by points (null: no starter with an age). */
  age: number | null;
  /** 1 = the youngest lineup in the league that season (null with no age). */
  ageRank: number | null;
  /** The league's middle lineup age that season. */
  leagueAge: number | null;
  /** Most points first. */
  starters: AgeStarter[];
}

export interface RosterAgePicture {
  rosterId: number;
  years: [AgeYear, AgeYear, AgeYear];
  /** In the lineup in all three seasons. */
  core: string[];
  /** This season's fading starters (most points first) and their share of its points. */
  fading: string[];
  fadingShare: number;
  /** Seasons left as starters across this season's lineup, weighted by points (null on the market stand-in). */
  seasonsLeft: number | null;
}

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Every team's age picture in one league (`rosterIds`: the league's teams, for the age ranks). */
export function leagueAgePictures(engine: ValueEngine, rosterIds: readonly number[]): Map<number, RosterAgePicture> {
  const out = new Map<number, RosterAgePicture>();
  for (const rosterId of rosterIds) {
    const team = engine.team(rosterId);
    if (!team) continue;
    const horizons = new Map<string, PlayerHorizon>();
    for (const id of team.players) {
      const asset = engine.player(id);
      if (asset) horizons.set(id, { pos: asset.pos, w: asset.perWeek });
    }
    const lineups = ([0, 1, 2] as const).map((k) => bestLineup(engine.slots, team.players, horizons, k));
    const years = lineups.map((lineup, k): AgeYear => {
      let aged = 0, weight = 0;
      const starters = lineup.starters.map((id): AgeStarter => {
        const asset = engine.player(id)!;
        const perWeek = asset.perWeek[k];
        const age = asset.age != null ? asset.age + k : null;
        if (age != null) { aged += age * perWeek; weight += perWeek; }
        return { id, name: asset.name, pos: asset.pos, age, perWeek, share: lineup.total > 0 ? perWeek / lineup.total : 0 };
      }).sort((a, b) => b.perWeek - a.perWeek || a.id.localeCompare(b.id));
      return { season: engine.seasons[k], points: lineup.total, age: weight > 0 ? aged / weight : null, ageRank: null, leagueAge: null, starters };
    }) as [AgeYear, AgeYear, AgeYear];
    const old = oldCoreShare(lineups[0], horizons, engine.mode);
    let left = 0, leftWeight = 0;
    for (const id of lineups[0].starters) {
      const asset = engine.player(id)!;
      if (asset.seasonsLeft != null) { left += asset.seasonsLeft * asset.perWeek[0]; leftWeight += asset.perWeek[0]; }
    }
    out.set(rosterId, {
      rosterId, years,
      core: lineups[0].starters.filter((id) => lineups[1].starters.includes(id) && lineups[2].starters.includes(id)),
      fading: old.fading, fadingShare: old.share,
      seasonsLeft: leftWeight > 0 ? left / leftWeight : null,
    });
  }
  for (const k of [0, 1, 2] as const) {
    const aged = [...out.values()].filter((p) => p.years[k].age != null).sort((a, b) => a.years[k].age! - b.years[k].age! || a.rosterId - b.rosterId);
    const middle = median(aged.map((p) => p.years[k].age!));
    aged.forEach((p, i) => { p.years[k].ageRank = i + 1; });
    for (const p of out.values()) p.years[k].leagueAge = middle;
  }
  return out;
}
