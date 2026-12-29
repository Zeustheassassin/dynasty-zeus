// The user's own charting that no AE uses yet, as AE Score components
// (tape-grading expansion, Stage 4). Pure.
//
// The user's rule (2026-10-05): the AE Score should be the clearest picture of
// a prospect, using every piece of information, as long as nothing counts
// twice. So each skill comes from ONE source, the user's charting first and
// PFF only where the user doesn't chart (pffComponents.ts). These are skills
// the user charts by hand that no Above-Expected metric reads:
//
//   QB  sacks taken under pressure (pocket management; AAE leaves sacks out)
//       · reads (past his 1st read) · throw difficulty (how hard his throws
//       were; AAE grades the accuracy on them, not how hard they were)
//   RB  blocking (pass and run blocks, each kind against its own average)
//       · run stuffs · hands (drops per target) · getting open on routes
//   WR  hands (drops per catchable target; SAE reads getting open, not the
//       catch)
//
// PFF's versions of the same skills (pressures allowed, drops,
// pressure-to-sack) stay out of the score, so a skill isn't counted twice;
// they still show in the PFF columns. RB broken tackles and explosive runs
// used to be here too; since 2026-10-07 PFF's missed tackles and 10+ yard
// runs score them instead (pffComponents.ts) and the RB board no longer
// charts them (rb_plays.broken_tackle / explosive_play stay on old plays,
// unread). WR contested catches (CC%) went the same way on 2026-11-10: PFF's
// contested catch rate scores them and the WR board's Contested button is
// gone (route_plays.contested and the imported summary_contested counts stay
// on old games, shown only where PFF has nothing). These rates exist on every charted game, old ones included (no
// re-charting), and go through the same pipeline as PFF's results
// (countComponents.ts): season-weighted, pool-relative, opponent-adjusted,
// weighted by reliability, per player.
import type { QBPlay, RBPlay, ScoutingGame } from "../types";
import type { CountStatDef, GameCount, RateBands } from "./countComponents";
import { qbThrowDifficulty, rbEvenedStuffs } from "./aboveExpected";
import { RB_FULL_TRUST } from "./aeComposite";
import { sampleGameToProspect, setAsideGameIds } from "./sampleGames";
import { isCountOnlyRoute } from "./routeVariants";

/** prospect_game_route_counts (migration 064): a WR game's charted receiving counts. */
export interface ProspectGameRouteCountsRow {
  prospect_id: string;
  game_id: string;
  routes: number;
  targets: number;
  catches: number;
  drops: number;
}

interface PlayCountDef<T> extends CountStatDef {
  source: "charted";
  /** The play's part: counts toward the denominator (n) and how many hits. */
  of: (pl: T) => { n: number; hits: number } | null;
}

const one = (hit: boolean) => ({ n: 1, hits: hit ? 1 : 0 });

// The throws a read is charted on: 1st option, 2nd option or checkdown.
// Extended plays are off script, not a read (the user, 2026-11-10: the
// "make it happen" QB and the 2nd / 3rd read QB are different players), and
// scrambles, sacks and throwaways have no read.
const READ_TIMINGS: ReadonlySet<string> = new Set(["first_option", "second_option", "checkdown"]);
/** Past his first read on a throw from a read (true / false), or null when no read is charted. */
export const pastFirstRead = (pl: Pick<QBPlay, "play_type" | "timing">): boolean | null =>
  pl.play_type !== "run" && pl.timing != null && READ_TIMINGS.has(pl.timing) ? pl.timing !== "first_option" : null;

export const QB_CHARTED: readonly PlayCountDef<QBPlay>[] = [
  { key: "ch_qb_p2s", label: "Sk% pressured", source: "charted", pos: "QB", dir: -1, scale: 100, unit: "pressured dropbacks", floor: 20, suffix: "%",
    description: "Sacks taken per pressured dropback, from your charting (pressure + sack): pocket management, which AAE leaves out.",
    of: (pl) => (pl.play_type !== "run" && pl.pressure != null && pl.pressure !== "clean" ? one(pl.timing === "sack") : null) },
  // The user's call (2026-11-10): working the progression counts. Measured
  // first on 26 QBs: a real difference between QBs (~58% signal at ~63
  // throws), and it agrees with PFF's time to throw (r 0.46) and share of
  // dropbacks held 2.5s+ (r 0.61). It can't tell a covered first read from a
  // QB working through his reads; the user accepted that. RPO throws count as
  // first-read throws, so an RPO-heavy QB reads lower.
  { key: "ch_qb_reads", label: "Past 1st read%", source: "charted", pos: "QB", dir: 1, scale: 100, unit: "throws", floor: 25, suffix: "%",
    description: "Throws past his first read (2nd option or checkdown) per throw from a read, from your charting: working the progression. Extended plays, scrambles, sacks and throwaways have no read, so they don't count.",
    of: (pl) => { const r = pastFirstRead(pl); return r == null ? null : one(r); } },
];

