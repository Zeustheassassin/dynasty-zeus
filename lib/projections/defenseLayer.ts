// ============================================================
// The defense layer (stage 7 of the 2026-11-29 prediction-model plan): how
// the opposing defense tilts an offense's volume among its players, by
// alignment. The team layer (teamLayer.ts) already rates each defense on the
// offense's totals (dropbacks, yards, TDs vs both defenses); this layer is
// where the volume goes once it's there.
// ============================================================
// Groups: outside receivers (a WR's wide snaps), the slot (a WR's slot and
// inline snaps), TEs, RBs as receivers, RBs as runners, the QB. A WR's split
// between wide and slot is PFF's alignment that game (slot / wide / inline
// pass snaps), so a defense's "outside" numbers come from whoever lined up
// outside against it.
//
// The measure, one stat at a time (DEFENSE_STATS), per offense team-game:
//   real       what the offense's players did that game, summed (targets to
//              the slot, outside yards, the QB's scrambles…)
//   expected   what the player layer expected of the same players before the
//              game, given the game's real volume: the team's real targets ×
//              each one's share estimate (renormalized over who suited up),
//              his real targets × his yards-per-target estimate, the real
//              dropbacks × the QB's scramble estimate…
// A defense's tilt before a game = Σ weight × real ÷ Σ weight × expected over
// its earlier games (this season and last: a game's weight halves every
// `halfLife` of its games, last season's × `carry`), pulled toward 1 by `k`
// games of the league average, and divided by the league's real ÷ expected
// (the player layer's own bias isn't the defense's). 1.10 on "targets to the
// slot" = offenses' slot receivers got 10% more targets against it than they
// get elsewhere.
//
// Use: each player's rates × tilt^β for his groups (yards per target and
// catch rate by his wide / slot mix; designed-run share and yards per carry
// for QBs and RBs; the QB's scrambles, sacks, completions, INTs). Targets go
// through the share regression instead: "def_tgt" = Σ his mix × β × log
// tilt is one of its features, its coefficient fitted with the rest
// (scripts/model/fit-player-layer.ts). Yards are still anchored to the team
// layer's totals, so a tilt only moves yards between players; the team's
// level stays the team layer's.
//
// Man vs zone: the defense's man share of its coverage snaps (PFF's
// coverage_scheme, summed over its defenders) is one more tilt ("man": its
// man snaps vs the league's man share of its snaps), and "man_edge" =
// β × log man tilt × log (his targets per route vs man ÷ vs zone) is a
// second feature of the target regression: a receiver who beats man gains
// against a man-heavy defense.
//
// The weights (halfLife, carry, k) and each β are fitted on held-out seasons;
// a stat whose β comes out 0 has no effect. CB shadows (the user's weekly
// call: no CB-vs-WR data at PFF's tier) replace a WR's outside tilt with the
// named corner's own (shadow.ts).
// Pure: player-game observations and rate estimates in, tilts out.
// ============================================================

import type { GameRow } from "../nflverse/ingest";
import { pffTeamKey, type PffCoverageScheme } from "./pffRoles";
import {
  RATE_INDEX, estimateRates, gameOrder, teamGameKey,
  type DefenseAdjustment, type DefenseHook, type ModelPosition, type PlayerGameObs, type PlayerLayerModel, type SuitedUp, type TeamGameToProject,
} from "./playerLayer";

// ── Groups ───────────────────────────────────────────────────

export const REC_GROUPS = ["wide", "slot", "te", "rb"] as const;
export type RecGroup = (typeof REC_GROUPS)[number];
export type GroupMix = Partial<Record<RecGroup, number>>;

export const GROUP_LABEL: Readonly<Record<RecGroup, string>> = { wide: "outside receivers", slot: "slot receivers", te: "TEs", rb: "RBs" };

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

/** A catcher's split over the receiving groups: a WR's wide vs slot (inline with the slot) by his slot rate, a TE, an RB. QBs: none. */
export function groupMix(pos: ModelPosition, slotRate: number): GroupMix {
  if (pos === "WR") {
    const s = clamp01(slotRate);
    return { wide: 1 - s, slot: s };
  }
  if (pos === "TE") return { te: 1 };
  if (pos === "RB") return { rb: 1 };
  return {};
}

const R = (key: string) => RATE_INDEX.get(key)!;

// ── The stats ────────────────────────────────────────────────

