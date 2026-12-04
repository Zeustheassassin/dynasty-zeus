// ============================================================
// The player layer (stage 5 of the 2026-11-29 prediction-model plan): splits
// the team layer's volume (teamLayer.ts) among the players who suit up and
// turns each one's shares and per-touch rates into a stat line in Sleeper
// keys, which computeLeagueFpts scores with any league's rules.
// ============================================================
// The chain for one team-game:
//   team layer   dropbacks, designed runs, pass / rush yards, pass / rush TDs
//   QBs          share of the QBs' dropbacks → attempts / sacks / scrambles,
//                completions, INTs, first downs; the team's passing yards and
//                TDs split by attempts
//   receivers    share of targets (team targets = attempts × targets per
//                attempt) → catches, first downs; yards = the team's passing
//                yards split by targets × yards per target; TDs = the team's
//                passing TDs split by a fitted mix of target, red-zone target,
//                end-zone target and past TD shares
//   rushers      share of designed runs (+ a QB's scrambles, + the starting
//                QB's kneel-downs) → yards = the team's rushing yards split by
//                carries × yards per carry (kneels left out of both, −1 yard
//                each); TDs = the team's rushing TDs split by a mix of carry,
//                red-zone carry, inside-5 carry and past TD shares
// The TD mixes are fitted per position (a QB's share of the team's rushing
// TDs is ~4 times his share of designed runs; a TE scores more per target
// than a WR), each with a fitted scale for the position (stage 10b: an RB's
// mix reads carry shares, which the backs own almost alone, and a QB's reads
// past TD shares, so the mixes added up to more than the team's TDs and
// renormalizing them cut the QB's share ~15%; the scale puts each position's
// total back). Every share is renormalized over the players who suit up, so
// a teammate who is out leaves his share to the rest; before that each
// estimate is raised to a fitted power (> 1 = more to the players with the
// big shares: a plain renormalization spreads a missing starter's share too
// evenly over the backups), and the depth chart's new starter starts from a
// starter's prior.
//
// Teammate out, by role and replacement quality: the snaps of the players
// who played in the offense's last two games and don't suit up now go back
// to the players at their position who do (water-filled: nobody past every
// snap, so the backups take what the starters can't). A player's target and
// carry estimates grow with his refilled snaps at his own per-snap rate
// (raised to a fitted power: 0 = plain renormalization, 1 = his per-snap
// rate holds on the new snaps), so a deep backup's per-snap rate is what the
// missing starter's snaps are worth. Target and carry estimates are also
// scaled by a fitted weight per position × depth tier before renormalizing
// (starters' estimates ran 2–5% short of their real shares and the deep
// tiers' long: the group averages and the shrinkage alone don't place the
// split right).
//
// Each share or rate is a weighted average of the player's earlier games
// (this season and last): a game's weight halves every `halfLife` of his
// games, last season's × `carry`, a game for another team × `moved`, a game
// in a different depth-chart role × `roleChange`. Then it is pulled toward
// his group's average (shares: position × depth tier; per-touch rates:
// position) by `k` games' worth of that average. The weights are fitted per
// share / rate on held-out seasons (scripts/model/fit-player-layer.ts).
//
// PFF (pffRoles.ts) adds each receiver's routes run (÷ the team's pass
// plays), targets per route, an RB's share of the run plays he's on the
// field for, and where he lines up (slot / inline), estimated the same way.
// The share regression: when the model carries a fitted `shareFit`, the
// team's targets and designed runs split by a conditional logit
// (conditionalLogit.ts) over who suits up: score = Σ coefficient × feature
// (log of his target / carry share estimate, route share, targets per
// route, snap share, refilled snaps or routes, position × tier), share =
// e^score over the team's. The power, tier weights and snap refill above
// are that model with three features; the regression fits every feature's
// weight per position at once (they ran too bunched: 1–3 target projections
// got 8–17% fewer, 4–8 got 3–12% more).
//
// The opposing defense (stage 7, defenseLayer.ts): projectPlayers takes a
// hook that adjusts each player's rates by the defense's tilts (yards per
// target and catch rate by his wide / slot mix, designed-run shares, a QB's
// scrambles / sacks / completions / INTs) and gives each catcher his
// "def_tgt", a feature of the target regression.
//
// Not here yet: 100-yard style bonuses and long-play counts (they need the
// per-game ranges of stage 10), weather (stage 8), availability (stage 9:
// the layer projects the players who suit up).
// Pure: rows in (nfl_player_games / nfl_depth_charts / nfl_games /
// nfl_pff_player_games shapes, the same offline and in Supabase), numbers out.
// ============================================================

import type { DepthChartRow, GameRow, PlayerGameRow } from "../nflverse/ingest";
import { scoreOf, softmaxShares } from "./conditionalLogit";
import type { DefenseModel } from "./defenseLayer";
import { pffPlayerKey, pffTeamKey, type PffPlayerRole, type PffRoleIndex } from "./pffRoles";

export const MODEL_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type ModelPosition = (typeof MODEL_POSITIONS)[number];

/** nflverse's position → the model's (FB is an RB). Null for anything else. */
export function modelPosition(pos: string | null | undefined): ModelPosition | null {
  if (pos === "FB" || pos === "HB") return "RB";
  return (MODEL_POSITIONS as readonly string[]).includes(pos ?? "") ? (pos as ModelPosition) : null;
}

// ── Depth tiers ──────────────────────────────────────────────

/** 1 starter, 2 second string, 3 deeper, 0 not on the chart. QBs: 1 = this game's starter. */
export type DepthTier = 0 | 1 | 2 | 3;

/** Order within the position (1 = top) up to which a player is tier 1, then tier 2; the rest are tier 3.
 *  WR 1–3 start (three-receiver sets). */
export const TIER_CUTS: Readonly<Record<ModelPosition, readonly [number, number]>> = { QB: [1, 2], RB: [1, 2], WR: [3, 5], TE: [1, 2] };

/** A depth chart's spot → the model position it lists (ESPN's 2025+ spots and the older weekly files). */
function chartPosition(pos: string): ModelPosition | "FB" | null {
  const p = pos.toUpperCase();
  if (p === "QB") return "QB";
  if (p === "RB" || p === "HB") return "RB";
  if (p === "FB") return "FB";
  if (/^(L|R|S)?WR(E)?$/.test(p)) return "WR";
  if (/^(L|R)?TE$/.test(p)) return "TE";
  return null;
}

/**
 * Each listed player's order within his position on one team-week's chart. The older weekly files
 * list two or three WRs (and sometimes two TEs) at rank 1, one per spot; ESPN's daily charts rank
 * the whole position. Sorting by rank, then by where the chart lists him, gives one order for both.
 * A fullback is always tier 3 at RB.
 */
export function chartTiers(chart: DepthChartRow["chart"]): Map<string, { pos: ModelPosition; order: number; tier: DepthTier }> {
  const groups = new Map<ModelPosition | "FB", { gsis: string; rank: number; at: number }[]>();
  chart.forEach((c, at) => {
    const pos = c.gsis ? chartPosition(c.pos ?? "") : null;
    if (!pos) return;
    const list = groups.get(pos);
    const entry = { gsis: c.gsis!, rank: c.rank ?? 99, at };
    if (list) list.push(entry);
    else groups.set(pos, [entry]);
  });
  const out = new Map<string, { pos: ModelPosition; order: number; tier: DepthTier }>();
  for (const [pos, list] of groups) {
    list.sort((a, b) => a.rank - b.rank || a.at - b.at);
    let order = 0;
    const seen = new Set<string>();
    for (const e of list) {
      if (seen.has(e.gsis)) continue;
      seen.add(e.gsis);
      order++;
      if (pos === "FB") {
        if (!out.has(e.gsis)) out.set(e.gsis, { pos: "RB", order: 99, tier: 3 });
        continue;
      }
      const [one, two] = TIER_CUTS[pos];
      const tier: DepthTier = order <= one ? 1 : order <= two ? 2 : 3;
      const prev = out.get(e.gsis);
      if (!prev || prev.tier > tier || prev.tier === 0) out.set(e.gsis, { pos, order, tier });
    }
  }
  return out;
}

export const tierKey = (season: number, week: number, team: string) => `${season}|${week}|${team}`;

/** Every team-week's chart tiers, keyed by tierKey. */
export function depthTierIndex(charts: readonly DepthChartRow[]): Map<string, ReturnType<typeof chartTiers>> {
  return new Map(charts.map((c) => [tierKey(c.season, c.week, c.team), chartTiers(c.chart)]));
}

/** Each game's starting QBs (nflverse), `${gameId}|${team}` → gsis id. */
export function startingQbs(games: readonly GameRow[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of games) {
    if (g.home_qb_gsis) out.set(`${g.game_id}|${g.home_team}`, g.home_qb_gsis);
    if (g.away_qb_gsis) out.set(`${g.game_id}|${g.away_team}`, g.away_qb_gsis);
  }
  return out;
}

/** A player's tier in one team-game: QBs by who started (else the chart), everyone else by the chart. */
export function tierFor(
  gsis: string, pos: ModelPosition, nflversePos: string | null, gameId: string | null, team: string,
  tiers: ReturnType<typeof chartTiers> | undefined, starters: ReadonlyMap<string, string>
): DepthTier {
  if (nflversePos === "FB") return 3;
  const listed = tiers?.get(gsis);
  if (pos === "QB") {
    const starter = gameId ? starters.get(`${gameId}|${team}`) : undefined;
    if (starter) return starter === gsis ? 1 : listed ? (listed.order <= 2 ? 2 : 3) : 0;
  }
  return listed ? listed.tier : 0;
}

// ── Team totals (summed over the team's players that game) ───

