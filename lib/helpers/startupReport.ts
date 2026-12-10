// ============================================================
// The report after a startup (startup draft plan S8, 2026-12-10). Pure.
// ============================================================
// The plan's S8: "After the draft: report, saved startups, grade blend against
// each side a season on". This file is the report: the startup's picks read
// against the board it was drafted on (startupBoard.ts: the blend, the model's
// side and FantasyCalc's). It reads a board and a list of picks, so the same
// report is made from a startup still on Sleeper's list (the Startup Board's
// Report view) and from a saved one (startupSnapshot.ts, Draft → History).
//
//   each pick    what the board had the player at, and where he stood among
//                what could be taken when the pick was made: 1 = the board's
//                best left. `left` is how much more the best left was worth.
//                `over` is his value less the board's par for the pick: the
//                value of the board's Nth row for pick N. A kicker that stands
//                for a rookie pick is read as that pick's row (the user's Pick
//                Values); of those only the next one can be taken, as on the
//                board. A player the board doesn't list (a defense, a kicker
//                past the rookie draft's last pick) is worth nothing here and
//                has no place.
//   each team    what it took, added up three ways: the blend, the user's side
//                (the model's value; a rookie pick or a board rookie at his
//                Pick Values; a player with no model line at what his peers
//                imply, the blend's own rule) and FantasyCalc's. `over` is the
//                sum of its picks' value over par: the number that doesn't
//                reward holding early picks. `starters` is its best lineup by
//                the blend in the league's starting slots (startupLive.ts).
//   the room     how closely the order players went in follows each side's
//                order and Sleeper's ADP (a rank correlation over the players
//                taken): which list the room drafted from.
// ============================================================

import type { SleeperDraftPick } from "../types";
import { slotLabel, type DraftSlotPick } from "./myDrafts";
import type { KickerPick } from "./startupClass";
import { startupLineup, type LineupPlayer } from "./startupLive";
import type { PoolBasis, PoolRowKind } from "./startupPool";

/** A board row as the report reads it: a live board's row (startupBoard.ts StartupBoardRow) or a saved one. */
export interface ReportRow {
  key: string;
  kind: PoolRowKind;
  playerId: string | null;
  name: string;
  pos: string;
  team: string | null;
  age: number | null;
  market: number;
  model: number | null;
  own: number | null;
  blend: number;
  basis: PoolBasis;
  adp: number | null;
  /** Place on the board by blend (1 = best). */
  rank: number;
  tier: number | null;
  /** A kicker pick: which kicker and the rookie pick he stands for. */
  pick?: { n: number; slot: string };
}

/** One pick made in the startup. */
export interface ReportPickInput {
  pickNo: number;
  round: number;
  /** "2.05": round and place in the round. */
  slot: string;
  /** The roster that made it (null: not known). */
  rosterId: number | null;
  /** The roster the pick first belonged to (null: not known). It differs from `rosterId` on a traded pick. */
  originalRosterId: number | null;
  playerId: string;
  name: string;
  pos: string;
  team: string | null;
  /** A kicker that stands for a rookie pick: which kicker, and the pick (null past the rookie draft's last pick). */
  kicker: { n: number; slot: string | null } | null;
}

export interface ReportPick extends ReportPickInput {
  /** The board's row for what was taken (null: the board doesn't list it). */
  row: ReportRow | null;
  /** The blend (0 when the board doesn't list it). */
  value: number;
  /** The user's side and FantasyCalc's (sideValues). */
  yours: number;
  market: number;
  /** Where he stood among what could be taken at that pick, by blend (1 = the board's best left). */
  place: number | null;
  /** The board's best left at that pick (null: he was it, or the board doesn't list him). */
  best: { key: string; name: string; pos: string; blend: number } | null;
  /** How much more the board's best left was worth. */
  left: number;
  /** The board's par for the pick: the blend of its Nth row for pick N. */
  par: number;
  /** `value` less `par`. */
  over: number;
  mine: boolean;
  traded: boolean;
}