/** One player-game's inputs to the stats. */
export interface PartInput {
  o: PlayerGameObs;
  /** His rate estimates before the game (estimateRates). */
  est: ArrayLike<number>;
  /** His receiving-group mix that game (the game's PFF alignment, else his estimate). */
  mix: GroupMix;
  /** His expected share of the team's targets / designed runs (estimates renormalized over who suited up). */
  tgtShare: number;
  carryShare: number;
  /** A QB's dropback split (attempts / sacks / scrambles estimates over their sum). */
  db: { att: number; sack: number; scr: number };
}

export interface DefenseStatDef {
  key: string;
  label: string;
  /** The player-layer rate it moves: "tgt" through the share regression's def_tgt; the rest × tilt^β. */
  rate: string;
  /** Receiving stats: the group (a player's part × his mix for it). */
  group?: RecGroup;
  /** Rushing / QB stats: the positions it applies to. */
  positions?: readonly ModelPosition[];
  /** His real and expected count that game. */
  part: (p: PartInput) => { real: number; expected: number };
  /** A stat of the defense itself (not summed over the offense's players): its count that game from PFF's coverage. */
  team?: (c: PffCoverageScheme) => { real: number; expected: number };
}

const num = (p: PartInput, key: string) => p.o.num[R(key)];
const den = (p: PartInput, key: string) => p.o.den[R(key)];

function receiving(group: RecGroup): DefenseStatDef[] {
  const m = (p: PartInput) => p.mix[group] ?? 0;
  const g = GROUP_LABEL[group];
  return [
    { key: `tgt_${group}`, label: `Targets to ${g}`, rate: "tgt", group, part: (p) => ({ real: num(p, "tgt") * m(p), expected: den(p, "tgt") * p.tgtShare * m(p) }) },
    { key: `ypt_${group}`, label: `Yards per target to ${g}`, rate: "ypt", group, part: (p) => ({ real: num(p, "ypt") * m(p), expected: den(p, "ypt") * Math.max(0, p.est[R("ypt")]) * m(p) }) },
    { key: `catch_${group}`, label: `Catch rate of ${g}`, rate: "catch", group, part: (p) => ({ real: num(p, "catch") * m(p), expected: den(p, "catch") * clamp01(p.est[R("catch")]) * m(p) }) },
  ];
}

const only = (positions: readonly ModelPosition[], f: (p: PartInput) => { real: number; expected: number }) =>
  (p: PartInput) => (positions.includes(p.o.pos) ? f(p) : { real: 0, expected: 0 });
const QB: readonly ModelPosition[] = ["QB"];
const RB: readonly ModelPosition[] = ["RB"];

export const DEFENSE_STATS: readonly DefenseStatDef[] = [
  ...REC_GROUPS.flatMap(receiving),
  { key: "carry_qb", label: "QB share of designed runs", rate: "carry", positions: QB, part: only(QB, (p) => ({ real: num(p, "carry"), expected: den(p, "carry") * p.carryShare })) },
  { key: "carry_rb", label: "RB share of designed runs", rate: "carry", positions: RB, part: only(RB, (p) => ({ real: num(p, "carry"), expected: den(p, "carry") * p.carryShare })) },
  { key: "ypc_qb", label: "QB yards per carry", rate: "ypc", positions: QB, part: only(QB, (p) => ({ real: num(p, "ypc"), expected: den(p, "ypc") * p.est[R("ypc")] })) },
  { key: "ypc_rb", label: "RB yards per carry", rate: "ypc", positions: RB, part: only(RB, (p) => ({ real: num(p, "ypc"), expected: den(p, "ypc") * p.est[R("ypc")] })) },
  { key: "scr", label: "QB scrambles per dropback", rate: "scr_db", positions: QB, part: only(QB, (p) => ({ real: num(p, "scr_db"), expected: den(p, "scr_db") * p.db.scr })) },
  { key: "sack", label: "Sacks per dropback", rate: "sack_db", positions: QB, part: only(QB, (p) => ({ real: num(p, "sack_db"), expected: den(p, "sack_db") * p.db.sack })) },
  { key: "cmp", label: "Completion rate", rate: "cmp", positions: QB, part: only(QB, (p) => ({ real: num(p, "cmp"), expected: den(p, "cmp") * clamp01(p.est[R("cmp")]) })) },
  { key: "int", label: "INTs per attempt", rate: "int", positions: QB, part: only(QB, (p) => ({ real: num(p, "int"), expected: den(p, "int") * Math.max(0, p.est[R("int")]) })) },
  // The defense's man coverage snaps vs all its man + zone snaps (cal = the league's man share): its man tilt.
  { key: "man", label: "Man coverage", rate: "tgt", part: () => ({ real: 0, expected: 0 }), team: (c) => ({ real: c.man, expected: c.man + c.zone }) },
];
export const DEFENSE_STAT_INDEX: ReadonlyMap<string, number> = new Map(DEFENSE_STATS.map((s, i) => [s.key, i]));
const D = (key: string) => DEFENSE_STAT_INDEX.get(key)!;