export interface TeamTotals {
  tgt: number; tgt_rz: number; tgt_ez: number; rec_td: number;
  designed: number; car_rz: number; car_i5: number; rush_td: number;
  qb_db: number;
  /** PFF's pass / run plays that game (0 = PFF hasn't read it). */
  pff_pass: number; pff_run: number;
}

const st = (g: PlayerGameRow, k: string) => g.stats?.[k] ?? 0;
const us = (g: PlayerGameRow, k: string) => g.usage?.[k] ?? 0;
/** A QB's dropbacks: attempts + sacks + scrambles. */
export const dropbacksOf = (g: PlayerGameRow) => st(g, "pass_att") + st(g, "pass_sack") + us(g, "rush_scramble");
/** Carries that weren't kneel-downs: designed runs + scrambles (nflverse's play-by-play counts). */
export const liveCarriesOf = (g: PlayerGameRow) => us(g, "rush_designed") + us(g, "rush_scramble");
/** Kneel-downs: the carries play-by-play didn't count as designed runs or scrambles. */
export const kneelsOf = (g: PlayerGameRow) => Math.max(0, st(g, "rush_att") - liveCarriesOf(g));
/** Yards a kneel-down loses (nflverse lines don't split them out; about one each). */
export const KNEEL_YARDS = 1;

export const teamGameKey = (gameId: string, team: string) => `${gameId}|${team}`;

export function teamTotals(rows: readonly PlayerGameRow[], pff?: PffRoleIndex): Map<string, TeamTotals> {
  const out = new Map<string, TeamTotals>();
  for (const g of rows) {
    if (!g.game_id || !g.team) continue;
    const key = teamGameKey(g.game_id, g.team);
    let t = out.get(key);
    if (!t) {
      const plays = pff?.teams.get(pffTeamKey(g.season, g.week, g.team));
      out.set(key, (t = { tgt: 0, tgt_rz: 0, tgt_ez: 0, rec_td: 0, designed: 0, car_rz: 0, car_i5: 0, rush_td: 0, qb_db: 0, pff_pass: plays?.pass ?? 0, pff_run: plays?.run ?? 0 }));
    }
    t.tgt += st(g, "rec_tgt");
    t.tgt_rz += us(g, "tgt_rz");
    t.tgt_ez += us(g, "tgt_ez");
    t.rec_td += st(g, "rec_td");
    t.designed += us(g, "rush_designed");
    t.car_rz += us(g, "car_rz");
    t.car_i5 += us(g, "car_i5");
    t.rush_td += st(g, "rush_td");
    if (modelPosition(g.position) === "QB") t.qb_db += dropbacksOf(g);
  }
  return out;
}

// ── Shares and rates ─────────────────────────────────────────

/** share: of a team total, renormalized over who suits up; touch: per his own touch; level: a per-game
 *  number (his snap share), averaged as is. Shares and levels read position × depth-tier priors. */
export type RateKind = "share" | "touch" | "level";

export interface RateDef {
  key: string;
  label: string;
  kind: RateKind;
  /** Positions it's estimated for (the rest get 0). */
  positions: readonly ModelPosition[];
  /** `role` = his PFF row that game (null = PFF hasn't read it or has no row for him). */
  num: (g: PlayerGameRow, team: TeamTotals, role: PffPlayerRole | null) => number;
  /** Share: the team's total that game. Touch: his own count. Level: 1 when the game has the number, else 0. */
  den: (g: PlayerGameRow, team: TeamTotals, role: PffPlayerRole | null) => number;
}

const ALL: readonly ModelPosition[] = MODEL_POSITIONS;
const CATCHERS: readonly ModelPosition[] = ["RB", "WR", "TE"];
const QB_ONLY: readonly ModelPosition[] = ["QB"];

const share = (key: string, label: string, positions: readonly ModelPosition[], num: (g: PlayerGameRow) => number, den: (t: TeamTotals) => number): RateDef =>
  ({ key, label, kind: "share", positions, num: (g) => num(g), den: (_g, t) => den(t) });
const touch = (key: string, label: string, positions: readonly ModelPosition[], num: (g: PlayerGameRow) => number, den: (g: PlayerGameRow) => number): RateDef =>
  ({ key, label, kind: "touch", positions, num: (g) => num(g), den: (g) => den(g) });
/** A per-game fraction of the team's PFF plays (routes ÷ pass plays…), known only when PFF has his row. */
const pffLevel = (key: string, label: string, positions: readonly ModelPosition[], part: (r: PffPlayerRole) => number, plays: (t: TeamTotals) => number): RateDef => ({
  key, label, kind: "level", positions,
  num: (_g, t, r) => (r && plays(t) > 0 ? Math.min(1, part(r) / plays(t)) : 0),
  den: (_g, t, r) => (r && plays(t) > 0 ? 1 : 0),
});
/** Targets per route vs one coverage (games with a receiving_scheme row: he was targeted). */
const schemeTprr = (key: string, label: string, tgt: (s: NonNullable<PffPlayerRole["scheme"]>) => number, routes: (s: NonNullable<PffPlayerRole["scheme"]>) => number): RateDef => ({
  key, label, kind: "touch", positions: CATCHERS,
  num: (_g, _t, r) => (r?.scheme && routes(r.scheme) > 0 ? tgt(r.scheme) : 0),
  den: (_g, _t, r) => (r?.scheme ? routes(r.scheme) : 0),
});

/** His pass snaps lined up there ÷ all his aligned pass snaps. */
const alignLevel = (key: string, label: string, positions: readonly ModelPosition[], part: (r: PffPlayerRole) => number): RateDef => {
  const aligned = (r: PffPlayerRole | null) => (r ? r.slot + r.wide + r.inline : 0);
  return { key, label, kind: "level", positions, num: (_g, _t, r) => (aligned(r) > 0 ? part(r!) / aligned(r) : 0), den: (_g, _t, r) => (aligned(r) > 0 ? 1 : 0) };
};

export const RATES: readonly RateDef[] = [
  share("tgt", "Target share", CATCHERS, (g) => st(g, "rec_tgt"), (t) => t.tgt),
  share("tgt_rz", "Red-zone target share", CATCHERS, (g) => us(g, "tgt_rz"), (t) => t.tgt_rz),
  share("tgt_ez", "End-zone target share", CATCHERS, (g) => us(g, "tgt_ez"), (t) => t.tgt_ez),
  share("rec_td", "Receiving TD share", CATCHERS, (g) => st(g, "rec_td"), (t) => t.rec_td),
  share("carry", "Designed-run share", ALL, (g) => us(g, "rush_designed"), (t) => t.designed),
  share("car_rz", "Red-zone carry share", ALL, (g) => us(g, "car_rz"), (t) => t.car_rz),
  share("car_i5", "Inside-5 carry share", ALL, (g) => us(g, "car_i5"), (t) => t.car_i5),
  share("rush_td", "Rushing TD share", ALL, (g) => st(g, "rush_td"), (t) => t.rush_td),
  share("db", "Dropback share", QB_ONLY, dropbacksOf, (t) => t.qb_db),
  { key: "snap", label: "Snap share", kind: "level", positions: CATCHERS, num: (g) => g.offense_pct ?? 0, den: (g) => (g.offense_pct == null ? 0 : 1) },
  touch("catch", "Catch rate", CATCHERS, (g) => st(g, "rec"), (g) => st(g, "rec_tgt")),
  touch("ypt", "Yards per target", CATCHERS, (g) => st(g, "rec_yd"), (g) => st(g, "rec_tgt")),
  touch("rec_fd", "First downs per catch", CATCHERS, (g) => st(g, "rec_fd"), (g) => st(g, "rec")),
  touch("ypc", "Yards per carry", ALL, (g) => st(g, "rush_yd") + KNEEL_YARDS * kneelsOf(g), liveCarriesOf),
  touch("rush_fd", "First downs per carry", ALL, (g) => st(g, "rush_fd"), liveCarriesOf),
  touch("fum", "Lost fumbles per touch", ALL, (g) => st(g, "fum_lost"), (g) => st(g, "rec") + st(g, "rush_att") + (modelPosition(g.position) === "QB" ? dropbacksOf(g) : 0)),
  touch("att_db", "Attempts per dropback", QB_ONLY, (g) => st(g, "pass_att"), dropbacksOf),
  touch("sack_db", "Sacks per dropback", QB_ONLY, (g) => st(g, "pass_sack"), dropbacksOf),
  touch("scr_db", "Scrambles per dropback", QB_ONLY, (g) => us(g, "rush_scramble"), dropbacksOf),
  touch("cmp", "Completion rate", QB_ONLY, (g) => st(g, "pass_cmp"), (g) => st(g, "pass_att")),
  touch("int", "INTs per attempt", QB_ONLY, (g) => st(g, "pass_int"), (g) => st(g, "pass_att")),
  touch("pass_fd", "First downs per attempt", QB_ONLY, (g) => st(g, "pass_fd"), (g) => st(g, "pass_att")),
  // PFF (the games it has read).
  pffLevel("route", "Route share", CATCHERS, (r) => r.routes, (t) => t.pff_pass),
  { key: "tprr", label: "Targets per route", kind: "touch", positions: CATCHERS, num: (g, _t, r) => (r && r.routes > 0 ? st(g, "rec_tgt") : 0), den: (_g, _t, r) => r?.routes ?? 0 },
  pffLevel("run_snap", "Run-play snap share", ["RB"], (r) => r.runSnaps, (t) => t.pff_run),
  alignLevel("slot", "Slot rate", ["WR", "TE"], (r) => r.slot),
  alignLevel("inline", "Inline rate", ["TE"], (r) => r.inline),
  // Stage 7: targets per route vs man and vs zone (PFF's receiving_scheme, games he was targeted in), read with how much
  // man the defense plays (defenseLayer.ts man_edge).
  schemeTprr("man_tprr", "Targets per route vs man", (s) => s.manTargets, (s) => s.manRoutes),
  schemeTprr("zone_tprr", "Targets per route vs zone", (s) => s.zoneTargets, (s) => s.zoneRoutes),
];
export const RATE_INDEX: ReadonlyMap<string, number> = new Map(RATES.map((r, i) => [r.key, i]));
const R = (key: string) => RATE_INDEX.get(key)!;

