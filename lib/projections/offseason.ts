// ============================================================
// Next season's rosters (stage 15 of the 2026-11-29 prediction-model plan):
// which team each veteran goes into next season on, and the work that opened
// up or closed around him. Pure: the next-season fit
// (scripts/model/fit-next-season.ts) builds its training pairs with the same
// shares, alignment and vacated-work functions the cron runs live.
// ============================================================
//   seasonShares    each player's team (his last game's), his share of its
//                   targets and carries over the season, and where he lined
//                   up (PFF: wide / slot / inline / backfield)
//   nextSeasonTeam  his team going into next season, from what's known now:
//                   Sleeper's team (a signing or a trade shows there), the
//                   user's stays / goes call, and, once the Super Bowl is
//                   played, a deal that ends with this season and that the
//                   contract read has leaving = gone until he re-signs (the
//                   user's E17 answer; a read of "back" or "toss-up" keeps
//                   him: Puka Nacua's rookie deal ending isn't Puka Nacua
//                   leaving). On no team once the preseason starts = no line
//                   (S4).
//   vacatedWork     the shares of the players who left his team minus the
//                   shares (on their old teams) of the veterans who arrived,
//                   targets weighted by alignment overlap. Rookies arriving
//                   aren't in it (stage 16).
// ============================================================

import type { PlayerGameRow } from "../nflverse/ingest";
import { pffPlayerKey, type PffRoleIndex } from "./pffRoles";
import { playedGame, type ModelPosition } from "./playerLayer";

/** Where a player lined up on pass snaps: wide / slot / inline / backfield (sums to 1; a QB's is all 0). */
export type Align = readonly [number, number, number, number];

export const DEFAULT_ALIGN: Readonly<Record<ModelPosition, Align>> = { QB: [0, 0, 0, 0], RB: [0, 0, 0, 1], WR: [0.7, 0.3, 0, 0], TE: [0.1, 0.3, 0.6, 0] };
/** Under this many charted pass snaps a receiver reads his position's usual alignment. */
export const ALIGN_MIN_SNAPS = 20;

/** How much two players line up in the same spots (0 = never, 1 = the same mix). */
export const alignOverlap = (a: readonly number[], b: readonly number[]): number => a.reduce((s, x, i) => s + Math.min(x, b[i] ?? 0), 0);

export interface SeasonShare {
  gsis: string;
  pos: ModelPosition;
  /** The team of his last game, and his shares of its targets and carries over the season (his games for it). */
  team: string;
  tgtShare: number;
  carryShare: number;
  align: Align;
}

/** Every player with a game played in `season`: his last team, his shares of its work, his alignment. */
export function seasonShares(
  rows: readonly PlayerGameRow[], season: number, pff: Pick<PffRoleIndex, "players"> | null, modelPosition: (pos: string) => ModelPosition | null
): Map<string, SeasonShare> {
  const byPlayer = new Map<string, PlayerGameRow[]>();
  const teamTgt = new Map<string, number>(), teamCar = new Map<string, number>();
  for (const g of rows) {
    if (g.season !== season || !g.team || !modelPosition(g.position)) continue;
    (byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, []).get(g.gsis_id)!).push(g);
    teamTgt.set(g.team, (teamTgt.get(g.team) ?? 0) + (g.stats?.rec_tgt ?? 0));
    teamCar.set(g.team, (teamCar.get(g.team) ?? 0) + (g.stats?.rush_att ?? 0));
  }
  const out = new Map<string, SeasonShare>();
  for (const [gsis, unsorted] of byPlayer) {
    if (!unsorted.some(playedGame)) continue;
    const list = [...unsorted].sort((a, b) => a.week - b.week);
    const last = list[list.length - 1];
    const pos = modelPosition(last.position);
    if (!pos) continue;
    const team = last.team!;
    const own = list.filter((g) => g.team === team);
    let wide = 0, slot = 0, inline = 0;
    if (pff) {
      for (const g of list) {
        const r = pff.players.get(pffPlayerKey(season, g.week, gsis));
        if (r) { wide += r.wide; slot += r.slot; inline += r.inline; }
      }
    }
    const snaps = wide + slot + inline;
    out.set(gsis, {
      gsis, pos, team,
      tgtShare: own.reduce((s, g) => s + (g.stats?.rec_tgt ?? 0), 0) / Math.max(1, teamTgt.get(team) ?? 0),
      carryShare: own.reduce((s, g) => s + (g.stats?.rush_att ?? 0), 0) / Math.max(1, teamCar.get(team) ?? 0),
      align: pos === "RB" || pos === "QB" || snaps < ALIGN_MIN_SNAPS ? DEFAULT_ALIGN[pos] : [wide / snaps, slot / snaps, inline / snaps, 0],
    });
  }
  return out;
}