// ── Each offense team-game, what its players did vs what was expected ──

export interface DefenseGame {
  gameId: string;
  season: number;
  week: number;
  /** season × 100 + week. */
  order: number;
  offense: string;
  defense: string;
  /** Per DEFENSE_STATS: the offense's players' real and expected counts, summed. */
  real: Float64Array;
  expected: Float64Array;
}

/** The game's alignment when PFF read it, else his estimate. */
export function gameSlotRate(o: PlayerGameObs, est: ArrayLike<number>): number {
  const r = R("slot");
  return o.den[r] > 0 ? o.num[r] / o.den[r] : est[r];
}

const pow = (x: number, p: number) => (x > 0 ? (p === 1 ? x : Math.pow(x, p)) : 0);

/** Each player's share of one total: estimates^power over the eligible players' sum. */
function sharesOf(est: readonly number[], eligible: readonly boolean[], power: number): number[] {
  const v = est.map((x, i) => (eligible[i] ? pow(x, power) : 0));
  const total = v.reduce((a, b) => a + b, 0);
  return v.map((x) => (total > 0 ? x / total : 0));
}

/**
 * Every played offense team-game as a defense's game: its players' real counts next to what was expected of
 * them (DEFENSE_STATS). `estimateOf` = a player's rate estimates before that game; `opponentOf` = the defense.
 * `power` = the share powers the player layer raises estimates to (model.shape).
 */
export function buildDefenseGames(
  obs: ReadonlyMap<string, readonly PlayerGameObs[]>,
  estimateOf: (o: PlayerGameObs) => ArrayLike<number>,
  opponentOf: (gameId: string, team: string) => string | null,
  power: { tgt?: number; carry?: number } = {},
  keep: (o: PlayerGameObs) => boolean = () => true,
  coverage?: ReadonlyMap<string, PffCoverageScheme>
): DefenseGame[] {
  const byGame = new Map<string, PlayerGameObs[]>();
  for (const list of obs.values()) {
    for (const o of list) {
      if (!keep(o)) continue;
      const key = teamGameKey(o.gameId, o.team);
      const g = byGame.get(key);
      if (g) g.push(o);
      else byGame.set(key, [o]);
    }
  }
  const out: DefenseGame[] = [];
  const S = DEFENSE_STATS.length;
  for (const players of byGame.values()) {
    const first = players[0];
    const defense = opponentOf(first.gameId, first.team);
    if (!defense) continue;
    const est = players.map((o) => Array.from(estimateOf(o)));
    const tgtShare = sharesOf(est.map((e) => e[R("tgt")]), players.map((o) => o.pos !== "QB"), power.tgt ?? 1);
    const carryShare = sharesOf(est.map((e) => e[R("carry")]), players.map(() => true), power.carry ?? 1);
    const real = new Float64Array(S), expected = new Float64Array(S);
    players.forEach((o, i) => {
      const e = est[i];
      const a = Math.max(0, e[R("att_db")]), s = Math.max(0, e[R("sack_db")]), c = Math.max(0, e[R("scr_db")]);
      const sum = a + s + c || 1;
      const input: PartInput = {
        o, est: e, mix: groupMix(o.pos, gameSlotRate(o, e)), tgtShare: tgtShare[i], carryShare: carryShare[i],
        db: { att: a / sum, sack: s / sum, scr: c / sum },
      };
      DEFENSE_STATS.forEach((stat, k) => {
        if (stat.team) return;
        const p = stat.part(input);
        if (Number.isFinite(p.real) && Number.isFinite(p.expected)) {
          real[k] += p.real;
          expected[k] += p.expected;
        }
      });
    });
    const cov = coverage?.get(pffTeamKey(first.season, first.week, defense));
    if (cov) {
      DEFENSE_STATS.forEach((stat, k) => {
        if (!stat.team) return;
        const p = stat.team(cov);
        real[k] = p.real;
        expected[k] = p.expected;
      });
    }
    out.push({ gameId: first.gameId, season: first.season, week: first.week, order: gameOrder(first.season, first.week), offense: first.team, defense, real, expected });
  }
  return out.sort((a, b) => a.order - b.order || a.gameId.localeCompare(b.gameId) || a.offense.localeCompare(b.offense));
}