// ── Observations: one per player-game played ─────────────────

export interface PlayerGameObs {
  gsis: string;
  season: number;
  week: number;
  /** season × 100 + week. */
  order: number;
  gameId: string;
  team: string;
  pos: ModelPosition;
  tier: DepthTier;
  num: Float64Array;
  den: Float64Array;
  /** A short game for a regular (SHORT_GAME): his snaps as a fraction of his usual share, the median of his last
   *  USUAL_GAMES games that weren't short. Absent = a full game, or no usual share to hold it against. */
  cut?: number;
  /** His team's next game that season (its order): a game he isn't in before he plays again is one he missed. */
  nextTeamOrder?: number;
}

export const gameOrder = (season: number, week: number) => season * 100 + week;

/** A regular plays at least this share of the offense's snaps over his last games (a committee back does). */
export const REGULAR_SNAPS = 0.3;
/** A game under this fraction of his usual snaps is a short one. */
export const SHORT_GAME = 0.6;
/** His usual snap share: the median of his last this-many games that weren't short (at least two). */
export const USUAL_GAMES = 4;
/** A short game never counts for less than this fraction of a game. */
const MIN_CUT = 0.05;

const medianOf = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Marks each player's short games and each game's next team game (2026-12-04). A game a player leaves hurt sits in
 * his window as a full game of small shares: the team's whole total is the denominator, so two quarters of work
 * read as half his role, and with the short memories the volume rates have (snap share halves every 1.5 games,
 * carries every 3, targets every 5) he ran low for weeks after he came back (2022–2025, a line of 8+: his second
 * game back 1.2 points low, his third 2.3; RotoWire 0.3 high and 1.3 low on the same games). The same drop without
 * an injury (a benching, a lost job) is news about his role, so a short game is only read differently when an
 * absence stands beside it: windowBefore decides, from what was known before the game being projected.
 * `lists`: each player's games, oldest first. `snaps`: a game's share of the offense's snaps (null = unknown).
 */
function markShortGames(lists: Iterable<PlayerGameObs[]>, snaps: ReadonlyMap<PlayerGameObs, number | null>): void {
  const teamOrders = new Map<string, Set<number>>();
  const all = [...lists];
  for (const list of all) for (const o of list) (teamOrders.get(o.team) ?? teamOrders.set(o.team, new Set()).get(o.team)!).add(o.order);
  const sorted = new Map([...teamOrders].map(([team, set]) => [team, [...set].sort((a, b) => a - b)]));
  for (const list of all) {
    const usual: number[] = [];
    /** His last game when it was short, and its snaps: a second short game straight after it is his new level. */
    let lastShort: { o: PlayerGameObs; pct: number } | null = null;
    for (const o of list) {
      const next = sorted.get(o.team)!.find((x) => x > o.order);
      if (next != null && Math.floor(next / 100) === o.season) o.nextTeamOrder = next;
      const pct = snaps.get(o) ?? null;
      if (pct == null) { lastShort = null; continue; }
      const recent = usual.slice(-USUAL_GAMES);
      const norm = recent.length >= 2 ? medianOf(recent) : NaN;
      if (!(norm >= REGULAR_SNAPS && pct < SHORT_GAME * norm)) {
        usual.push(pct);
        lastShort = null;
      } else if (lastShort && lastShort.o.team === o.team && lastShort.o.nextTeamOrder === o.order) {
        // Two short games in a row with no game missed between them: a smaller role, not an injury. His usual share
        // starts over from these two (the first stays marked: before this game nobody could tell).
        usual.length = 0;
        usual.push(lastShort.pct, pct);
        lastShort = null;
      } else {
        o.cut = Math.max(MIN_CUT, pct / norm);
        lastShort = { o, pct };
      }
    }
  }
}

/** A player-game counts as played with offensive snaps or any stat. */
export const playedGame = (g: Pick<PlayerGameRow, "offense_snaps" | "stats">) =>
  (g.offense_snaps ?? 0) > 0 || Object.keys(g.stats ?? {}).length > 0;

/** Every played player-game's shares and rates (numerators and denominators), grouped by player, oldest first.
 *  Without `pff` (or for games PFF hasn't read) the PFF rates have no games. */
export function buildObservations(input: {
  rows: readonly PlayerGameRow[];
  charts: readonly DepthChartRow[];
  games: readonly GameRow[];
  pff?: PffRoleIndex;
}): Map<string, PlayerGameObs[]> {
  const totals = teamTotals(input.rows, input.pff);
  const tiers = depthTierIndex(input.charts);
  const starters = startingQbs(input.games);
  const out = new Map<string, PlayerGameObs[]>();
  const snaps = new Map<PlayerGameObs, number | null>();
  for (const g of input.rows) {
    const pos = modelPosition(g.position);
    if (!pos || !g.game_id || !g.team || !playedGame(g)) continue;
    const t = totals.get(teamGameKey(g.game_id, g.team))!;
    const role = input.pff?.players.get(pffPlayerKey(g.season, g.week, g.gsis_id)) ?? null;
    const num = new Float64Array(RATES.length);
    const den = new Float64Array(RATES.length);
    RATES.forEach((r, i) => {
      if (!r.positions.includes(pos)) return;
      num[i] = r.num(g, t, role);
      den[i] = r.den(g, t, role);
    });
    const obs: PlayerGameObs = {
      gsis: g.gsis_id, season: g.season, week: g.week, order: gameOrder(g.season, g.week), gameId: g.game_id, team: g.team, pos,
      tier: tierFor(g.gsis_id, pos, g.position, g.game_id, g.team, tiers.get(tierKey(g.season, g.week, g.team)), starters),
      num, den,
    };
    snaps.set(obs, g.offense_pct ?? null);
    const list = out.get(g.gsis_id);
    if (list) list.push(obs);
    else out.set(g.gsis_id, [obs]);
  }
  for (const list of out.values()) list.sort((a, b) => a.order - b.order);
  markShortGames(out.values(), snaps);
  return out;
}

// ── The estimate before a game ───────────────────────────────

export interface RateParams {
  /** His games until an earlier game's weight halves. */
  halfLife: number;
  /** Weight on last season's games (1 = same as this season's). */
  carry: number;
  /** Weight on games for another team. */
  moved: number;
  /** Weight on games in a different depth tier (either one off the chart = no change). */
  roleChange: number;
  /** Games' worth of his group's average mixed in. */
  k: number;
  /** How much the part he missed of a game he left hurt counts (WindowGame.short "hurt"): 1 or absent = all of it
   *  (the game as it was, as before 2026-12-04), 0 = none (a share reads the team's total cut to the snaps he
   *  played: half a game of work is half a game; a per-game level skips the game). Shares and levels only: a
   *  per-touch rate already counts only the touches he had. */
  hurt?: number;
  /** The same for a short first game back from an absence (WindowGame.short "back"). */
  ramp?: number;
}

export interface RatePrior {
  /** The group's rate: Σ numerator ÷ Σ denominator. */
  mean: number;
  /** The group's average denominator per game (k games of it = the prior's weight). */
  den: number;
}

/** What the estimate is for: the game ahead. */
export interface EstimateTarget {
  season: number;
  order: number;
  team: string;
  tier: DepthTier;
}

/** One earlier game in a player's window and what sets its weight. */
export interface WindowGame {
  obs: PlayerGameObs;
  /** His games since (0 = his last one). */
  ago: number;
  lastSeason: boolean;
  moved: boolean;
  roleChange: boolean;
  /** A short game (PlayerGameObs.cut) with an absence beside it: "hurt" = he missed his team's next game (he left
   *  this one hurt), "back" = his first game after missing one. Absent = a full game, or a short one with no
   *  absence beside it (a benching, a blowout, a lost job: that game is news about his role). */
  short?: "hurt" | "back";
}

/** His games before the target (this season and last), newest first. `list` = his games, oldest first. */
export function windowBefore(list: readonly PlayerGameObs[], target: EstimateTarget): WindowGame[] {
  const out: WindowGame[] = [];
  let ago = 0;
  for (let j = list.length - 1; j >= 0; j--) {
    const o = list[j];
    if (o.order >= target.order) continue;
    if (o.season < target.season - 1) break;
    let short: WindowGame["short"];
    if (o.cut != null) {
      // Only what was known before the target game: his next game (or the target itself) and his team's games until then.
      const next = list[j + 1];
      const nextOrder = next && next.order < target.order ? next.order : target.order;
      const nextTeam = next && next.order < target.order ? next.team : target.team;
      const prev = list[j - 1];
      if (o.nextTeamOrder != null && o.nextTeamOrder < nextOrder && nextTeam === o.team) short = "hurt";
      else if (prev && prev.team === o.team && prev.nextTeamOrder != null && prev.nextTeamOrder < o.order) short = "back";
    }
    out.push({
      obs: o, ago: ago++, lastSeason: o.season < target.season, moved: o.team !== target.team,
      roleChange: o.tier !== 0 && target.tier !== 0 && o.tier !== target.tier, ...(short ? { short } : {}),
    });
  }
  return out;
}

export const gameWeight = (w: WindowGame, p: RateParams) =>
  Math.pow(0.5, w.ago / p.halfLife) * (w.lastSeason ? p.carry : 1) * (w.moved ? p.moved : 1) * (w.roleChange ? p.roleChange : 1);