/**
 * How hard his graded throws were (aboveExpected.ts qbThrowDifficulty), in
 * points of expected throw value below the league's average throw: credit
 * for being asked to make hard throws, beside AAE's accuracy on them. Each
 * game's count is the sum of its throws' difficulty, so the rate is his
 * average, and the pooled game-to-game scatter sets its noise like any rate.
 */
export const QB_DIFFICULTY: CountStatDef = {
  key: "ch_qb_diff", label: "Throw difficulty", source: "charted", pos: "QB", dir: 1, scale: 100, unit: "graded throws", floor: 25, suffix: " pts",
  description: "How much harder his graded throws were than the league's average throw (AAE's difficulty model: depth, coverage, timing, pressure, platform, route), from your charting. A hard-throw game lands below AAE's expected (~0.46 pts per point here), so this evens it out.",
};

/** A pass block with a result, as tries and wins. The player comps' pass protection (compQuality.ts) reads pass blocks alone. */
export const rbPassBlock = (pl: RBPlay): { n: number; hits: number } | null =>
  (pl.run_type === "pass_block" && pl.success !== null ? one(pl.success === true) : null);

const isRBBlock = (pl: RBPlay) => (pl.run_type === "pass_block" || pl.run_type === "run_block") && pl.success !== null;

/**
 * Blocks won, pass blocks and run blocks as one skill (the user, 2026-12-29:
 * "bucket it with the Run Block to help determine the players viability in the
 * blocking game"; pass blocks alone before). Each kind is judged against its
 * own average: a run block is harder to win (69.7% against 82.8% that day,
 * 287 and 1,322 blocks), so a plain pooled rate would read a back asked to run
 * block more as a worse blocker. `rbEvenedBlocks` gives each block as won (1)
 * or lost (0) minus its kind's rate plus the rate of all blocks, so his mean
 * reads as a win rate on the league's mix of the two. The key is still
 * ch_rb_pb: the field-time rule, the Grading checks and saved marks know it
 * by that name.
 */
export const RB_BLOCKING: CountStatDef = {
  key: "ch_rb_pb", label: "Block%", source: "charted", pos: "RB", dir: 1, scale: 100, unit: "blocks", floor: 15, suffix: "%",
  evened: "pass and run blocks",
  description: "Blocks won, pass blocks and run blocks together, each kind against its own average (a run block is harder to win), from your charting. Counts through field time: a poor blocker loses passing-down snaps, and the routes and catches with them.",
};

/** Each block with a result, evened for its kind (RB_BLOCKING). Keyed by play id. */
export function rbEvenedBlocks(leaguePlays: readonly RBPlay[]): Map<string, number> {
  const out = new Map<string, number>();
  const blocks = leaguePlays.filter(isRBBlock);
  const rate = (list: readonly RBPlay[]) => (list.length ? list.filter((pl) => pl.success === true).length / list.length : 0);
  const all = rate(blocks);
  const byKind = { pass_block: rate(blocks.filter((pl) => pl.run_type === "pass_block")), run_block: rate(blocks.filter((pl) => pl.run_type === "run_block")) };
  for (const pl of blocks) out.set(pl.id, (pl.success === true ? 1 : 0) - byKind[pl.run_type as "pass_block" | "run_block"] + all);
  return out;
}

/**
 * The user's Run Stuff table (2026-12-29): no plus or penalty within 2 points
 * of the average stuff rate, a plus under it and a penalty over it, the
 * penalty twice as steep ("I do want the penalty to be twice as steep as the
 * bonus"). With the average at 13.8%: under 5.8% +0.15, 5.8–7.8 +0.09, 7.8–9.8
 * +0.06, 9.8–11.8 +0.03, 11.8–15.8 nothing, 15.8–16.8 −0.03, then −0.03 more
 * per point to −0.15 at 19.8–20.8, and −0.20 from 20.8%. His numbers as drawn.
 */
export const RB_STUFF_BANDS: RateBands = {
  deadZone: 2,
  under: [[4, 0.03], [6, 0.06], [8, 0.09], [Infinity, 0.15]],
  over: [[3, -0.03], [4, -0.06], [5, -0.09], [6, -0.12], [7, -0.15], [Infinity, -0.2]],
};

