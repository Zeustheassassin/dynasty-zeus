// ============================================================
// The NFL draft order from the season's games (D8b of the 2026-12-13 depth
// chart picks plan). Pure, client-safe.
// ============================================================
// The user, 12/13: "list every potential pick a team has in terms of round and
// number", and on the order during the season: "Order during the season today.
// Obviouslly it will change though." So:
//   * in season ("record"): all 32 teams by record, worst first, as if the
//     season ended today;
//   * once the playoff games are listed ("playoffs", "final" once the Super
//     Bowl is played): the 18 teams out of the playoffs first by record, then
//     the playoff teams by the round they went out (Wild Card 19–24,
//     Divisional 25–28, Conference 29–30, the Super Bowl loser 31, the
//     champion 32), teams still alive after those already out, by record.
// Within a group: record, then strength of schedule (the combined record of
// every opponent on the schedule, a twice-met opponent twice; the weaker
// schedule picks first), as the NFL breaks ties. The NFL's next tiebreakers
// (division / conference, then a coin toss) aren't read: point differential
// stands in, and `unbroken` lists the teams it split. Teams level on record
// rotate within their group each round (round 2: the first moves to the end),
// as the NFL does.
//
// Overall numbers count 32 picks a round: compensatory picks (rounds 3–7,
// awarded in March) and forfeited picks aren't in them yet.
// ============================================================

import { nflTeamId, NFL_TEAMS } from "./nflDraft";

/** What the order reads from a game (lib/nflverse/weekly.ts NflGame has these). */
export interface OrderGame {
  season: number;
  /** REG, WC, DIV, CON, SB. */
  gameType: string;
  awayTeam: string;
  homeTeam: string;
  awayScore: number | null;
  homeScore: number | null;
}

export const PICKS_PER_ROUND = 32;

/** The round a playoff team went out in, "champion", or "alive" (still playing). */
export type PlayoffExit = "WC" | "DIV" | "CON" | "SB" | "champion" | "alive";
const EXIT_ORDER: readonly PlayoffExit[] = ["WC", "DIV", "CON", "alive", "SB", "champion"];

/** AFC teams (ESPN ids): the bye seeds are found by conference while only the Wild Card games are listed. */
export const AFC_TEAMS: ReadonlySet<number> = new Set([2, 15, 17, 20, 33, 4, 5, 23, 34, 11, 30, 10, 7, 12, 13, 24]);

export interface TeamStanding {
  teamId: number;
  wins: number;
  losses: number;
  ties: number;
  /** Regular-season games played. */
  games: number;
  /** 0–1, a tie half a win; 0 with no games. */
  winPct: number;
  /** Combined record of every opponent on the regular-season schedule; null with no opponent games. */
  sos: number | null;
  pointDiff: number;
  /** Null = not in the playoffs (or not known yet). */
  playoff: PlayoffExit | null;
}

export type DraftOrderBasis = "record" | "playoffs" | "final";

export interface DraftOrder {
  /** The draft (the season after the games'). */
  year: number;
  /** The NFL season whose games set it. */
  season: number;
  basis: DraftOrderBasis;
  /** Round 1, slot 1 first (ESPN ids). */
  order: number[];
  /** Every team, in `order`'s order. */
  standings: TeamStanding[];
  /** Teams level on record and strength of schedule (point differential split them here; the NFL goes on to
   *  division / conference tiebreakers, then a coin toss). */
  unbroken: number[][];
  /** Groups of teams level on record, each rotating within itself round by round (slot order of round 1). */
  rotations: number[][];
  /** Regular-season games played so far / scheduled. */
  gamesPlayed: number;
  gamesScheduled: number;
}

const isFinal = (g: OrderGame) => g.awayScore != null && g.homeScore != null;