/** How much of a short game's missed part counts for this rate's weights (1 = the game as it was). */
const shortKeep = (w: WindowGame, p: RateParams) => (w.short === "hurt" ? p.hurt ?? 1 : w.short === "back" ? p.ramp ?? 1 : 1);

export interface RateSums {
  num: number;
  den: number;
  /** Weighted games. */
  games: number;
}

/** Σ weight × numerator and × denominator over the window, for one rate. */
export function windowSums(window: readonly WindowGame[], r: number, p: RateParams): RateSums {
  let num = 0, den = 0, games = 0;
  const kind = RATES[r].kind;
  for (const w of window) {
    const wt = gameWeight(w, p);
    const keep = w.short && kind !== "touch" ? shortKeep(w, p) : 1;
    if (keep < 1) {
      // A share: the team's total cut toward the part of the game he played. A level: the game counts for less.
      const cut = w.obs.cut ?? 1;
      num += wt * w.obs.num[r] * (kind === "level" ? keep : 1);
      den += wt * w.obs.den[r] * (kind === "level" ? keep : cut + (1 - cut) * keep);
    } else {
      num += wt * w.obs.num[r];
      den += wt * w.obs.den[r];
    }
    games += wt;
  }
  return { num, den, games };
}

/** The weighted average pulled toward the prior by k games of it. */
export function shrink(s: Pick<RateSums, "num" | "den">, prior: RatePrior, k: number): number {
  const pn = k * prior.mean * prior.den;
  const pd = k * prior.den;
  const d = s.den + pd;
  return d > 0 ? (s.num + pn) / d : prior.mean;
}

/** The prior group a rate reads: shares by position × depth tier, per-touch rates by position. */
export const priorGroup = (rate: RateDef, pos: ModelPosition, tier: DepthTier) => (rate.kind === "touch" ? pos : `${pos}${tier}`);

/** Seasons until an older season's games count half in the group averages (league trends: TE usage and
 *  completion rates have climbed every year since 2018). */
export const PRIOR_SEASON_HALF_LIFE = 2;

/**
 * Each rate's group averages over the given player-games, the latest season's games counting most (each
 * season back × 0.5^(1 / PRIOR_SEASON_HALF_LIFE)). A group with under `minGames` games reads its position's.
 */
export function ratePriors(obs: Iterable<PlayerGameObs>, minGames = 30, seasonHalfLife = PRIOR_SEASON_HALF_LIFE): Record<string, Record<string, RatePrior>> {
  const all = [...obs];
  const latest = all.reduce((m, o) => Math.max(m, o.season), -Infinity);
  const acc = RATES.map(() => new Map<string, { num: number; den: number; n: number; games: number }>());
  for (const o of all) {
    const w = Math.pow(0.5, (latest - o.season) / seasonHalfLife);
    RATES.forEach((r, i) => {
      if (!r.positions.includes(o.pos)) return;
      for (const key of [priorGroup(r, o.pos, o.tier), o.pos]) {
        let a = acc[i].get(key);
        if (!a) acc[i].set(key, (a = { num: 0, den: 0, n: 0, games: 0 }));
        a.num += w * o.num[i];
        a.den += w * o.den[i];
        a.n += w;
        a.games++;
        if (r.kind === "touch") break;
      }
    });
  }
  const out: Record<string, Record<string, RatePrior>> = {};
  RATES.forEach((r, i) => {
    const groups: Record<string, RatePrior> = {};
    const posLevel = (pos: string) => acc[i].get(pos);
    for (const [key, a] of acc[i]) {
      const base = a.games >= minGames ? a : posLevel(key.slice(0, 2)) ?? a;
      groups[key] = { mean: base.den > 0 ? base.num / base.den : 0, den: base.n > 0 ? base.den / base.n : 0 };
    }
    out[r.key] = groups;
  });
  return out;
}

/** A rate's prior for a player: his group's, else his position's, else nothing (0). */
export function priorFor(priors: Record<string, Record<string, RatePrior>>, rate: RateDef, pos: ModelPosition, tier: DepthTier): RatePrior {
  const g = priors[rate.key];
  return g?.[priorGroup(rate, pos, tier)] ?? g?.[pos] ?? { mean: 0, den: 0 };
}

// ── The model ────────────────────────────────────────────────

export interface LeagueConstants {
  /** Targets per pass attempt. */
  tgtPerAtt: number;
  /** Per team-game. */
  pass2pt: number;
  rec2pt: number;
  rush2pt: number;
  /** Offensive TDs per team-game (the 2-pt tries scale with them). */
  tdPerTeamGame: number;
  /** All fumbles per lost fumble. */
  fumPerLost: number;
  /** Kneel-downs per team-game (the starting QB's). */
  kneels: number;
}

/** How each TD share is split, per position: weights over [overall share, red-zone share, end-zone / inside-5
 *  share, past TD share]. The mixed shares are renormalized over the team. */
export interface TdMix {
  rec: Partial<Record<ModelPosition, readonly number[]>>;
  rush: Partial<Record<ModelPosition, readonly number[]>>;
  /** × a position's mixed share before renormalizing over the team (missing = 1). Only the scales' ratios matter. */
  scale?: { rec?: Partial<Record<ModelPosition, number>>; rush?: Partial<Record<ModelPosition, number>> };
}
export const REC_TD_PARTS = ["tgt", "tgt_rz", "tgt_ez", "rec_td"] as const;
export const RUSH_TD_PARTS = ["carry", "car_rz", "car_i5", "rush_td"] as const;

export interface PlayerLayerModel {
  builtAt: string;
  trainedOn: number[];
  /** Rate key → its fitted weights. */
  params: Record<string, RateParams>;
  /** Rate key → group → prior. */
  priors: Record<string, Record<string, RatePrior>>;
  /** Share key → the power each estimate is raised to before renormalizing (1 = as is). */
  shape: Record<string, number>;
  /** How much a player's target / carry estimate grows with his refilled snaps: estimate × (refilled ÷ his
   *  usual snap share)^power (0 = off). */
  refill: { tgt: number; carry: number };
  /** Share key → position × depth tier ("WR1") → weight on the estimate before renormalizing (missing = 1).
   *  Not used for a share the regression splits (shareFit). */
  tierWeight?: Record<string, Record<string, number>>;
  /** The share regression: "tgt" / "carry" → its features and coefficients (missing = the power / tier-weight split). */
  shareFit?: Partial<Record<ShareKey, ShareFit>>;
  /** The defense layer's weights (stage 7, defenseLayer.ts; missing = no defense tilts). */
  defense?: DefenseModel;
  tdMix: TdMix;
  league: LeagueConstants;
}

// ── The share regression ─────────────────────────────────────

export type ShareKey = "tgt" | "carry";

export interface ShareFit {
  /** Feature names (shareFeature). */
  features: string[];
  coef: number[];
}

/** What a player's share score reads before one game. */
export interface ShareContext {
  pos: ModelPosition;
  tier: DepthTier;
  /** estimateRates' output (before any refill). */
  rates: ArrayLike<number>;
  /** His refilled ÷ usual snaps and routes (1 = nobody's missing at his position). */
  snapRefill: number;
  routeRefill: number;
  /** The opposing defense's log tilt of targets toward his alignment (defenseLayer.ts; 0 = none). */
  defTgt?: number;
  /** The defense's man tilt × his man-vs-zone edge (defenseLayer.ts; 0 = none). */
  manEdge?: number;
}

/** Below this a share or rate's log is floored (an estimate of 0). */
const LOG_FLOOR = 1e-4;
const logOf = (x: number) => Math.log(Math.max(LOG_FLOOR, x));

const BASE_FEATURES: Readonly<Record<string, (c: ShareContext) => number>> = {
  log_tgt: (c) => logOf(c.rates[R("tgt")]),
  log_carry: (c) => logOf(c.rates[R("carry")]),
  log_snap: (c) => logOf(c.rates[R("snap")]),
  log_route: (c) => logOf(c.rates[R("route")]),
  log_tprr: (c) => logOf(c.rates[R("tprr")]),
  log_run_snap: (c) => logOf(c.rates[R("run_snap")]),
  slot: (c) => c.rates[R("slot")],
  inline: (c) => c.rates[R("inline")],
  log_snap_refill: (c) => Math.log(c.snapRefill),
  log_route_refill: (c) => Math.log(c.routeRefill),
  def_tgt: (c) => c.defTgt ?? 0,
  man_edge: (c) => c.manEdge ?? 0,
};

/** The target regression's coefficient on a feature for a position (its "WR:" one + an unprefixed one; 0 = none). */
export function featureCoef(fit: ShareFit | undefined, pos: ModelPosition, feature: string): number {
  if (!fit) return 0;
  const k = fit.features.indexOf(`${pos}:${feature}`);
  const all = fit.features.indexOf(feature);
  return (k >= 0 ? fit.coef[k] : 0) + (all >= 0 ? fit.coef[all] : 0);
}

/** A feature's value: a base feature, "WR:log_route" = log_route for WRs only (0 for the rest), "is_WR1" = 1 for that position × tier. */
export function shareFeature(name: string, c: ShareContext): number {
  if (name.startsWith("is_")) return `${c.pos}${c.tier}` === name.slice(3) ? 1 : 0;
  const colon = name.indexOf(":");
  if (colon > 0) return name.slice(0, colon) === c.pos ? shareFeature(name.slice(colon + 1), c) : 0;
  const f = BASE_FEATURES[name];
  if (!f) throw new Error(`unknown share feature "${name}"`);
  return f(c);
}

export const shareFeatures = (names: readonly string[], c: ShareContext): number[] => names.map((n) => shareFeature(n, c));