/**
 * Run stuffs (the user, 2026-12-29: "Run Stuffs need to count one way or
 * another. A RB who consistantly gets negative plays is a problem. Where
 * someone who never gets stuffed and always falls foward is a benefit").
 * Added on top by his table (RB_STUFF_BANDS), not averaged in, so a back at
 * the average rate gets 0 whatever the rest of his game.
 *
 * The table reads a sample-adjusted rate (his pick over the rate as charted):
 * the back's rate, evened for box and short yardage (aboveExpected.ts
 * rbEvenedStuffs), pulled toward the average by how few runs he has. Measured
 * that day on 55 backs with 20+ runs: they differ by 5.8 points as charted and
 * about 3.0 once chance is taken out, and at 40 runs chance alone moves a back
 * ±5.4 points, so on the rate as charted the table's largest adders fell on
 * the thinnest samples (13 backs at −0.20, their median 38 runs).
 *
 * It reads his rate at face value from RB_FULL_TRUST runs (160), where his run
 * score counts in full. That ceiling is my call, on his "I do want it to make
 * a difference tho so you decide if the numbers i showed are enough overall":
 * on the purely statistical trust (about 31% at 80 runs, 45% at 150) the table
 * as drawn gave −0.06 at most, so the trust is lifted and his numbers are
 * kept. That day a back of 15 runs was read at 20%, one of 40 at 45%, one of
 * 80 at 71%, and the table gave −0.20 to +0.09: 37 of the 63 scored backs got
 * an adder, the backs as a group moved −0.01.
 *
 * It sits beside SRAE, where a stuffed run is already a Fail, and beside Hit
 * behind the line, which lowers what SRAE expects of the 91% of stuffed runs
 * that carry it. Both stay: SRAE says how much of the failed run was his, this
 * says the lost down still cost. It shares nothing with PFF's yards after
 * contact, missed tackles or 10+ yard runs (r within ±0.04 that day).
 */
export const RB_STUFF: CountStatDef = {
  key: "ch_rb_stuff", label: "Stuff%", source: "charted", pos: "RB", dir: -1, scale: 100, unit: "runs", floor: 15, suffix: "%",
  additive: true, bands: RB_STUFF_BANDS, fullTrustAt: RB_FULL_TRUST, evened: "box and short yardage",
  description: "Designed runs stuffed (0 or a loss), from your charting, evened for box and short yardage. Added on top by your table: nothing within 2 points of the average back, a plus under it, a penalty twice as steep over it. The table reads his rate pulled toward the average until he has 160 runs.",
};

export const RB_CHARTED: readonly PlayCountDef<RBPlay>[] = [
  { key: "ch_rb_drop", label: "Drop%", source: "charted", pos: "RB", dir: -1, scale: 100, unit: "targets", floor: 8, suffix: "%",
    description: "Drops per target, from your charting (an uncatchable ball isn't a drop).",
    of: (pl) => (pl.run_type === "route" && !isCountOnlyRoute(pl) && pl.targeted ? one(pl.success === false) : null) },
  { key: "ch_rb_open", label: "Open%", source: "charted", pos: "RB", dir: 1, scale: 100, unit: "routes", floor: 15, suffix: "%",
    description: "Routes where he got open, from your charting.",
    of: (pl) => (pl.run_type === "route" && !isCountOnlyRoute(pl) && pl.was_open !== null ? one(pl.was_open === true) : null) },
];

interface RouteCountDef extends CountStatDef {
  source: "charted";
  of: (r: ProspectGameRouteCountsRow) => { num: number; den: number } | null;
}
export const WR_CHARTED: readonly RouteCountDef[] = [
  { key: "ch_wr_drop", label: "Drop%", source: "charted", pos: "WR", dir: -1, scale: 100, unit: "catchable targets", floor: 15, suffix: "%",
    description: "Drops per catchable target (catches + drops), from your charting.",
    of: (r) => (r.catches + r.drops > 0 ? { num: r.drops, den: r.catches + r.drops } : null) },
];

export const CHARTED_COMPONENTS: readonly CountStatDef[] = [...QB_CHARTED, QB_DIFFICULTY, RB_BLOCKING, RB_STUFF, ...RB_CHARTED, ...WR_CHARTED];