/** The order (see the header); null before any regular-season game of `season` is played. */
export function draftOrderFrom(games: readonly OrderGame[], season: number): DraftOrder | null {
  const reg = games.filter((g) => g.season === season && g.gameType === "REG");
  const played = reg.filter(isFinal);
  if (!played.length) return null;
  const teamIds = Object.keys(NFL_TEAMS).map(Number);

  // Records, as 2·wins + ties out of 2·games so equal records compare equal.
  const rec = new Map(teamIds.map((id) => [id, { wins: 0, losses: 0, ties: 0, pf: 0, pa: 0 }]));
  const opponents = new Map<number, number[]>(teamIds.map((id) => [id, []]));
  for (const g of reg) {
    const a = nflTeamId(g.awayTeam);
    const h = nflTeamId(g.homeTeam);
    if (a == null || h == null) continue;
    opponents.get(a)!.push(h);
    opponents.get(h)!.push(a);
    if (!isFinal(g)) continue;
    const ra = rec.get(a)!, rh = rec.get(h)!;
    ra.pf += g.awayScore!; ra.pa += g.homeScore!;
    rh.pf += g.homeScore!; rh.pa += g.awayScore!;
    if (g.awayScore! > g.homeScore!) { ra.wins++; rh.losses++; }
    else if (g.awayScore! < g.homeScore!) { rh.wins++; ra.losses++; }
    else { ra.ties++; rh.ties++; }
  }
  const points = (id: number) => { const r = rec.get(id)!; return { won: 2 * r.wins + r.ties, of: 2 * (r.wins + r.losses + r.ties) }; };

  const standings = new Map<number, TeamStanding>();
  for (const id of teamIds) {
    const r = rec.get(id)!;
    const games = r.wins + r.losses + r.ties;
    let won = 0, of = 0;
    for (const o of opponents.get(id)!) { const p = points(o); won += p.won; of += p.of; }
    standings.set(id, {
      teamId: id, wins: r.wins, losses: r.losses, ties: r.ties, games,
      winPct: games ? (2 * r.wins + r.ties) / (2 * games) : 0,
      sos: of ? won / of : null,
      pointDiff: r.pf - r.pa,
      playoff: null,
    });
  }

  // The playoffs, once nflverse lists their games.
  const post = games.filter((g) => g.season === season && g.gameType !== "REG");
  let basis: DraftOrderBasis = "record";
  if (post.length) {
    basis = "playoffs";
    const inField = new Set<number>();
    for (const g of post) for (const t of [g.awayTeam, g.homeTeam]) { const id = nflTeamId(t); if (id != null) inField.add(id); }
    // Only the Wild Card games listed: each conference's bye seed has the best record among its teams not in them.
    if (!post.some((g) => g.gameType !== "WC")) {
      for (const afc of [true, false]) {
        const rest = teamIds.filter((id) => AFC_TEAMS.has(id) === afc && !inField.has(id));
        const best = rest.sort((x, y) => standings.get(y)!.winPct - standings.get(x)!.winPct)[0];
        if (best != null) inField.add(best);
      }
    }
    for (const id of inField) standings.get(id)!.playoff = "alive";
    for (const g of post.filter(isFinal)) {
      const a = nflTeamId(g.awayTeam), h = nflTeamId(g.homeTeam);
      if (a == null || h == null || g.awayScore === g.homeScore) continue;
      const [winner, loser] = g.awayScore! > g.homeScore! ? [a, h] : [h, a];
      const exit = g.gameType as PlayoffExit;
      if (EXIT_ORDER.includes(exit)) standings.get(loser)!.playoff = exit;
      if (g.gameType === "SB") { standings.get(winner)!.playoff = "champion"; basis = "final"; }
    }
  }

  const byRecord = (x: TeamStanding, y: TeamStanding) =>
    x.winPct - y.winPct || (x.sos ?? 0) - (y.sos ?? 0) || x.pointDiff - y.pointDiff || x.teamId - y.teamId;
  const all = [...standings.values()];
  const groups: TeamStanding[][] = basis === "record"
    ? [all.sort(byRecord)]
    : [all.filter((s) => s.playoff == null).sort(byRecord),
       ...EXIT_ORDER.map((e) => all.filter((s) => s.playoff === e).sort(byRecord))];

  const unbroken: number[][] = [];
  const rotations: number[][] = [];
  for (const group of groups) {
    for (const run of runs(group, (x, y) => x.winPct === y.winPct)) {
      if (run.length > 1) rotations.push(run.map((s) => s.teamId));
      for (const tie of runs(run, (x, y) => x.sos === y.sos)) if (tie.length > 1) unbroken.push(tie.map((s) => s.teamId));
    }
  }
  const ordered = groups.flat();
  return {
    year: season + 1, season, basis,
    order: ordered.map((s) => s.teamId),
    standings: ordered,
    unbroken, rotations,
    gamesPlayed: played.length, gamesScheduled: reg.length,
  };
}

/** Consecutive runs of a sorted list that `same` holds across. */
function runs<T>(list: readonly T[], same: (a: T, b: T) => boolean): T[][] {
  const out: T[][] = [];
  for (const x of list) {
    const last = out[out.length - 1];
    if (last && same(last[last.length - 1], x)) last.push(x);
    else out.push([x]);
  }
  return out;
}

/** The team's slot (1–32) in `round`: round 1's, moved by its record group's rotation. Null when it isn't in the order. */
export function slotIn(order: Pick<DraftOrder, "order" | "rotations">, teamId: number, round: number): number | null {
  const base = order.order.indexOf(teamId);
  if (base < 0) return null;
  const group = order.rotations.find((r) => r.includes(teamId));
  if (!group) return base + 1;
  const start = order.order.indexOf(group[0]);
  const k = group.indexOf(teamId);
  const shift = (round - 1) % group.length;
  return start + ((k - shift + group.length) % group.length) + 1;
}

/** Overall number before compensatory picks. */
export const overallPick = (round: number, slot: number) => (round - 1) * PICKS_PER_ROUND + slot;

/** "1.07", "2.39", "5.144": the round, then the overall number. "R5" with no number. */
export const pickLabel = (round: number, overall: number | null) =>
  overall == null ? `R${round}` : `${round}.${String(overall).padStart(2, "0")}`;

/** "8-6" or "8-5-1". */
export const recordLabel = (s: Pick<TeamStanding, "wins" | "losses" | "ties">) =>
  `${s.wins}-${s.losses}${s.ties ? `-${s.ties}` : ""}`;