export interface ReportTeam {
  rosterId: number;
  name: string;
  mine: boolean;
  /** Picks made, and how many of them the board lists. */
  picks: number;
  listed: number;
  /** What it took, added up on the blend, the user's side and FantasyCalc's. */
  blend: number;
  yours: number;
  market: number;
  /** The sum of its picks' value over the board's par. */
  over: number;
  /** Its best lineup by the blend in the league's starting slots, and the slots still open. */
  starters: number;
  open: number;
  /** Players taken by position. */
  counts: Record<string, number>;
  /** The rookie picks its kickers stand for. */
  rookiePicks: string[];
  /** The mean age of its players the board has an age for. */
  age: number | null;
  /** Its place among the teams on each number (1 = most). */
  rank: { blend: number; yours: number; market: number; over: number; starters: number };
}

export interface StartupReport {
  picks: ReportPick[];
  /** Every team, most blend first. */
  teams: ReportTeam[];
  mine: ReportTeam | null;
  my: {
    picks: ReportPick[];
    /** Of the user's picks the board lists: how many took the board's best left, and one of its best three. */
    listed: number;
    best: number;
    top3: number;
    /** The middle place of his picks among what was left. */
    medianPlace: number | null;
    /** The value left on the board over all his picks. */
    left: number;
  };
  /** The room's picks furthest over and under the board's par, players only. */
  values: ReportPick[];
  reaches: ReportPick[];
  /** How closely the order players were taken in follows each order (1 = the same order; null: too few to say). */
  room: { blend: number | null; yours: number | null; market: number | null; adp: number | null; players: number };
  made: number;
}

export interface StartupReportInput {
  /** The board, every row (taken or not). */
  rows: readonly ReportRow[];
  picks: readonly ReportPickInput[];
  teams: readonly { rosterId: number; name: string }[];
  myRosterIds: ReadonlySet<number>;
  /** The league's roster_positions (the starting slots). */
  rosterPositions: readonly string[] | null | undefined;
  /** How much of a veteran's blend is the model's (StartupPool.modelShare). */
  modelShare: number;
}

/** How many picks the lists of best values and reaches hold. */
export const REPORT_LIST = 5;
/** The fewest players a rank correlation is given for. */
const MIN_RANKED = 8;

/**
 * A row's value on the user's side and on FantasyCalc's. The user's side: the model's value; for a rookie pick or a
 * board rookie his Pick Values; for a player with no model line what the blend's peers rule implies (the blend with
 * the market's share taken out).
 */
export function sideValues(row: Pick<ReportRow, "basis" | "model" | "own" | "market" | "blend">, modelShare: number): { yours: number; market: number } {
  const market = Math.max(0, row.market);
  if (row.basis === "own") return { yours: row.own ?? row.blend, market };
  if (row.model != null) return { yours: row.model, market };
  const share = Math.min(1, Math.max(0, modelShare));
  return { yours: share > 0 ? Math.max(0, (row.blend - (1 - share) * market) / share) : market, market };
}

/** Average ranks (ties share the mean of their places), smallest first. */
function ranksOf(xs: readonly number[]): number[] {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].x === order[i].x) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k].i] = rank;
    i = j + 1;
  }
  return out;
}

/** The rank correlation of two lists (Spearman); null under MIN_RANKED pairs or when either never changes. */
export function rankCorrelation(xs: readonly number[], ys: readonly number[], min: number = MIN_RANKED): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < min) return null;
  const a = ranksOf(xs.slice(0, n)), b = ranksOf(ys.slice(0, n));
  const mean = (n + 1) / 2;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - mean) * (b[i] - mean); saa += (a[i] - mean) ** 2; sbb += (b[i] - mean) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

const medianOf = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Places among the teams, 1 = most; teams level on a number share the better place. */
function placesBy<T>(teams: readonly T[], value: (t: T) => number): Map<T, number> {
  const sorted = [...teams].sort((a, b) => value(b) - value(a));
  const out = new Map<T, number>();
  sorted.forEach((t, i) => out.set(t, i > 0 && value(sorted[i - 1]) === value(t) ? out.get(sorted[i - 1])! : i + 1));
  return out;
}