/** The regression's split over the eligible players (the rest get 0). */
export function logitShares(fit: ShareFit, contexts: readonly ShareContext[], eligible: readonly boolean[]): number[] {
  const idx = contexts.map((_, i) => i).filter((i) => eligible[i]);
  const shares = softmaxShares(idx.map((i) => scoreOf(fit.coef, shareFeatures(fit.features, contexts[i]))));
  const out = new Array<number>(contexts.length).fill(0);
  idx.forEach((i, j) => { out[i] = shares[j]; });
  return out;
}

/** League constants over the given rows (the team totals that go with them). */
export function leagueConstants(rows: readonly PlayerGameRow[]): LeagueConstants {
  let tgt = 0, att = 0, pass2 = 0, rec2 = 0, rush2 = 0, tds = 0, fum = 0, lost = 0, kneels = 0;
  const games = new Set<string>();
  for (const g of rows) {
    if (!g.game_id || !g.team || !modelPosition(g.position)) continue;
    games.add(teamGameKey(g.game_id, g.team));
    tgt += st(g, "rec_tgt");
    att += st(g, "pass_att");
    pass2 += st(g, "pass_2pt");
    rec2 += st(g, "rec_2pt");
    rush2 += st(g, "rush_2pt");
    tds += st(g, "rec_td") + st(g, "rush_td");
    fum += st(g, "fum");
    lost += st(g, "fum_lost");
    if (modelPosition(g.position) === "QB") kneels += kneelsOf(g);
  }
  const n = games.size || 1;
  return {
    tgtPerAtt: att > 0 ? tgt / att : 0.95, pass2pt: pass2 / n, rec2pt: rec2 / n, rush2pt: rush2 / n,
    tdPerTeamGame: tds / n || 2.3, fumPerLost: lost > 0 ? fum / lost : 2, kneels: kneels / n,
  };
}

/** Every rate's estimate for one player before one game. */
export function estimateRates(model: Pick<PlayerLayerModel, "params" | "priors">, history: readonly PlayerGameObs[] | undefined, pos: ModelPosition, target: EstimateTarget): number[] {
  const window = history ? windowBefore(history, target) : [];
  return RATES.map((r, i) => {
    if (!r.positions.includes(pos)) return 0;
    const p = model.params[r.key];
    const prior = priorFor(model.priors, r, pos, target.tier);
    // A model fit before this rate existed: its group's average.
    return p ? shrink(windowSums(window, i, p), prior, p.k) : prior.mean;
  });
}

// ── Stat lines for one team-game ─────────────────────────────

/** The team layer's numbers for one offense in one game (TeamProjection.values). */
export interface TeamVolume {
  dropbacks: number;
  designed_rushes: number;
  pass_yd: number;
  rush_yd: number;
  pass_td: number;
  rush_td: number;
}

export interface SuitedUp {
  id: string;
  pos: ModelPosition;
  /** His depth tier this game (the tier weights read it; 0 when not given). */
  tier?: DepthTier;
  /** estimateRates' output (RATES order). */
  rates: readonly number[];
  /** × his target / carry / TD shares, teammates absorbing the rest (availability.ts usageFactor: his first game back,
   *  playing through a tag). 1 when absent. */
  usage?: number;
}

/** Each eligible player's share × his usage, renormalized to the eligible total (the rest are unchanged). */
export function usageShares(shares: readonly number[], usage: readonly number[], eligible: readonly boolean[]): number[] {
  let total = 0, sum = 0;
  const scaled = shares.map((x, i) => {
    if (!eligible[i]) return x;
    total += x;
    const y = x * (usage[i] ?? 1);
    sum += y;
    return y;
  });
  return sum > 0 ? scaled.map((x, i) => (eligible[i] ? (x * total) / sum : x)) : [...shares];
}

export interface PlayerLine {
  id: string;
  pos: ModelPosition;
  stats: Record<string, number>;
  /** His normalized shares this game (what the reasons show). */
  shares: { tgt: number; carry: number; db: number; recTd: number; rushTd: number };
  /** The team's targets this game (attempts × targets per attempt). */
  teamTargets: number;
  /** His target share with the defense's def_tgt / man_edge ÷ without them (set when the regression read one). */
  defTgtChange?: number;
}

/** Values over their total (0s when the total is 0). */
export function toShares(vals: readonly number[]): number[] {
  const total = vals.reduce((s, v) => s + v, 0);
  return vals.map((v) => (total > 0 ? v / total : 0));
}

/** One share's estimates (raised to `power`) over the eligible players' total (null = not eligible). */
export const shapedShares = (estimates: readonly (number | null)[], power: number): number[] =>
  toShares(estimates.map((v) => (v == null || !(v > 0) ? 0 : power === 1 ? v : Math.pow(v, power))));

function normalize(players: readonly SuitedUp[], r: number, eligible: (p: SuitedUp) => boolean, power: number): number[] {
  return shapedShares(players.map((p) => (eligible(p) ? p.rates[r] : null)), power);
}

/** Even weights when a position has no fitted mix. */
const evenMix = (n: number) => new Array<number>(n).fill(1 / n);

/** Each player's TD share: his position's mix of the part shares × the position's scale, renormalized over the team
 *  (null position = not eligible). */
export function mixedShares(
  partShares: readonly (readonly number[])[], positions: readonly (ModelPosition | null)[], mix: TdMix["rec"],
  scale?: Partial<Record<ModelPosition, number>>
): number[] {
  return toShares(positions.map((pos, i) => {
    if (!pos) return 0;
    const w = mix[pos] ?? evenMix(partShares.length);
    const wsum = w.reduce((s, x) => s + x, 0) || 1;
    let v = 0;
    for (let m = 0; m < partShares.length; m++) v += (w[m] / wsum) * partShares[m][i];
    return v * Math.max(0, scale?.[pos] ?? 1);
  }));
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Most of the offense's snaps a player can take. */
export const SNAP_CAP = 1;

/**
 * Snaps left by missing teammates, water-filled over the players at their position who suit up: each
 * one's usual snap share × a common factor ≥ 1, capped at SNAP_CAP, adding up to the group's usual total
 * (theirs + the missing players'). Returns each player's refilled ÷ usual snaps (1 = unchanged).
 */
export function refillFactors(usual: readonly number[], vacated: number): number[] {
  const e = usual.map((x) => Math.min(SNAP_CAP, Math.max(0.01, x)));
  if (!(vacated > 0) || e.length === 0) return e.map(() => 1);
  const goal = Math.min(e.length * SNAP_CAP, e.reduce((a, b) => a + b, 0) + vacated);
  const filled = (f: number) => e.reduce((sum, x) => sum + Math.min(SNAP_CAP, f * x), 0);
  let lo = 1, hi = 1;
  while (filled(hi) < goal - 1e-9 && hi < 1e6) hi *= 2;
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) / 2;
    if (filled(mid) < goal) lo = mid;
    else hi = mid;
  }
  return e.map((x) => Math.min(SNAP_CAP, hi * x) / x);
}

/** Each player's refilled ÷ usual snaps (key "snap") or routes ("route"): the missing players' usual amount at
 *  his position water-filled over the players there who suit up (refillFactors). QBs: 1. */
export function positionRefill(players: readonly Pick<SuitedUp, "pos" | "rates">[], vacated: Partial<Record<ModelPosition, number>> | undefined, key: "snap" | "route" = "snap"): number[] {
  const factor = new Array<number>(players.length).fill(1);
  if (!vacated) return factor;
  for (const pos of ["RB", "WR", "TE"] as const) {
    if (!(vacated[pos]! > 0)) continue;
    const idx = players.map((p, i) => (p.pos === pos ? i : -1)).filter((i) => i >= 0);
    const f = refillFactors(idx.map((i) => players[i].rates[R(key)]), vacated[pos] ?? 0);
    idx.forEach((i, j) => { factor[i] = f[j]; });
  }
  return factor;
}

/** Players' rates with targets and carries (and their TD parts) grown by their refilled snaps. */
export function refilledPlayers(
  players: readonly SuitedUp[], vacated: Partial<Record<ModelPosition, number>> | undefined, refill: PlayerLayerModel["refill"] | undefined,
  factor: readonly number[] = positionRefill(players, vacated)
): SuitedUp[] {
  if (!vacated || !refill || (refill.tgt === 0 && refill.carry === 0)) return [...players];
  const recParts = REC_TD_PARTS.map(R), rushParts = RUSH_TD_PARTS.map(R);
  return players.map((p, i) => {
    if (factor[i] === 1) return p;
    const rates = [...p.rates];
    const ft = Math.pow(factor[i], refill.tgt), fc = Math.pow(factor[i], refill.carry);
    for (const r of recParts) rates[r] *= ft;
    for (const r of rushParts) rates[r] *= fc;
    return { ...p, rates };
  });
}

/** Players' rates with each weighted share's estimate × its position × tier weight (keys in `skip` left alone). */
export function tierWeighted(players: readonly SuitedUp[], weights: PlayerLayerModel["tierWeight"], skip?: PlayerLayerModel["shareFit"]): SuitedUp[] {
  const keys = Object.keys(weights ?? {}).filter((k) => !skip?.[k as ShareKey]);
  if (!keys.length) return [...players];
  return players.map((p) => {
    const rates = [...p.rates];
    for (const key of keys) rates[R(key)] *= weights![key][`${p.pos}${p.tier ?? 0}`] ?? 1;
    return { ...p, rates };
  });
}

/** Each position's usual snaps and routes of the players missing from the offense's last games (vacatedLevels). */
export interface Vacated {
  snap?: Partial<Record<ModelPosition, number>>;
  route?: Partial<Record<ModelPosition, number>>;
}