/** buildDefenseGames with a player-layer model's estimates (each player-game from his games before it). */
export function defenseGamesFor(
  model: Pick<PlayerLayerModel, "params" | "priors" | "shape">, obs: ReadonlyMap<string, readonly PlayerGameObs[]>,
  opponentOf: (gameId: string, team: string) => string | null, keep?: (o: PlayerGameObs) => boolean,
  coverage?: ReadonlyMap<string, PffCoverageScheme>
): DefenseGame[] {
  return buildDefenseGames(
    obs, (o) => estimateRates(model, obs.get(o.gsis), o.pos, { season: o.season, order: o.order, team: o.team, tier: o.tier }),
    opponentOf, { tgt: model.shape.tgt, carry: model.shape.carry }, keep, coverage
  );
}

/** gameId + team → the other team, from the schedule. */
export function opponentLookup(games: readonly Pick<GameRow, "game_id" | "home_team" | "away_team">[]): (gameId: string, team: string) => string | null {
  const byId = new Map(games.map((g) => [g.game_id, g]));
  return (gameId, team) => {
    const g = byId.get(gameId);
    if (!g) return null;
    return g.home_team === team ? g.away_team : g.away_team === team ? g.home_team : null;
  };
}

/** Each defense's games, oldest first. */
export function defenseIndex(games: readonly DefenseGame[]): Map<string, DefenseGame[]> {
  const out = new Map<string, DefenseGame[]>();
  for (const g of games) {
    const list = out.get(g.defense);
    if (list) list.push(g);
    else out.set(g.defense, [g]);
  }
  for (const list of out.values()) list.sort((a, b) => a.order - b.order);
  return out;
}

// ── Tilts ────────────────────────────────────────────────────

export interface DefenseStatParams {
  /** The defense's games until an earlier one's weight halves. */
  halfLife: number;
  /** Weight on last season's games. */
  carry: number;
  /** Games of the league average mixed in (pulls the tilt toward 1). */
  k: number;
  /** The rate × tilt^β (0 = no effect). For the target stats, unused: the share regression's def_tgt coefficient. */
  beta: number;
  /** League real ÷ expected over the training games (the player layer's own bias, divided out). */
  cal: number;
  /** League real per game over the training games (k games of it). */
  mean: number;
}

export interface DefenseModel {
  /** Stat key → its weights (missing = no tilt). */
  stats: Record<string, DefenseStatParams>;
}

/** One tilt: Σ w real + k mean over cal × Σ w expected + k mean (1 with no games). */
export function tiltOf(sumReal: number, sumExpected: number, p: Pick<DefenseStatParams, "k" | "cal" | "mean">): number {
  const prior = p.k * p.mean;
  const d = p.cal * sumExpected + prior;
  const t = d > 0 ? (sumReal + prior) / d : 1;
  return Number.isFinite(t) && t > 0 ? t : 1;
}

/** The weighted sums behind one stat's tilt, before a game (its defense's earlier games, this season and last). */
export function tiltSums(list: readonly DefenseGame[] | undefined, season: number, order: number, stat: number, p: Pick<DefenseStatParams, "halfLife" | "carry">): { real: number; expected: number; games: number } {
  let real = 0, expected = 0, games = 0, ago = 0;
  if (!list) return { real, expected, games };
  for (let j = list.length - 1; j >= 0; j--) {
    const g = list[j];
    if (g.order >= order) continue;
    if (g.season < season - 1) break;
    const w = Math.pow(0.5, ago++ / p.halfLife) * (g.season < season ? p.carry : 1);
    real += w * g.real[stat];
    expected += w * g.expected[stat];
    games += w;
  }
  return { real, expected, games };
}

export interface DefenseTilts {
  defense: string;
  /** Per DEFENSE_STATS (1 = no tilt or no weights for the stat). */
  tilt: Float64Array;
  /** The weighted games behind it (the targets stat's weights). */
  games: number;
}