/** The report: every pick against the board, every team's haul, and how the room drafted. */
export function startupReport(input: StartupReportInput): StartupReport {
  const rows = [...input.rows].sort((a, b) => a.rank - b.rank);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const indexOf = new Map(rows.map((r, i) => [r.key, i]));
  // What can still be taken: every row not taken yet; of the kicker picks only the one the next kicker stands for.
  const gone = new Array<boolean>(rows.length).fill(false);
  let kickersTaken = 0;
  const canTake = (i: number): boolean => !gone[i] && (rows[i].kind !== "pick" || rows[i].pick?.n === kickersTaken + 1);

  const picks: ReportPick[] = [];
  for (const p of [...input.picks].sort((a, b) => a.pickNo - b.pickNo)) {
    const row = p.kicker ? (p.kicker.slot ? byKey.get(`pick:${p.kicker.slot}`) ?? null : null) : byKey.get(p.playerId) ?? null;
    const par = rows[p.pickNo - 1]?.blend ?? 0;
    const mine = p.rosterId != null && input.myRosterIds.has(p.rosterId);
    const traded = p.rosterId != null && p.originalRosterId != null && p.rosterId !== p.originalRosterId;
    let place: number | null = null, best: ReportPick["best"] = null, left = 0;
    if (row) {
      const at = indexOf.get(row.key)!;
      // A kicker's pick is always the next one: the rows above it that could be taken are the players.
      let ahead = 0, first = -1;
      for (let i = 0; i < at; i++) if (canTake(i)) { ahead++; if (first < 0) first = i; }
      place = ahead + 1;
      if (first >= 0) {
        const b = rows[first];
        best = { key: b.key, name: b.name, pos: b.pos, blend: b.blend };
        left = Math.max(0, b.blend - row.blend);
      }
      gone[at] = true;
    }
    if (p.kicker) kickersTaken = Math.max(kickersTaken, p.kicker.n);
    const sides = row ? sideValues(row, input.modelShare) : { yours: 0, market: 0 };
    const value = row?.blend ?? 0;
    picks.push({ ...p, row, value, yours: sides.yours, market: sides.market, place, best, left, par, over: value - par, mine, traded });
  }

  // ── Teams ──
  const named = new Map(input.teams.map((t) => [t.rosterId, t.name]));
  const ids = new Set<number>(input.teams.map((t) => t.rosterId));
  for (const p of picks) if (p.rosterId != null) ids.add(p.rosterId);
  const teams: ReportTeam[] = [...ids].map((rosterId) => {
    const own = picks.filter((p) => p.rosterId === rosterId);
    const lineupPlayers: LineupPlayer[] = [];
    const counts: Record<string, number> = {};
    const ages: number[] = [];
    for (const p of own) {
      if (p.kicker) continue;
      counts[p.pos] = (counts[p.pos] ?? 0) + 1;
      if (p.row?.age != null) ages.push(p.row.age);
      lineupPlayers.push({ key: p.playerId, playerId: p.playerId, name: p.name, pos: p.pos, value: p.value });
    }
    const lineup = startupLineup(input.rosterPositions, lineupPlayers);
    const sum = (f: (p: ReportPick) => number) => own.reduce((s, p) => s + f(p), 0);
    return {
      rosterId, name: named.get(rosterId) ?? `Team ${rosterId}`, mine: input.myRosterIds.has(rosterId),
      picks: own.length, listed: own.filter((p) => p.row).length,
      blend: Math.round(sum((p) => p.value)), yours: Math.round(sum((p) => p.yours)), market: Math.round(sum((p) => p.market)),
      over: Math.round(sum((p) => (p.row ? p.over : 0))),
      starters: Math.round(lineup.starters.reduce((s, x) => s + (x.player?.value ?? 0), 0)), open: lineup.open,
      counts,
      rookiePicks: own.filter((p) => p.kicker?.slot).map((p) => p.kicker!.slot!),
      age: ages.length ? ages.reduce((a, b) => a + b, 0) / ages.length : null,
      rank: { blend: 0, yours: 0, market: 0, over: 0, starters: 0 },
    };
  });
  for (const key of ["blend", "yours", "market", "over", "starters"] as const) {
    const places = placesBy(teams, (t) => t[key]);
    for (const t of teams) t.rank[key] = places.get(t)!;
  }
  teams.sort((a, b) => b.blend - a.blend || a.rosterId - b.rosterId);

  // ── The user's picks ──
  const myPicks = picks.filter((p) => p.mine);
  const myListed = myPicks.filter((p) => p.place != null);

  // ── The room ──
  const players = picks.filter((p) => p.row && p.row.kind !== "pick");
  const order = players.map((_, i) => i + 1);
  const corr = (value: (p: ReportPick) => number | null, higherFirst: boolean): number | null => {
    const xs: number[] = [], ys: number[] = [];
    players.forEach((p, i) => { const v = value(p); if (v != null && v > 0) { xs.push(order[i]); ys.push(higherFirst ? -v : v); } });
    return rankCorrelation(xs, ys);
  };
  const byOver = [...players].sort((a, b) => b.over - a.over || a.pickNo - b.pickNo);

  return {
    picks, teams, mine: teams.find((t) => t.mine) ?? null,
    my: {
      picks: myPicks, listed: myListed.length,
      best: myListed.filter((p) => p.place === 1).length, top3: myListed.filter((p) => p.place! <= 3).length,
      medianPlace: medianOf(myListed.map((p) => p.place!)), left: Math.round(myListed.reduce((s, p) => s + p.left, 0)),
    },
    values: byOver.filter((p) => p.over > 0).slice(0, REPORT_LIST),
    reaches: players.filter((p) => p.over < 0).sort((a, b) => a.over - b.over || a.pickNo - b.pickNo).slice(0, REPORT_LIST),
    room: {
      blend: corr((p) => p.value, true), yours: corr((p) => p.yours, true), market: corr((p) => p.market, true),
      adp: corr((p) => p.row!.adp, false), players: players.length,
    },
    made: picks.length,
  };
}