/** The stat lines of every player who suits up for one offense, from the team's volume. `vacated`: a position →
 *  snaps record (the snap refill alone) or both snaps and routes. `defTgt`: each player's def_tgt (defenseLayer.ts),
 *  read by a target regression that has the feature. */
export function assembleStatLines(
  volume: TeamVolume, suitedUp: readonly SuitedUp[],
  model: Pick<PlayerLayerModel, "tdMix" | "league" | "shape"> & Partial<Pick<PlayerLayerModel, "refill" | "tierWeight" | "shareFit">>,
  vacated?: Partial<Record<ModelPosition, number>> | Vacated,
  defense?: { defTgt: readonly number[]; manEdge?: readonly number[] }
): PlayerLine[] {
  const defTgt = defense?.defTgt, manEdge = defense?.manEdge;
  const L = model.league;
  const v: Vacated = vacated && ("snap" in vacated || "route" in vacated) ? (vacated as Vacated) : { snap: vacated as Partial<Record<ModelPosition, number>> | undefined };
  const snapRefill = positionRefill(suitedUp, v.snap, "snap");
  const players = tierWeighted(refilledPlayers(suitedUp, v.snap, model.refill, snapRefill), model.tierWeight, model.shareFit);
  const isQb = (p: SuitedUp) => p.pos === "QB";
  const catcher = (p: SuitedUp) => p.pos !== "QB";
  const anyone = () => true;
  const power = (key: string) => model.shape[key] ?? 1;
  // Usage (availability): his share × usage, teammates absorbing the rest; every split below reads it.
  const usage = suitedUp.map((p) => p.usage ?? 1);
  const usageOn = usage.some((u) => u !== 1);
  const withUsage = (sh: number[], eligible: (p: SuitedUp) => boolean) => (usageOn ? usageShares(sh, usage, players.map(eligible)) : sh);
  const shares = (key: string, eligible: (p: SuitedUp) => boolean) => withUsage(normalize(players, R(key), eligible, power(key)), eligible);
  // The regression's split where the model has one (it reads the estimates before any refill: the refill is a feature).
  const routeRefill = model.shareFit ? positionRefill(suitedUp, v.route, "route") : null;
  const contexts = model.shareFit
    ? suitedUp.map((p, i): ShareContext => ({ pos: p.pos, tier: p.tier ?? 0, rates: p.rates, snapRefill: snapRefill[i], routeRefill: routeRefill![i], defTgt: defTgt?.[i] ?? 0, manEdge: manEdge?.[i] ?? 0 }))
    : null;
  const mainShares = (key: ShareKey, eligible: (p: SuitedUp) => boolean) => {
    const fit = model.shareFit?.[key];
    return fit ? withUsage(logitShares(fit, contexts!, players.map(eligible)), eligible) : shares(key, eligible);
  };
  /** The target split without the defense (what the reasons compare against), when the regression reads def_tgt. */
  const tgtFit = model.shareFit?.tgt;
  const readsDef = !!(tgtFit && defense && tgtFit.features.some((f) => f.endsWith("def_tgt") || f.endsWith("man_edge")) &&
    (defTgt!.some((x) => x !== 0) || !!manEdge?.some((x) => x !== 0)));

  // QBs: dropbacks split by share, then each one's attempts / sacks / scrambles (made to add up).
  const dbShare = shares("db", isQb);
  const db = players.map((_, i) => volume.dropbacks * dbShare[i]);
  const att = new Array<number>(players.length).fill(0);
  const sacks = new Array<number>(players.length).fill(0);
  const scr = new Array<number>(players.length).fill(0);
  players.forEach((p, i) => {
    if (!isQb(p) || db[i] <= 0) return;
    const a = Math.max(0, p.rates[R("att_db")]), s = Math.max(0, p.rates[R("sack_db")]), c = Math.max(0, p.rates[R("scr_db")]);
    const sum = a + s + c || 1;
    att[i] = db[i] * a / sum;
    sacks[i] = db[i] * s / sum;
    scr[i] = db[i] * c / sum;
  });
  const attTotal = att.reduce((s, v) => s + v, 0);
  const passShare = att.map((a) => (attTotal > 0 ? a / attTotal : 0));

  // Receivers.
  const teamTargets = attTotal * L.tgtPerAtt;
  const tgtShare = mainShares("tgt", catcher);
  const tgtNoDef = readsDef ? withUsage(logitShares(tgtFit!, contexts!.map((c) => ({ ...c, defTgt: 0, manEdge: 0 })), players.map(catcher)), catcher) : null;
  const tgt = tgtShare.map((s) => teamTargets * s);
  const rawRecYd = players.map((p, i) => tgt[i] * Math.max(0, p.rates[R("ypt")]));
  const rawRecYdTotal = rawRecYd.reduce((s, v) => s + v, 0);
  const recTdShare = mixedShares(REC_TD_PARTS.map((k) => (k === "tgt" ? tgtShare : shares(k, catcher))), players.map((p) => (catcher(p) ? p.pos : null)), model.tdMix.rec, model.tdMix.scale?.rec);

  // Rushers: designed runs split by share, a QB's scrambles are his own, the starting QB (the most
  // dropbacks) takes the kneel-downs.
  const carryShare = mainShares("carry", anyone);
  const liveCarries = players.map((_, i) => volume.designed_rushes * carryShare[i] + scr[i]);
  let kneeler = -1;
  players.forEach((p, i) => { if (isQb(p) && dbShare[i] > 0 && (kneeler < 0 || dbShare[i] > dbShare[kneeler])) kneeler = i; });
  const kneels = players.map((_, i) => (i === kneeler ? L.kneels : 0));
  const rushAtt = liveCarries.map((c, i) => c + kneels[i]);
  const rawRushYd = players.map((p, i) => liveCarries[i] * p.rates[R("ypc")] - KNEEL_YARDS * kneels[i]);
  const rawRushYdTotal = rawRushYd.reduce((s, v) => s + v, 0);
  const rushTdShare = mixedShares(RUSH_TD_PARTS.map((k) => (k === "carry" ? carryShare : shares(k, anyone))), players.map((p) => p.pos), model.tdMix.rush, model.tdMix.scale?.rush);

  const tdScale = L.tdPerTeamGame > 0 ? (volume.pass_td + volume.rush_td) / L.tdPerTeamGame : 1;

  return players.map((p, i) => {
    const s: Record<string, number> = {};
    const put = (k: string, v: number) => { if (Number.isFinite(v) && Math.abs(v) >= 0.0005) s[k] = round3(v); };
    if (isQb(p)) {
      const cmp = att[i] * Math.max(0, p.rates[R("cmp")]);
      put("pass_att", att[i]);
      put("pass_cmp", cmp);
      put("pass_inc", att[i] - cmp);
      put("pass_yd", volume.pass_yd * passShare[i]);
      put("pass_td", volume.pass_td * passShare[i]);
      put("pass_int", att[i] * Math.max(0, p.rates[R("int")]));
      put("pass_sack", sacks[i]);
      put("pass_fd", att[i] * Math.max(0, p.rates[R("pass_fd")]));
      put("pass_2pt", L.pass2pt * tdScale * passShare[i]);
    } else {
      const rec = tgt[i] * Math.max(0, Math.min(1, p.rates[R("catch")]));
      put("rec_tgt", tgt[i]);
      put("rec", rec);
      put("rec_yd", rawRecYdTotal > 0 ? volume.pass_yd * rawRecYd[i] / rawRecYdTotal : 0);
      put("rec_td", volume.pass_td * recTdShare[i]);
      put("rec_fd", rec * Math.max(0, p.rates[R("rec_fd")]));
      put("rec_2pt", L.rec2pt * tdScale * tgtShare[i]);
    }
    put("rush_att", rushAtt[i]);
    put("rush_yd", rawRushYdTotal > 0 ? volume.rush_yd * rawRushYd[i] / rawRushYdTotal : 0);
    put("rush_td", volume.rush_td * rushTdShare[i]);
    put("rush_fd", liveCarries[i] * Math.max(0, p.rates[R("rush_fd")]));
    put("rush_2pt", L.rush2pt * tdScale * carryShare[i]);
    const touches = (s.rec ?? 0) + liveCarries[i] + (isQb(p) ? db[i] : 0);
    const lost = touches * Math.max(0, p.rates[R("fum")]);
    put("fum_lost", lost);
    put("fum", lost * L.fumPerLost);
    return {
      id: p.id, pos: p.pos, stats: s, teamTargets,
      shares: { tgt: tgtShare[i], carry: carryShare[i], db: dbShare[i], recTd: recTdShare[i], rushTd: rushTdShare[i] },
      ...(tgtNoDef && tgtNoDef[i] > 0 ? { defTgtChange: tgtShare[i] / tgtNoDef[i] } : {}),
    };
  });
}

// ── Projecting team-games ────────────────────────────────────

/** One offense in one game, and who suits up for it. */
export interface TeamGameToProject {
  gameId: string;
  season: number;
  week: number;
  team: string;
  /** usage: × his shares (availability.ts usageFactor), absent = 1. roleOf (stage 11, the user's role call): he takes over
   *  that teammate's role (ROLE_RATES read from the teammate's games at this tier; the teammate's snaps don't refill). */
  players: { id: string; pos: ModelPosition; tier: DepthTier; usage?: number; roleOf?: string }[];
}

/** The rates a role call moves (stage 11): his shares of the team's work, his snaps, routes and alignment. The per-touch
 *  rates (catch rate, yards a target / carry, targets per route, first downs, fumbles) stay his own. */
export const ROLE_RATES: readonly string[] = ["tgt", "tgt_rz", "tgt_ez", "rec_td", "carry", "car_rz", "car_i5", "rush_td", "snap", "route", "run_snap", "slot", "inline"];