// ── His team going into next season ──────────────────────────

/** The Super Bowl that ends `season`: the second Sunday of the next February (00:00 UTC of that day). */
export function superBowlDate(season: number): number {
  const firstDow = new Date(Date.UTC(season + 1, 1, 1)).getUTCDay();
  return Date.UTC(season + 1, 1, 1 + ((7 - firstDow) % 7) + 7);
}

/** From the day after the Super Bowl, a deal that ends with `season` reads as gone until he re-signs. */
export const freeAgentsAssumedGone = (now: number, season: number): boolean => now >= superBowlDate(season) + 86_400_000;

export type RosterCall = "stays" | "goes";
/** The Contracts tab's read on a deal that ends with the season. */
export type ContractRead = "leaves" | "toss-up" | "back";

export interface RosterFacts {
  /** Sleeper's team for him now. null = on no team; undefined = not in the directory (read as his last team). */
  teamNow: string | null | undefined;
  /** His deal ends with this season: the contract read on whether he's back (lib/contractSituation.ts StaySummary).
   *  null = signed for next season, or no read. */
  read: ContractRead | null;
  /** The user's call on him for next season (Data Hub → Contracts). */
  call: RosterCall | null;
  /** Sleeper lists him as not active (retired, out of the league). Only read when he's on no team. */
  inactive?: boolean;
  /** Where the user's depth chart sends him (D3): a team code, null = leaving to a team not known. Read with a "goes"
   *  call (the chart's leaving is that call, or the move alone where no call can apply), and for a free agent. */
  to?: string | null;
  /** The leaving comes from his depth chart alone (no stays / goes call could apply): for the reasons. */
  byChart?: boolean;
}

/**
 * same       with his team, under contract
 * moved      Sleeper has him on another team
 * expiring   his deal ends with this season, the contract read has him leaving and the Super Bowl is played:
 *            gone until he re-signs
 * stays      his deal ends with this season, but the user called that he stays
 * goes       the user called that he leaves
 * freeAgent  on no team now
 * unsigned   on no team once the preseason has started: no line
 * inactive   on no team and Sleeper lists him as not active (retired): no line
 */
export type RosterStatus = "same" | "moved" | "expiring" | "stays" | "goes" | "freeAgent" | "unsigned" | "inactive";

/** No next-season line: nobody to play for. */
export const hasNoLine = (status: RosterStatus): boolean => status === "unsigned" || status === "inactive";

export interface RosterView {
  /** His team next season as far as anyone knows (null = none yet). */
  team: string | null;
  status: RosterStatus;
}

export interface RosterClock {
  /** The season just played (next season = season + 1). */
  season: number;
  /** freeAgentsAssumedGone(now, season). */
  assumeGone: boolean;
  /** Sleeper's season type is "pre": camps are open, an unsigned veteran has no line. */
  preseason: boolean;
}