type DraftPickRead = Pick<SleeperDraftPick, "pick_no" | "round" | "player_id" | "roster_id" | "metadata">;

/**
 * A startup's picks as the report reads them: from Sleeper's picks, who holds each (draftPickOrder; null when the
 * order isn't known, and then the round and place come from the pick itself) and the kickers that stand for rookie
 * picks (StartupRead.kickers; empty unless the startup takes kickers).
 */
export function reportPicksFromDraft(input: {
  picks: readonly DraftPickRead[];
  order: readonly DraftSlotPick[] | null;
  kickers: readonly Pick<KickerPick, "n" | "slot" | "startupPickNo">[];
  teams: number;
  nameOf?: (playerId: string) => string | undefined;
  posOf?: (playerId: string) => string | undefined;
}): ReportPickInput[] {
  const at = new Map((input.order ?? []).map((o) => [o.pickNo, o]));
  const kickerAt = new Map(input.kickers.map((k) => [k.startupPickNo, k]));
  const out: ReportPickInput[] = [];
  for (const p of input.picks) {
    if (!p.player_id) continue;
    const pickNo = Number(p.pick_no);
    if (!(pickNo >= 1)) continue;
    const id = String(p.player_id);
    const o = at.get(pickNo);
    const round = o?.round ?? (Number(p.round) || (input.teams > 0 ? Math.ceil(pickNo / input.teams) : 1));
    const k = kickerAt.get(pickNo);
    const rosterId = Number(p.roster_id) || o?.ownerRosterId || null;
    out.push({
      pickNo, round,
      slot: o?.slot ?? slotLabel(round, input.teams > 0 ? pickNo - (round - 1) * input.teams : pickNo),
      rosterId, originalRosterId: o?.originalRosterId ?? null,
      playerId: id,
      name: [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || input.nameOf?.(id) || id,
      pos: String(p.metadata?.position ?? input.posOf?.(id) ?? ""),
      team: p.metadata?.team || null,
      kicker: k ? { n: k.n, slot: k.slot } : null,
    });
  }
  return out.sort((a, b) => a.pickNo - b.pickNo);
}