/** His estimated rates with a teammate's role (ROLE_RATES from the teammate's estimate, the rest his own). */
export function withRole(own: readonly number[], role: readonly number[]): number[] {
  const out = [...own];
  for (const key of ROLE_RATES) {
    const i = RATE_INDEX.get(key);
    if (i != null) out[i] = role[i];
  }
  return out;
}

export interface PlayerProjection extends PlayerLine {
  gameId: string;
  season: number;
  week: number;
  team: string;
  tier: DepthTier;
  /** estimateRates' output, kept for the reasons. */
  rates: number[];
  /** PFF hadn't read enough of his offense's recent games (PFF_COVERAGE_MIN): targets split the core way. */
  pffBehind?: boolean;
  /** What the opposing defense did to his line (a DefenseHook ran): his def_tgt and man_edge, the multipliers on his
   *  rates, his target share with ÷ without the defense. */
  defense?: { defTgt: number; manEdge: number; mult: Record<string, number>; tgtChange?: number };
}

/** What the opposing defense does to one offense's players (defenseLayer.ts defenseHook), in suited order. */
export interface DefenseAdjustment {
  /** Each player's rates after the defense's tilts. */
  rates: number[][];
  /** Each player's def_tgt and man_edge (0 for QBs). */
  defTgt: number[];
  manEdge: number[];
  /** Each player's target-estimate multiplier for the core split (a CB shadow's; 1 = none). */
  coreTgt?: number[];
  /** Each player's rate key → multiplier applied. */
  mult: Record<string, number>[];
}

/** The opposing defense for one team-game (null = nothing known: the line without it). */
export type DefenseHook = (g: TeamGameToProject, suited: readonly SuitedUp[]) => DefenseAdjustment | null;

/** Each team's games (oldest first) and who played in each: what "missing from his team's last games" reads. */
export type TeamHistoryIndex = Map<string, { order: number; players: PlayerGameObs[] }[]>;

export function teamHistoryIndex(obs: ReadonlyMap<string, readonly PlayerGameObs[]>): TeamHistoryIndex {
  const byTeam = new Map<string, Map<number, PlayerGameObs[]>>();
  for (const list of obs.values()) {
    for (const o of list) {
      let t = byTeam.get(o.team);
      if (!t) byTeam.set(o.team, (t = new Map()));
      const g = t.get(o.order);
      if (g) g.push(o);
      else t.set(o.order, [o]);
    }
  }
  const out: TeamHistoryIndex = new Map();
  for (const [team, games] of byTeam) out.set(team, [...games].sort((a, b) => a[0] - b[0]).map(([order, players]) => ({ order, players })));
  return out;
}

/** The games a player missed counted from: the offense's last two games before this one (this season or last). */
export const MISSING_LOOKBACK = 2;

/**
 * Players who played for the offense in its last MISSING_LOOKBACK games before this one and don't suit up
 * now (and haven't played for another team since): each one's last game for it.
 */
export function missingFromLastGames(
  index: TeamHistoryIndex, obs: ReadonlyMap<string, readonly PlayerGameObs[]>,
  game: Pick<TeamGameToProject, "season" | "week" | "team"> & { players: readonly { id: string }[] }
): PlayerGameObs[] {
  const order = gameOrder(game.season, game.week);
  const games = index.get(game.team) ?? [];
  let end = games.length;
  while (end > 0 && games[end - 1].order >= order) end--;
  const recent = games.slice(Math.max(0, end - MISSING_LOOKBACK), end).filter((g) => Math.floor(g.order / 100) >= game.season - 1);
  const suited = new Set(game.players.map((p) => p.id));
  const out = new Map<string, PlayerGameObs>();
  for (const g of [...recent].reverse()) {
    for (const o of g.players) {
      if (suited.has(o.gsis) || out.has(o.gsis)) continue;
      const list = obs.get(o.gsis) ?? [];
      let last: PlayerGameObs | null = null;
      for (const x of list) if (x.order < order) last = x;
      if (last && last.team === game.team) out.set(o.gsis, last);
    }
  }
  return [...out.values()];
}

/** Each position's usual snaps (snap share estimates; key "route": route shares) of the missing players: what the rest refill. */
export function vacatedSnaps(
  model: Pick<PlayerLayerModel, "params" | "priors">, obs: ReadonlyMap<string, readonly PlayerGameObs[]>, missing: readonly PlayerGameObs[],
  season: number, order: number, team: string, key: "snap" | "route" = "snap"
): Partial<Record<ModelPosition, number>> {
  const out: Partial<Record<ModelPosition, number>> = {};
  const ri = R(key);
  const rate = RATES[ri];
  const p = model.params[key];
  if (!p) return out;
  for (const m of missing) {
    if (!rate.positions.includes(m.pos)) continue;
    const window = windowBefore(obs.get(m.gsis) ?? [], { season, order, team, tier: m.tier });
    out[m.pos] = (out[m.pos] ?? 0) + shrink(windowSums(window, ri, p), priorFor(model.priors, rate, m.pos, m.tier), p.k);
  }
  return out;
}

/** Below this share of the suited receivers' recent games read by PFF (pffCoverage), targets split the core way. */
export const PFF_COVERAGE_MIN = 0.75;

/**
 * How much of a player's window PFF has read, by the route share's game weights (his last games count most):
 * 1 = every game, null = no games. The share regression leans on route share and targets per route, so a window
 * PFF hasn't read (the nfl-data cron behind, a key problem) would read stale routes or a group's average.
 */
export function pffCoverage(window: readonly WindowGame[], p: RateParams | undefined): number | null {
  if (!p) return null;
  const r = R("route");
  let all = 0, read = 0;
  for (const w of window) {
    const wt = gameWeight(w, p);
    all += wt;
    if (w.obs.den[r] > 0) read += wt;
  }
  return all > 0 ? read / all : null;
}

/** A team-game's coverage: the receivers' pffCoverage weighted by their target share estimates (1 when nobody has games). */
export function teamPffCoverage(players: readonly { pos: ModelPosition; rates: ArrayLike<number>; coverage: number | null }[]): number {
  let w = 0, sum = 0;
  for (const p of players) {
    if (p.pos === "QB" || p.coverage == null) continue;
    const t = Math.max(0, p.rates[R("tgt")]);
    w += t;
    sum += t * p.coverage;
  }
  return w > 0 ? sum / w : 1;
}

/** Every listed player's stat line in each team-game, from his history (obs) and the team's volume. */
export function projectPlayers(
  model: PlayerLayerModel,
  obs: ReadonlyMap<string, readonly PlayerGameObs[]>,
  games: readonly TeamGameToProject[],
  volumeFor: (gameId: string, team: string) => TeamVolume | null,
  index: TeamHistoryIndex = teamHistoryIndex(obs),
  defense?: DefenseHook
): PlayerProjection[] {
  const out: PlayerProjection[] = [];
  for (const g of games) {
    const volume = volumeFor(g.gameId, g.team);
    if (!volume) continue;
    const order = gameOrder(g.season, g.week);
    const target = (tier: DepthTier): EstimateTarget => ({ season: g.season, order, team: g.team, tier });
    const estimated = g.players.map((p) => {
      const own = estimateRates(model, obs.get(p.id), p.pos, target(p.tier));
      return { ...p, rates: p.roleOf ? withRole(own, estimateRates(model, obs.get(p.roleOf), p.pos, target(p.tier))) : own };
    });
    const adj = defense?.(g, estimated) ?? null;
    const suited = adj ? estimated.map((p, i) => ({ ...p, rates: adj.rates[i] })) : estimated;
    // A role call: the teammate's snaps go to the player who took his role, not to the rest of the room.
    const taken = new Set(g.players.map((p) => p.roleOf).filter((x): x is string => !!x));
    const missing = missingFromLastGames(index, obs, g).filter((m) => !taken.has(m.gsis));
    const vacated: Vacated = {
      snap: vacatedSnaps(model, obs, missing, g.season, order, g.team, "snap"),
      route: model.shareFit ? vacatedSnaps(model, obs, missing, g.season, order, g.team, "route") : undefined,
    };
    // PFF behind on this offense's recent games: the target split the core way.
    let used = model;
    let pffBehind = false;
    if (model.shareFit?.tgt) {
      const coverage = teamPffCoverage(suited.map((p) => ({ ...p, coverage: pffCoverage(windowBefore(obs.get(p.id) ?? [], target(p.tier)), model.params.route) })));
      if (coverage < PFF_COVERAGE_MIN) {
        pffBehind = true;
        const { tgt: _core, ...rest } = model.shareFit;
        used = { ...model, shareFit: rest };
      }
    }
    // The core target split has no defense features: the regression's coefficients on them scale the estimate the same
    // way (× e^(coef × feature)), and a shadow's own multiplier on top.
    let players = suited;
    if (adj && !used.shareFit?.tgt) {
      const fit = model.shareFit?.tgt;
      players = suited.map((p, i) => {
        const m = Math.exp(featureCoef(fit, p.pos, "def_tgt") * adj.defTgt[i] + featureCoef(fit, p.pos, "man_edge") * adj.manEdge[i]) * (adj.coreTgt?.[i] ?? 1);
        if (m === 1) return p;
        const rates = [...p.rates];
        rates[R("tgt")] *= m;
        return { ...p, rates };
      });
    }
    const lines = assembleStatLines(volume, players, used, vacated, adj ? { defTgt: adj.defTgt, manEdge: adj.manEdge } : undefined);
    lines.forEach((line, i) => out.push({
      ...line, gameId: g.gameId, season: g.season, week: g.week, team: g.team, tier: suited[i].tier, rates: estimated[i].rates, ...(pffBehind ? { pffBehind } : {}),
      ...(adj ? { defense: { defTgt: adj.defTgt[i], manEdge: adj.manEdge[i], mult: adj.mult[i], ...(line.defTgtChange != null ? { tgtChange: line.defTgtChange } : {}) } } : {}),
    }));
  }
  return out;
}