/** A defense's tilts before one game. */
export function tiltsBefore(model: DefenseModel, index: ReadonlyMap<string, readonly DefenseGame[]>, defense: string, season: number, order: number): DefenseTilts {
  const list = index.get(defense);
  const tilt = new Float64Array(DEFENSE_STATS.length).fill(1);
  let games = 0;
  DEFENSE_STATS.forEach((stat, k) => {
    const p = model.stats[stat.key];
    if (!p) return;
    const s = tiltSums(list, season, order, k, p);
    tilt[k] = tiltOf(s.real, s.expected, p);
    if (stat.key === "tgt_wide") games = s.games;
  });
  return { defense, tilt, games };
}

// ── What a defense does to one player ────────────────────────

/** His mix-weighted log tilt for a receiving stat family ("tgt", "ypt", "catch"), each group's × its β when `withBeta`. */
export function mixLogTilt(model: DefenseModel, tilts: ArrayLike<number>, family: "tgt" | "ypt" | "catch", mix: GroupMix, withBeta: boolean): number {
  let v = 0;
  for (const g of REC_GROUPS) {
    const w = mix[g] ?? 0;
    if (!w) continue;
    const key = `${family}_${g}`;
    const p = model.stats[key];
    if (!p) continue;
    v += w * (withBeta ? p.beta : 1) * Math.log(tilts[D(key)]);
  }
  return v;
}

/** The multiplier on one rate from a position's stat: tilt^β (1 without weights). */
const posMult = (model: DefenseModel, tilts: ArrayLike<number>, key: string) => {
  const p = model.stats[key];
  return p && p.beta ? Math.pow(tilts[D(key)], p.beta) : 1;
};

export interface PlayerDefenseEffect {
  /** His rates with the multipliers applied (RATES order). */
  rates: number[];
  /** Σ his mix × β × log tilt of targets (the share regression's def_tgt). */
  defTgt: number;
  /** β × log man tilt × log (his targets per route vs man ÷ vs zone) (the share regression's man_edge). */
  manEdge: number;
  /** Rate key → the multiplier applied (only those ≠ 1). */
  mult: Record<string, number>;
}

/**
 * One player's rates after the opposing defense's tilts. `tilts` = tiltsBefore's (or a shadow's, for a WR a corner
 * follows). His mix is his slot-rate estimate's.
 */
export function playerDefenseEffect(model: DefenseModel, tilts: ArrayLike<number>, pos: ModelPosition, rates: readonly number[]): PlayerDefenseEffect {
  const out = [...rates];
  const mult: Record<string, number> = {};
  const scale = (key: string, m: number) => {
    if (!(m > 0) || !Number.isFinite(m) || Math.abs(m - 1) < 1e-9) return;
    out[R(key)] *= m;
    mult[key] = m;
  };
  const mix = groupMix(pos, rates[R("slot")]);
  // β-scaled, so each group's tilt enters on its own fitted scale (the regression's coefficient is then a common one).
  const defTgt = pos === "QB" ? 0 : mixLogTilt(model, tilts, "tgt", mix, true);
  if (pos !== "QB") {
    scale("ypt", Math.exp(mixLogTilt(model, tilts, "ypt", mix, true)));
    scale("catch", Math.exp(mixLogTilt(model, tilts, "catch", mix, true)));
  }
  if (pos === "QB") {
    scale("carry", posMult(model, tilts, "carry_qb"));
    scale("ypc", posMult(model, tilts, "ypc_qb"));
    scale("scr_db", posMult(model, tilts, "scr"));
    scale("sack_db", posMult(model, tilts, "sack"));
    scale("cmp", posMult(model, tilts, "cmp"));
    scale("int", posMult(model, tilts, "int"));
  } else if (pos === "RB") {
    scale("carry", posMult(model, tilts, "carry_rb"));
    scale("ypc", posMult(model, tilts, "ypc_rb"));
  }
  if (out[R("catch")] > 1) out[R("catch")] = 1;
  if (out[R("cmp")] > 1) out[R("cmp")] = 1;
  return { rates: out, defTgt, manEdge: pos === "QB" ? 0 : manEdgeOf(model, tilts, rates), mult };
}

/** Below this a targets-per-route estimate's log is floored. */
const TPRR_FLOOR = 0.01;