function fromPlays<T extends { game_id: string }>(
  plays: readonly T[], of: (pl: T) => { n: number; hits: number } | null, gameToProspect: ReadonlyMap<string, string>,
): GameCount[] {
  const acc = new Map<string, GameCount>();
  for (const pl of plays) {
    const pid = gameToProspect.get(pl.game_id);
    if (!pid) continue;
    const r = of(pl);
    if (!r) continue;
    const c = acc.get(pl.game_id) ?? { prospectId: pid, gameId: pl.game_id, num: 0, den: 0 };
    c.num += r.hits; c.den += r.n;
    acc.set(pl.game_id, c);
  }
  return [...acc.values()];
}

export interface ChartedInputs {
  /** His games; a set-aside one (sampleGames.ts) leaves his counts. */
  games: readonly Pick<ScoutingGame, "id" | "prospect_id" | "count_in_sample">[];
  qbPlays: readonly QBPlay[];
  rbPlays: readonly RBPlay[];
  /** prospect_game_route_counts (migration 064); empty before it's applied. */
  wrRouteCounts: readonly ProspectGameRouteCountsRow[];
  /** Each graded throw's difficulty (qbThrowDifficulty); fit from qbPlays when absent. */
  qbDifficulty?: ReadonlyMap<string, number>;
}

/** Per-game counts of an evened stat: `num` the evened values' sum, `raw` the count as charted. */
function evenedCounts(
  plays: readonly RBPlay[], evened: ReadonlyMap<string, number>, hit: (pl: RBPlay) => boolean, gameToProspect: ReadonlyMap<string, string>,
): GameCount[] {
  const acc = new Map<string, GameCount & { raw: number }>();
  for (const pl of plays) {
    const pid = gameToProspect.get(pl.game_id);
    const v = evened.get(pl.id);
    if (!pid || v == null) continue;
    const c = acc.get(pl.game_id) ?? { prospectId: pid, gameId: pl.game_id, num: 0, den: 0, raw: 0 };
    c.num += v; c.den += 1; c.raw += hit(pl) ? 1 : 0;
    acc.set(pl.game_id, c);
  }
  return [...acc.values()];
}

/** A charted component's per-game counts, over each player's sample games. */
export function chartedGameCounts(key: string, inp: ChartedInputs): GameCount[] {
  const g2p = sampleGameToProspect(inp.games);
  if (key === QB_DIFFICULTY.key) {
    const diff = inp.qbDifficulty ?? qbThrowDifficulty(inp.qbPlays);
    return fromPlays(inp.qbPlays, (pl) => {
      const d = diff.get(pl.id);
      return d == null ? null : { n: 1, hits: d };
    }, g2p);
  }
  if (key === RB_BLOCKING.key) return evenedCounts(inp.rbPlays, rbEvenedBlocks(inp.rbPlays), (pl) => pl.success === true, g2p);
  if (key === RB_STUFF.key) return evenedCounts(inp.rbPlays, rbEvenedStuffs(inp.rbPlays), (pl) => pl.run_stuff === true, g2p);
  const qb = QB_CHARTED.find((d) => d.key === key);
  if (qb) return fromPlays(inp.qbPlays, qb.of, g2p);
  const rb = RB_CHARTED.find((d) => d.key === key);
  if (rb) return fromPlays(inp.rbPlays, rb.of, g2p);
  const wr = WR_CHARTED.find((d) => d.key === key);
  if (!wr) return [];
  const out: GameCount[] = [];
  const aside = setAsideGameIds(inp.games);
  for (const r of inp.wrRouteCounts) {
    if (aside.has(r.game_id)) continue;
    const c = wr.of(r);
    if (c) out.push({ prospectId: r.prospect_id, gameId: r.game_id, ...c });
  }
  return out;
}

// Weights at full trust, next to the user's own AE(s) (= 1 per position); the
// user's call (2026-10-05, the "heavier" set; see pffComponents.ts).
// QB reads and throw difficulty, 0.2 each: the user's picks (2026-11-10).
// RB blocking (Block%) is 0 here because it counts through field time
// instead (the user, 2026-11-18; aeComposite.ts RB_FIELD_TIME_PAIR,
// fieldTime.ts): a poor blocker loses passing downs, and with them the
// routes and catches. It was a 0.15 weighted share before.
// RB run stuffs count by the user's table (RB_STUFF_BANDS): 1 = the table as
// drawn, and the weight multiplies it.
export const CHARTED_COMPONENT_WEIGHTS: Readonly<Record<string, number>> = {
  ch_qb_p2s: 0.2, ch_qb_reads: 0.2, ch_qb_diff: 0.2,
  ch_rb_pb: 0, ch_rb_stuff: 1, ch_rb_drop: 0.1, ch_rb_open: 0.1,
  ch_wr_drop: 0.2,
};