/** The team-games of the given rows: everyone who played for each offense (the backtest's "who suits up"). */
export function playedTeamGames(obs: ReadonlyMap<string, readonly PlayerGameObs[]>, keep: (o: PlayerGameObs) => boolean): TeamGameToProject[] {
  const out = new Map<string, TeamGameToProject>();
  for (const list of obs.values()) {
    for (const o of list) {
      if (!keep(o)) continue;
      const key = teamGameKey(o.gameId, o.team);
      let g = out.get(key);
      if (!g) out.set(key, (g = { gameId: o.gameId, season: o.season, week: o.week, team: o.team, players: [] }));
      g.players.push({ id: o.gsis, pos: o.pos, tier: o.tier });
    }
  }
  return [...out.values()].sort((a, b) => gameOrder(a.season, a.week) - gameOrder(b.season, b.week) || a.gameId.localeCompare(b.gameId) || a.team.localeCompare(b.team));
}

// ── Reasons ──────────────────────────────────────────────────

/** One rate's pieces before a game: his own weighted average (null = no games with any), the weighted games
 *  behind it, his group's average, and the estimate the model uses. */
export interface RateDetail {
  own: number | null;
  games: number;
  prior: number;
  value: number;
}

export function rateDetail(
  model: Pick<PlayerLayerModel, "params" | "priors">, history: readonly PlayerGameObs[] | undefined, pos: ModelPosition, target: EstimateTarget, key: string
): RateDetail {
  const ri = R(key);
  const rate = RATES[ri];
  const p = model.params[key];
  const sums = windowSums(history ? windowBefore(history, target) : [], ri, p);
  const prior = priorFor(model.priors, rate, pos, target.tier);
  return { own: sums.den > 0 ? sums.num / sums.den : null, games: sums.games, prior: prior.mean, value: shrink(sums, prior, p.k) };
}

export interface MissingTeammate {
  id: string;
  pos: ModelPosition;
  /** His estimated shares before this game (what leaves with him). */
  tgt: number;
  carry: number;
  /** His usual snap share (what the players at his position refill). */
  snap: number;
}

/** The missing players (missingFromLastGames) with the shares they'd have had. */
export function missingTeammates(
  model: Pick<PlayerLayerModel, "params" | "priors">, obs: ReadonlyMap<string, readonly PlayerGameObs[]>, game: TeamGameToProject,
  index: TeamHistoryIndex = teamHistoryIndex(obs)
): MissingTeammate[] {
  const order = gameOrder(game.season, game.week);
  return missingFromLastGames(index, obs, game)
    .map((last) => {
      const r = estimateRates(model, obs.get(last.gsis), last.pos, { season: game.season, order, team: game.team, tier: last.tier });
      return { id: last.gsis, pos: last.pos, tgt: r[R("tgt")], carry: r[R("carry")], snap: r[R("snap")] };
    })
    .sort((a, b) => b.tgt + b.carry - (a.tgt + a.carry));
}

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const one = (x: number) => x.toFixed(1);
const TIER_WORD: Record<DepthTier, string> = { 0: "off the depth chart", 1: "starter", 2: "second string", 3: "depth" };
const groupLabel = (pos: ModelPosition, tier: DepthTier) =>
  pos === "QB" ? (tier === 1 ? "starting QBs" : "backup QBs") : tier === 0 ? `${pos}s off the chart` : `${pos} ${TIER_WORD[tier]}s`;

const two = (x: number) => x.toFixed(2);
/** A short game this recent (his games back) still gets a line in the reasons. */
const SHORT_REASON_GAMES = 5;
const ownText =(d: RateDetail, asPct: boolean | ((x: number) => string)) =>
  d.own == null ? "no games of his own yet" : `his recent ${typeof asPct === "function" ? asPct(d.own) : asPct ? pct(d.own) : one(d.own)} over ${one(d.games)} weighted games`;

/**
 * Plain-language reasons for one player's line: the team's volume, his shares and rates next to his own
 * recent numbers and his group's average, his TD shares, and who's missing from his team's last games.
 */
export function explainProjection(input: {
  model: Pick<PlayerLayerModel, "params" | "priors">;
  projection: PlayerProjection;
  history: readonly PlayerGameObs[] | undefined;
  volume: TeamVolume;
  volumeLabel: string;
  missing: readonly MissingTeammate[];
  nameOf: (id: string) => string | null;
}): string[] {
  const { model, projection: p, history, volume: v } = input;
  const target: EstimateTarget = { season: p.season, order: gameOrder(p.season, p.week), team: p.team, tier: p.tier };
  const detail = (key: string) => rateDetail(model, history, p.pos, target, key);
  const s = p.stats;
  const out: string[] = [];
  out.push(`${p.team} offense (${input.volumeLabel}): ${one(v.dropbacks)} dropbacks, ${one(v.designed_rushes)} designed runs, ` +
    `${v.pass_yd.toFixed(0)} passing yds / ${one(v.pass_td)} TDs, ${v.rush_yd.toFixed(0)} rushing yds / ${one(v.rush_td)} TDs`);
  out.push(p.pos === "QB" ? (p.tier === 1 ? "Starting QB" : `QB, ${TIER_WORD[p.tier]}`) : `${p.pos} ${TIER_WORD[p.tier]} on the depth chart`);
  if (p.pos === "QB") {
    const d = detail("db");
    out.push(`Dropbacks ${one(v.dropbacks * p.shares.db)} = ${pct(p.shares.db)} of the team's (${ownText(d, true)}; ${groupLabel("QB", p.tier)} ${pct(d.prior)})`);
    const ypa = (s.pass_att ?? 0) > 0 ? (s.pass_yd ?? 0) / s.pass_att! : 0;
    out.push(`Passing: ${one(s.pass_att ?? 0)} attempts, ${(s.pass_yd ?? 0).toFixed(0)} yds (${one(ypa)} a throw, the team's line), ${(s.pass_td ?? 0).toFixed(2)} TDs, ${(s.pass_int ?? 0).toFixed(2)} INTs`);
  } else {
    const d = detail("tgt");
    out.push(`Targets ${one(s.rec_tgt ?? 0)} = ${pct(p.shares.tgt)} of ${one(p.teamTargets)} team targets (${ownText(d, true)}; ${groupLabel(p.pos, p.tier)} ${pct(d.prior)})`);
    if (p.pffBehind) out.push(`PFF hasn't read enough of ${p.team}'s recent games yet: targets split by the share estimates alone, without routes run`);
    const r = model.params.route && model.params.tprr ? detail("route") : null;
    if (r && r.own != null) {
      const t = detail("tprr");
      const slot = model.params.slot && p.pos !== "RB" ? detail("slot") : null;
      out.push(`Routes on ${pct(r.value)} of pass plays (${ownText(r, true)}; ${groupLabel(p.pos, p.tier)} ${pct(r.prior)}), ` +
        `${two(t.value)} targets per route (${ownText(t, two)}; ${p.pos}s ${two(t.prior)})${slot && slot.own != null ? `, in the slot on ${pct(slot.value)} of his pass snaps` : ""}`);
    }
    const y = detail("ypt");
    out.push(`Yards per target ${one(y.value)} (${ownText(y, false)}; ${p.pos}s ${one(y.prior)}) → ${(s.rec_yd ?? 0).toFixed(0)} receiving yds`);
    out.push(`Receiving TDs ${(s.rec_td ?? 0).toFixed(2)} = ${pct(p.shares.recTd)} of the team's ${one(v.pass_td)} (targets, red-zone and end-zone looks, past TDs)`);
  }
  if (p.shares.carry >= 0.02 || p.pos === "RB") {
    const d = detail("carry");
    out.push(`Designed runs ${one(v.designed_rushes * p.shares.carry)} = ${pct(p.shares.carry)} of the team's (${ownText(d, true)}; ${groupLabel(p.pos, p.tier)} ${pct(d.prior)})`);
    const y = detail("ypc");
    out.push(`Yards per carry ${one(y.value)} (${ownText(y, false)}; ${p.pos}s ${one(y.prior)}) → ${(s.rush_yd ?? 0).toFixed(0)} rushing yds, ${(s.rush_td ?? 0).toFixed(2)} TDs (${pct(p.shares.rushTd)} of the team's)`);
  }
  // A game he left hurt, or a short first game back, among his last few (when the model's weights read them differently).
  const params = Object.values(model.params);
  const reads = { hurt: params.some((x) => (x.hurt ?? 1) < 1), back: params.some((x) => (x.ramp ?? 1) < 1) };
  for (const w of (history ? windowBefore(history, target) : []).slice(0, SHORT_REASON_GAMES)) {
    if (!w.short || !reads[w.short] || w.obs.cut == null) continue;
    out.push(w.short === "hurt"
      ? `He left his week ${w.obs.week} game hurt (${pct(w.obs.cut)} of his usual snaps): his shares read it as that much of a game, not a full game of small numbers`
      : `His first game back, week ${w.obs.week}, was a short one (${pct(w.obs.cut)} of his usual snaps): his shares read it as that much of a game`);
  }
  const gone = input.missing.filter((m) => m.tgt >= 0.05 || m.carry >= 0.1).slice(0, 4);
  if (gone.length) {
    out.push(`Not suiting up from ${p.team}'s last games: ${gone.map((m) => `${input.nameOf(m.id) ?? m.id} (${m.pos}, ${m.tgt >= 0.05 ? `${pct(m.tgt)} of targets` : `${pct(m.carry)} of runs`}, ${pct(m.snap)} of snaps)`).join(", ")}; their snaps go to the players at their position who suit up, their targets and runs with them`);
  }
  return out;
}