/** β × log man tilt × log (his man ÷ zone targets per route); 0 without the man stat or his estimates. */
export function manEdgeOf(model: DefenseModel, tilts: ArrayLike<number>, rates: ArrayLike<number>): number {
  const p = model.stats.man;
  const mi = RATE_INDEX.get("man_tprr"), zi = RATE_INDEX.get("zone_tprr");
  if (!p || mi == null || zi == null) return 0;
  const man = rates[mi], zone = rates[zi];
  if (!(man > 0) || !(zone > 0)) return 0;
  return p.beta * Math.log(tilts[D("man")]) * Math.log(Math.max(TPRR_FLOOR, man) / Math.max(TPRR_FLOOR, zone));
}

// ── The hook projectPlayers runs ─────────────────────────────

/** A player's own matchup when it isn't his defense's (a corner shadowing him): the tilts to use, and multipliers on his
 *  rates on top (rate key → ×) and on his target estimate in the core split. */
export interface PlayerOverride {
  tilts: DefenseTilts;
  direct?: Record<string, number>;
  coreTgt?: number;
}

/** The defenses' tilts before each team-game (memoized), and the hook that applies them. */
export interface DefenseContext {
  model: DefenseModel;
  /** The opposing defense's tilts for one offense's game (null = no opponent). */
  tiltsFor(gameId: string, team: string, season: number, week: number): DefenseTilts | null;
  /** A player's own matchup when it differs from his defense's, else null. */
  playerOverride?: (gsis: string, gameId: string, team: string, base: DefenseTilts) => PlayerOverride | null;
  hook: DefenseHook;
}

export function defenseContext(
  model: DefenseModel, index: ReadonlyMap<string, readonly DefenseGame[]>, opponentOf: (gameId: string, team: string) => string | null,
  playerOverride?: DefenseContext["playerOverride"]
): DefenseContext {
  const memo = new Map<string, DefenseTilts | null>();
  const tiltsFor = (gameId: string, team: string, season: number, week: number): DefenseTilts | null => {
    const key = teamGameKey(gameId, team);
    if (memo.has(key)) return memo.get(key)!;
    const defense = opponentOf(gameId, team);
    const t = defense ? tiltsBefore(model, index, defense, season, gameOrder(season, week)) : null;
    memo.set(key, t);
    return t;
  };
  const hook: DefenseHook = (g: TeamGameToProject, suited: readonly SuitedUp[]): DefenseAdjustment | null => {
    const base = tiltsFor(g.gameId, g.team, g.season, g.week);
    if (!base) return null;
    const rates: number[][] = [], defTgt: number[] = [], manEdge: number[] = [], mult: Record<string, number>[] = [], coreTgt: number[] = [];
    for (const p of suited) {
      const o = playerOverride?.(p.id, g.gameId, g.team, base) ?? null;
      const e = playerDefenseEffect(model, (o?.tilts ?? base).tilt, p.pos, p.rates);
      for (const [key, m] of Object.entries(o?.direct ?? {})) {
        const r = RATE_INDEX.get(key);
        if (r == null || !(m > 0) || m === 1) continue;
        e.rates[r] *= m;
        e.mult[key] = (e.mult[key] ?? 1) * m;
      }
      if (e.rates[R("catch")] > 1) e.rates[R("catch")] = 1;
      rates.push(e.rates);
      defTgt.push(e.defTgt);
      manEdge.push(e.manEdge);
      mult.push(e.mult);
      coreTgt.push(o?.coreTgt ?? 1);
    }
    return { rates, defTgt, manEdge, mult, ...(coreTgt.some((x) => x !== 1) ? { coreTgt } : {}) };
  };
  return { model, tiltsFor, playerOverride, hook };
}

// ── Reasons ──────────────────────────────────────────────────

