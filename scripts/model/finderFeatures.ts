// ============================================================
// Offline: a league as it stood on a date (every team's players, picks,
// values, the old Direction bucket and odds), from stage 19 of the
// 2026-11-30 Finder rework plan. scripts/model/direction-measure.ts reads
// `snapshot`; `packageValue` is the best-piece-weighted package.
//
// Until stage 25 this file also replayed the old Trade Finder's acceptance
// terms on past offers (finderTerms, oppDirectionTerms) for the stage-19
// report, scripts/model/finder-measure.ts. The old Finder was deleted in
// stage 25, and the replay and that script went with it: the report's
// findings are in HANDOFF section 10, and both are in git history at 8aadabc.
// ============================================================

import { getRosterDirectionProfile } from "../../lib/helpers/direction/roster";
import { classifyOppDirection, getAdjustedDirectionBucket } from "../../lib/helpers/direction/scoring";
import type { OppAcceptanceClass } from "../../lib/helpers/direction/scoring";
import type { RosterDirectionProfile } from "../../lib/types";
import { ageAt, SEASON } from "./finderData";
import type { DirPlayer, LeagueHistory, Market, Odds, OwnedPick } from "./finderData";

export interface Asset {
  kind: "player" | "pick";
  id: string;
  name: string;
  position: string; // QB / RB / WR / TE / PICK
  value: number;
  redraft: number;
  age: number;
  round?: number;
  season?: number;
}

export interface TeamSnap {
  rosterId: number;
  /** Skill players, most valuable first (market value that day). */
  players: Asset[];
  picks: Array<OwnedPick & { value: number }>;
  playerValue: number;
  pickValue: number;
  profile: RosterDirectionProfile | null;
  odds: Odds | null;
  rawBucket: string;
  bucket: string;
  cls: OppAcceptanceClass;
  /** Position → rank in the league by that position's total value (1 = strongest). */
  posRank: Record<string, number>;
  /** Position → the top player's share of the position's value. */
  concentration: Record<string, number>;
  firsts: number;
}

export interface Snap {
  at: number;
  leagueId: string;
  n: number;
  superflex: boolean;
  teams: Map<number, TeamSnap>;
  rosterOf: Map<string, number>;
  /** The 32nd most valuable QB that day: at or above it a QB is "capable" (the QB room rule's line). */
  qbCut: number;
}

/** The league on a date. `oddsOf` is the saved weekly odds lookup (null before late July). */
export function snapshot(
  league: LeagueHistory, at: number, market: Market, directory: Record<string, DirPlayer>,
  oddsOf: (leagueId: string, rosterId: number, at: number) => Odds | null,
  /** Players known to sit on a roster at that moment (an offer names them), wherever the rebuild put them. */
  place: ReadonlyArray<readonly [string, number]> = [],
): Snap {
  const rosters = league.rostersAt(at);
  for (const [pid, rid] of place) {
    for (const set of rosters.values()) set.delete(pid);
    rosters.get(rid)?.add(pid);
  }
  const picks = league.picksAt(at);
  const dyn: Record<string, number> = {}, red: Record<string, number> = {};
  const players: Record<string, { player_id: string; position: string; age: number }> = {};
  const rosterOf = new Map<string, number>();
  for (const [rid, set] of rosters) {
    for (const pid of set) {
      rosterOf.set(pid, rid);
      const p = directory[pid];
      if (!p) continue;
      players[pid] = { player_id: pid, position: p.position, age: ageAt(p, at) };
      dyn[pid] = market.dyn(pid, at);
      red[pid] = market.red(pid, at);
    }
  }
  const pickValues: Record<string, number> = {};
  const valuedPicks = picks.map((p) => {
    const slot = p.slot ? Number(p.slot.split(".")[1]) : undefined;
    const value = market.pick(p.season, p.round, at, { slot });
    pickValues[p.slot && Number(p.season) === SEASON ? `${p.season}-${p.slot}` : `${p.season}-${p.round}`] = value;
    return { ...p, value };
  });
  const rosterList = [...rosters].map(([rid, set]) => ({ roster_id: rid, players: [...set].filter((pid) => players[pid]), settings: {} }));
  const teams = new Map<number, TeamSnap>();
  for (const r of rosterList) {
    const profile = getRosterDirectionProfile({
      rosterId: r.roster_id, rosters: rosterList, ownedPicks: valuedPicks, players, pickValues,
      redraftValues: red, dynastyValueForPlayer: (id: string) => dyn[id] ?? 0,
    }) as RosterDirectionProfile | null;
    const odds = oddsOf(league.id, r.roster_id, at);
    const rawBucket = profile?.bucket ?? "";
    const bucket = rawBucket ? getAdjustedDirectionBucket(rawBucket, profile, odds?.playoff ?? 50, !!odds) : "";
    const assets: Asset[] = r.players.map((pid) => ({
      kind: "player" as const, id: pid, name: directory[pid]?.full_name ?? pid, position: players[pid].position,
      value: dyn[pid] ?? 0, redraft: red[pid] ?? 0, age: players[pid].age,
    })).sort((a, b) => b.value - a.value);
    const own = valuedPicks.filter((p) => Number(p.owner_id) === r.roster_id);
    const concentration: Record<string, number> = {};
    for (const pos of ["QB", "RB", "WR", "TE"]) {
      const at = assets.filter((a) => a.position === pos);
      const total = at.reduce((s, a) => s + a.value, 0);
      concentration[pos] = total > 0 ? (at[0]?.value ?? 0) / total : 0;
    }
    teams.set(r.roster_id, {
      rosterId: r.roster_id, players: assets, picks: own,
      playerValue: assets.reduce((s, a) => s + a.value, 0), pickValue: own.reduce((s, p) => s + p.value, 0),
      profile, odds, rawBucket, bucket, cls: classifyOppDirection(bucket, odds?.playoff ?? 50),
      posRank: Object.fromEntries((profile?.positionRanks ?? []).map((pr) => [pr.pos, pr.rank])),
      concentration, firsts: own.filter((p) => p.round === 1).length,
    });
  }
  return { at, leagueId: league.id, n: rosterList.length, superflex: league.isSuperflex, teams, rosterOf, qbCut: market.positionCut("QB", 32, at) };
}

/** A package's value when the best piece counts for more: (Σ vᵏ)^(1/k); k = 1 is the plain sum. */
export const packageValue = (values: readonly number[], k: number): number =>
  values.length ? Math.pow(values.reduce((s, v) => s + Math.pow(Math.max(v, 0), k), 0), 1 / k) : 0;