export function nextSeasonTeam(lastTeam: string, f: RosterFacts, clock: RosterClock): RosterView {
  if (f.teamNow === null) {
    if (f.inactive) return { team: null, status: "inactive" };
    if (clock.preseason) return { team: null, status: "unsigned" };
    // A free agent the user's chart signs somewhere.
    return f.to ? { team: f.to, status: "goes" } : { team: null, status: "freeAgent" };
  }
  const now = f.teamNow ?? lastTeam;
  // Sleeper has him on a new team. An open move on his chart (made since he got there: `to` is set only then) still
  // sends him on; a stays / goes call alone doesn't (it may predate the move).
  if (now !== lastTeam) return f.call === "goes" && f.to !== undefined ? { team: f.to && f.to !== now ? f.to : null, status: "goes" } : { team: now, status: "moved" };
  if (f.call === "goes") return { team: f.to && f.to !== now ? f.to : null, status: "goes" };
  if (f.call === "stays") return { team: now, status: f.read ? "stays" : "same" };
  if (clock.assumeGone && f.read === "leaves") return { team: null, status: "expiring" };
  return { team: now, status: "same" };
}

/** A player whose line assumes a new team (the fit's "changed teams"): one on another team, or gone from his own. */
export const countsAsMoved = (status: RosterStatus): boolean => status === "moved" || status === "expiring" || status === "goes" || status === "freeAgent";

// ── The work that opened up ──────────────────────────────────

export interface RosterMoves {
  /** Team → the players who left it since the season. */
  left: Map<string, SeasonShare[]>;
  /** Team → the veterans who arrived (their shares are their old teams'). */
  came: Map<string, SeasonShare[]>;
}

export function rosterMoves(shares: Iterable<SeasonShare>, teamNext: (p: SeasonShare) => string | null): RosterMoves {
  const left = new Map<string, SeasonShare[]>(), came = new Map<string, SeasonShare[]>();
  for (const p of shares) {
    const to = teamNext(p);
    if (to === p.team) continue;
    (left.get(p.team) ?? left.set(p.team, []).get(p.team)!).push(p);
    if (to) (came.get(to) ?? came.set(to, []).get(to)!).push(p);
  }
  return { left, came };
}

/**
 * The net share of `team`'s work vacated around `p`: targets from the pass-catchers who left minus those who came,
 * each weighted by how much he lines up where `p` does (`plain` = unweighted); carries between running backs only.
 */
export function vacatedWork(
  p: Pick<SeasonShare, "gsis" | "pos" | "align">, team: string, moves: RosterMoves, weighting: "overlap" | "plain" = "overlap"
): { vacTgt: number; vacCarry: number } {
  const net = (weight: (o: SeasonShare) => number, share: (o: SeasonShare) => number) =>
    (moves.left.get(team) ?? []).filter((o) => o.gsis !== p.gsis).reduce((s, o) => s + share(o) * weight(o), 0) -
    (moves.came.get(team) ?? []).filter((o) => o.gsis !== p.gsis).reduce((s, o) => s + share(o) * weight(o), 0);
  const catcher = (o: SeasonShare) => (o.pos === "QB" || p.pos === "QB" ? 0 : 1);
  const back = (o: SeasonShare) => (o.pos === "RB" && p.pos === "RB" ? 1 : 0);
  return {
    vacTgt: net(weighting === "overlap" ? (o) => catcher(o) * alignOverlap(p.align, o.align) : catcher, (o) => o.tgtShare),
    vacCarry: net(back, (o) => o.carryShare),
  };
}

/** Plain words for the row's reasons (null = nothing to say: with his team, under contract). */
export function rosterReason(view: RosterView, lastTeam: string, season: number): string | null {
  switch (view.status) {
    case "moved": return `Changed teams: ${lastTeam} to ${view.team}`;
    case "expiring": return `His deal ends with ${season} and the contract read has him leaving ${lastTeam}: a new team's line until he re-signs`;
    case "stays": return `His deal ends with ${season}; your call: he stays with ${lastTeam}`;
    case "goes": return view.team ? `Your depth chart: he leaves ${lastTeam} for ${view.team}` : `Your call: he leaves ${lastTeam} (a new team's line)`;
    case "freeAgent": return `On no team now (last with ${lastTeam}): a new team's line until he signs`;
    case "unsigned": return `Unsigned with the preseason under way: no line until he signs`;
    case "inactive": return `Sleeper lists him as not active: no line`;
    default: return null;
  }
}