const signedPct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(100 * x).toFixed(0)}%`;

/** Below this a tilt isn't worth a line (|tilt − 1|). */
export const TILT_NOTE_MIN = 0.05;

/**
 * Plain-language lines for what the defense does to one player: the tilts of his groups (vs what offenses'
 * players usually get), how much man it plays against his man / zone split, and what moved in his line.
 * `rates` = his estimates before the defense; `shadow` = the corner following him, when the user named one.
 */
export function defenseReasons(input: {
  model: DefenseModel;
  tilts: DefenseTilts;
  pos: ModelPosition;
  rates: ArrayLike<number>;
  mult: Record<string, number>;
  /** His target share after the defense ÷ without it (1 = no change). */
  tgtChange?: number;
  shadow?: { name: string; profile?: { tgt: number; ypt: number; catch: number; covSnaps: number } } | null;
}): string[] {
  const { model, tilts, pos, rates } = input;
  const t = (key: string) => (model.stats[key] ? tilts.tilt[D(key)] : 1);
  const out: string[] = [];
  const notes: string[] = [];
  if (pos === "QB") {
    for (const [key, word] of [["scr", "scrambles"], ["sack", "sacks"], ["cmp", "completion rate"], ["int", "INTs"], ["carry_qb", "QB designed runs"], ["ypc_qb", "QB yards per carry"]] as const) {
      const v = t(key);
      if (Math.abs(v - 1) >= TILT_NOTE_MIN) notes.push(`${word} ${signedPct(v - 1)}`);
    }
  } else {
    const mix = groupMix(pos, rates[R("slot")]);
    for (const g of REC_GROUPS) {
      if (!((mix[g] ?? 0) >= 0.25)) continue;
      if (input.shadow && (g === "wide" || g === "slot")) continue;
      const parts: string[] = [];
      const tg = t(`tgt_${g}`), yp = t(`ypt_${g}`);
      if (Math.abs(tg - 1) >= TILT_NOTE_MIN) parts.push(`targets ${signedPct(tg - 1)}`);
      if (Math.abs(yp - 1) >= TILT_NOTE_MIN) parts.push(`yards per target ${signedPct(yp - 1)}`);
      if (parts.length) notes.push(`${GROUP_LABEL[g]} ${parts.join(", ")}`);
    }
    if (pos === "RB") {
      for (const [key, word] of [["carry_rb", "RB share of designed runs"], ["ypc_rb", "RB yards per carry"]] as const) {
        const v = t(key);
        if (Math.abs(v - 1) >= TILT_NOTE_MIN) notes.push(`${word} ${signedPct(v - 1)}`);
      }
    }
  }
  if (notes.length) out.push(`Vs ${tilts.defense}'s defense (${tilts.games.toFixed(1)} weighted games, next to what the same offenses' players get elsewhere): ${notes.join("; ")}`);
  // Man vs zone: the defense's man share of its coverage snaps next to the league's, and his targets per route vs each.
  const man = model.stats.man;
  const mi = RATE_INDEX.get("man_tprr"), zi = RATE_INDEX.get("zone_tprr");
  if (pos !== "QB" && man && mi != null && zi != null && rates[mi] > 0 && rates[zi] > 0) {
    const share = Math.min(1, t("man") * man.cal), ratio = rates[mi] / rates[zi];
    if (Math.abs(t("man") - 1) >= 0.1 && Math.abs(ratio - 1) >= 0.1) {
      out.push(`${tilts.defense} plays man on ${(100 * share).toFixed(0)}% of coverage snaps (league ${(100 * man.cal).toFixed(0)}%); he draws ${ratio.toFixed(2)}× the targets per route vs man that he does vs zone`);
    }
  }
  if (input.shadow) {
    const p = input.shadow.profile;
    out.push(`Your call: ${input.shadow.name} follows him${p ? `: QBs throw at ${input.shadow.name} ${signedPct(p.tgt - 1)} vs an average outside corner, ${signedPct(p.ypt - 1)} yards per target, ${signedPct(p.catch - 1)} catch rate (${p.covSnaps.toFixed(0)} weighted coverage snaps, pulled toward average)` : ""}. Read at face value (no data says how much a shadow moves a line), and kept out of the model's own line`);
  }
  const moved: string[] = [];
  if (input.tgtChange != null && Math.abs(input.tgtChange - 1) >= 0.02) moved.push(`targets ${signedPct(input.tgtChange - 1)}`);
  for (const [key, word] of [["tprr", "targets per route"], ["ypt", "yards per target"], ["catch", "catch rate"], ["carry", "designed runs"], ["ypc", "yards per carry"], ["scr_db", "scrambles"], ["sack_db", "sacks"], ["cmp", "completion rate"], ["int", "INTs"]] as const) {
    const m = input.mult[key];
    if (m != null && Math.abs(m - 1) >= 0.02) moved.push(`${word} ${signedPct(m - 1)}`);
  }
  if (moved.length) out.push(`That moves his line: ${moved.join(", ")} (the team's yards stay the team layer's: a tilt moves them between players)`);
  else if (notes.length || input.shadow) out.push("Too small to move his line much");
  return out;
}
