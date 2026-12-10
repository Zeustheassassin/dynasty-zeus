// ============================================================
// The startup pool and the blend (startup draft plan S4, 2026-12-10). Pure.
// ============================================================
// The user, 12/09, on the board a startup draft needs: "a blend that
// essentially shows the best players available based on my model and the
// actual fantasy calc value ... you need to take one of these 3 now because
// they are the best overall blend". The model's side is its dynasty value
// (every season it projects, with age), the weight half and half to start.
//
// This file builds what that board lists: everything a startup can take, each
// with its numbers and one value to order by. The Startup Board (S5) and the
// live startup board (S6) only show it.
//
//   a veteran      FantasyCalc's value as the league's scoring prices it
//                  (scoringValue.ts leagueValues: the league's values on every
//                  other screen) and the model's dynasty value in the league's
//                  lineup, size and scoring (modelValue.ts modelValues: the
//                  number Players → Model vs Market shows). The blend is
//                  STARTUP_MODEL_SHARE of the model's and the rest the
//                  market's. Both are on the market's scale: modelValues makes
//                  the modeled players worth together what the market gives
//                  them, so the blend moves value between players and invents
//                  none.
//   a kicker pick  in a startup before the NFL draft the Nth kicker taken is
//                  pick N of the rookie draft that follows (startupClass.ts).
//                  Each pick still to be taken is one row, worth the user's
//                  Pick Values at its exact slot (getStoredPickValue, the
//                  number a kicker pick shows on a roster since S3). Not
//                  blended: FantasyCalc's own price for the slot is shown
//                  beside it. The class's prospects Sleeper already lists are
//                  left out: the kickers stand for them.
//   a rookie       in a startup after the NFL draft the class is taken in the
//                  startup itself. The user, 12/09: "how i always do a rookie
//                  draft at that point". So his Rookie Big Board in the
//                  league's order decides them (leagueBoard.ts, what the Live
//                  Draft Board follows): the rookie at place k is worth his
//                  Pick Values at pick k. FantasyCalc's value and the model's
//                  are shown beside it. A rookie his board doesn't rank is
//                  read as any other player.
//
// Two rules for a player one side has no number for:
//   no model line    (a season lost to injury the model can't read, a rookie
//                    who hasn't played): no line is not no value. He is moved
//                    as the players at his position priced nearest him are: the
//                    middle of their model ÷ market (the rule leagueValues uses
//                    for the same players), so he keeps the place the market
//                    gives him among them. Reading his blend as the market's
//                    value alone would not be neutral, because the model and
//                    the market don't agree by price: measured 12/10 on three
//                    of the user's leagues (scripts/model/startup-pool-check.ts)
//                    the model has the players the market prices at 4,000 to
//                    6,000 about 1.3 times the market, and the backs and
//                    receivers it prices under 1,500 at 0.2 to 0.6 times. On
//                    the market alone a quarterback at 4,001 with no line sat
//                    58th, behind four quarterbacks the market has under him
//                    (34th on his peers); the 12 such players at 1,000 to
//                    2,500 sat a middle 18 places ahead of the players the
//                    market prices beside them (a receiver at 1,124: 191st
//                    against 249th).
//   not listed by    FantasyCalc lists about 400 players. One it doesn't list
//   FantasyCalc      is priced at nothing by the market, so his blend is the
//                    model's share of the model's value (the highest that day:
//                    a backup tight end at 582, so 291).
//
// Sleeper's ADP is beside every player (the league's format: Superflex reads
// adp_dynasty_2qb), never in the blend. A kicker pick has none: Sleeper's
// kicker ADP is of leagues that start a kicker (the first goes at 281; in the
// user's three measured kicker startups the first kicker went at 14, 19 and
// 28).
// ============================================================

import { modelValues, playerSeasons, type ModelValueModel } from "../projections/modelValue";
import type { NextSeasonRow, RosRow } from "../projections/outlook";
import { modelLineupSlots } from "../projections/teamOutlook";
import modelValueJson from "../projections/models/modelValue.json";
import { normalizeRookieName } from "./formatting";
import { curveValueAt, type LeaguePlace, type PickCurve } from "./leagueBoard";
import { slotLabel } from "./myDrafts";
import { getStoredPickValue } from "./picks";
import { getLeagueNumQbs } from "./scoring";
import type { StartupClass } from "./startupClass";

const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;

/** How much of a veteran's blend is the model's value (the rest is FantasyCalc's). The user, 12/09: half and half to
 *  start, measured later (S8). The same half the Finder gives the model (generator/tradeGain.ts MODEL_SHARE). */
export const STARTUP_MODEL_SHARE = 0.5;
/** A player with no model line moves as this many players at his position priced nearest him do (their middle
 *  model ÷ market): scoringValue.ts NEIGHBORS. */
export const PEER_NEIGHBORS = 7;

export const POOL_POSITIONS: readonly string[] = ["QB", "RB", "WR", "TE"];

/** What a row is: a player read on the model and the market, a rookie the user's board decides, or a rookie pick a
 *  kicker stands for. */
export type PoolRowKind = "player" | "rookie" | "pick";

/**
 * What the blend stands on.
 *   both      the model's value and the market's
 *   peers     the market's value, moved as his position's nearest-priced peers are (the model has no line for him)
 *   model     the model's share of the model's value (FantasyCalc doesn't list him)
 *   own       the user's Pick Values: a kicker pick at its slot, a board rookie at his place
 */
export type PoolBasis = "both" | "peers" | "model" | "own";

export interface StartupPoolRow {
  /** The Sleeper id; `pick:2.03` for a kicker pick; `rookie:<name>` for a board rookie Sleeper doesn't list. */
  key: string;
  kind: PoolRowKind;
  playerId: string | null;
  name: string;
  /** QB / RB / WR / TE, or "PICK". */
  pos: string;
  team: string | null;
  age: number | null;
  /** FantasyCalc's value as the league prices it (0: not listed). A pick: FantasyCalc's own price for the slot. */
  market: number;
  /** The model's dynasty value on the market's scale (null: no line; always null for a pick). */
  model: number | null;
  /** The user's Pick Values: a pick at its slot, a board rookie at his place. Null for every other row. */
  own: number | null;
  /** What the pool is ordered by. */
  blend: number;
  basis: PoolBasis;
  /** The user's side less the market's: model − market, or own − market. Null when there is no number of his. */
  gap: number | null;
  /** Sleeper's ADP in the league's format (null: none, and for every pick). */
  adp: number | null;
  /** Place in the whole pool by blend (1 = best), taken rows included, so it doesn't move as the draft goes. */
  rank: number;
  /** Place among his position by blend (picks among picks). */
  posRank: number;
  /** Place by the market's value among the rows it prices (null: it prices nothing here). */
  marketRank: number | null;
  /** Place by the model's value among the players it has a line for. */
  modelRank: number | null;
  /** Already taken in the draft. */
  taken: boolean;
  /** A kicker pick: which kicker (1 = the first taken) and the rookie pick he stands for. `next`: the one the next
   *  kicker taken is; only that one can be taken now. */
  pick?: { n: number; slot: string; round: number; inRound: number; next: boolean };
  /** A board rookie: his place in the league's order and on the board in the usual format. */
  board?: { place: number; ovr: number };
}

/** A rookie off the user's board, valued (startupBoardRookies). */
export interface StartupRookie {
  /** His Sleeper id once linked (the Sleeper link, migration 110). */
  playerId: string | null;
  name: string;
  pos: string;
  team: string | null;
  /** His place in the league's order (1 = first) and on the board in the usual format. */
  place: number;
  ovr: number;
  /** The user's Pick Values at pick `place`. */
  value: number;
}

/** The rookie picks a kicker startup's kickers stand for. */
export interface StartupPicksInput {
  /** The startup's season: the class the picks are, and the season their Pick Values are keyed by. */
  season: string;
  teams: number;
  /** The rookie draft's rounds (StartupRead.rookieRounds). */
  rounds: number;
  /** Kickers taken so far (StartupRead.kickers.length): picks 1..taken are gone. */
  taken: number;
  /** The pick value map every screen reads (the user's Pick Values over FantasyCalc's). */
  values: Record<string, number>;
  /** FantasyCalc's pick values alone, for the number beside it. */
  marketValues?: Record<string, number> | null;
}

type PlayerInfo = { full_name?: string | null; position?: string | null; team?: string | null; age?: number | null };

export interface StartupPoolInput {
  /** What the startup takes (startupClass.ts readStartup). */
  kind: StartupClass;
  players: Readonly<Record<string, PlayerInfo | undefined>>;
  /** FantasyCalc's dynasty values as the league prices them (leagueValues().dynasty). */
  market: Readonly<Record<string, number>>;
  /** The model's dynasty value by Sleeper id (startupModelValues): only the players it has a line for. */
  model: ReadonlyMap<string, number>;
  /** Sleeper's ADP in the league's format by Sleeper id (sleeperAdpMap). */
  adp?: ReadonlyMap<string, number> | null;
  /** A kicker startup's rookie picks. */
  picks?: StartupPicksInput | null;
  /** The class's rookies Sleeper lists (rookiePool.ts sleeperClassRookies, FantasyCalc's class). In a kicker startup
   *  they are left out (the kickers stand for them); in a rookie startup a board rookie not yet linked finds his
   *  Sleeper id here by name. */
  classRookies?: readonly { playerId: string; name: string }[] | null;
  /** A rookie startup: the user's ranked board rookies, valued (startupBoardRookies). */
  rookies?: readonly StartupRookie[] | null;
  /** Who is taken, keyed as the live board keys them (myDrafts.ts draftedKeys): Sleeper ids and `name:<normalized>`. */
  drafted?: ReadonlySet<string> | null;
  modelShare?: number;
}

export interface StartupPool {
  kind: StartupClass;
  /** Everything the startup can take, best blend first, taken rows included (`taken`). */
  rows: StartupPoolRow[];
  modelShare: number;
  counts: {
    /** Rows by what their blend stands on. */
    both: number; peers: number; model: number; own: number;
    picks: number; rookies: number;
    /** The class's prospects left out of a kicker startup. */
    heldOut: number;
  };
  /** A kicker startup whose picks have no price at all (no Pick Values and nothing from FantasyCalc for the class):
   *  every pick row reads 0 and sits last. */
  picksUnpriced: boolean;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 1 : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * How the model reads the players at `pos` priced nearest `value`: the middle model ÷ market of the PEER_NEIGHBORS
 * nearest by market value. 1 when the position has nobody both sides know.
 */
export function peerRatio(known: readonly { market: number; ratio: number }[], value: number): number {
  if (known.length === 0) return 1;
  let lo = 0, hi = known.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (known[mid].market < value) lo = mid + 1; else hi = mid; }
  let a = lo - 1, b = lo;
  const picked: number[] = [];
  while (picked.length < PEER_NEIGHBORS && (a >= 0 || b < known.length)) {
    const left = a >= 0 ? value - known[a].market : Infinity, right = b < known.length ? known[b].market - value : Infinity;
    if (left <= right) picked.push(known[a--].ratio); else picked.push(known[b++].ratio);
  }
  return median(picked);
}

/** Every rookie pick of a kicker startup's rookie draft, in order: which are gone and which the next kicker is. */
function pickRows(picks: StartupPicksInput): StartupPoolRow[] {
  const out: StartupPoolRow[] = [];
  const total = Math.max(0, Math.round(picks.teams)) * Math.max(0, Math.round(picks.rounds));
  for (let n = 1; n <= total; n++) {
    const round = Math.ceil(n / picks.teams);
    const inRound = n - (round - 1) * picks.teams;
    const slot = slotLabel(round, inRound);
    const own = getStoredPickValue(picks.values, { season: picks.season, round, slot });
    const market = picks.marketValues ? getStoredPickValue(picks.marketValues, { season: picks.season, round, slot }) : 0;
    out.push({
      key: `pick:${slot}`, kind: "pick", playerId: null, name: `Rookie pick ${slot}`, pos: "PICK", team: null, age: null,
      market, model: null, own, blend: own, basis: "own", gap: market > 0 ? own - market : null, adp: null,
      rank: 0, posRank: 0, marketRank: null, modelRank: null, taken: n <= picks.taken,
      pick: { n, slot, round, inRound, next: n === picks.taken + 1 },
    });
  }
  return out;
}

/** The pool: every row a startup of this kind can take, ordered by the blend. */
export function buildStartupPool(input: StartupPoolInput): StartupPool {
  const share = Math.min(1, Math.max(0, input.modelShare ?? STARTUP_MODEL_SHARE));
  const { players, market, model } = input;
  const drafted = input.drafted ?? new Set<string>();
  const isDrafted = (id: string | null, name: string): boolean =>
    (id != null && drafted.has(id)) || (!!name && drafted.has(`name:${normalizeRookieName(name)}`));
  const posOf = (id: string): string | null => {
    const pos = players[id]?.position ?? null;
    return pos && POOL_POSITIONS.includes(pos) ? pos : null;
  };

  const classIds = new Set((input.classRookies ?? []).map((r) => String(r.playerId)));
  const classByName = new Map<string, string>();
  for (const r of input.classRookies ?? []) {
    const key = normalizeRookieName(r.name);
    if (key && !classByName.has(key)) classByName.set(key, String(r.playerId));
  }
  const heldOut = input.kind === "kickers" ? classIds : new Set<string>();

  // Board rookies first: the board decides them, so the generic read below skips them.
  const rows: StartupPoolRow[] = [];
  const boardIds = new Set<string>();
  let rookies = 0;
  if (input.kind === "rookies") {
    for (const r of input.rookies ?? []) {
      const id = r.playerId ?? classByName.get(normalizeRookieName(r.name)) ?? null;
      if (id != null && boardIds.has(id)) continue;
      if (id != null) boardIds.add(id);
      const info = id != null ? players[id] : undefined;
      const mkt = id != null ? market[id] ?? 0 : 0;
      rows.push({
        key: id ?? `rookie:${normalizeRookieName(r.name)}`, kind: "rookie", playerId: id, name: r.name, pos: r.pos,
        team: r.team ?? info?.team ?? null, age: info?.age ?? null,
        market: mkt, model: id != null ? model.get(id) ?? null : null, own: r.value, blend: r.value, basis: "own",
        gap: mkt > 0 ? r.value - mkt : null, adp: id != null ? input.adp?.get(id) ?? null : null,
        rank: 0, posRank: 0, marketRank: null, modelRank: null, taken: isDrafted(id, r.name),
        board: { place: r.place, ovr: r.ovr },
      });
      rookies++;
    }
  }

  // Everyone else the market prices or the model has a line for.
  const ids = new Set<string>();
  for (const [id, v] of Object.entries(market)) if (v > 0 && posOf(id)) ids.add(id);
  for (const id of model.keys()) if (posOf(id)) ids.add(id);
  // What the model makes of the players both sides know, position by position, for the ones it has no line for.
  const known = new Map<string, { market: number; ratio: number }[]>(POOL_POSITIONS.map((pos) => [pos, []]));
  for (const id of ids) {
    const mkt = market[id] ?? 0, mdl = model.get(id);
    if (mkt > 0 && mdl != null) known.get(posOf(id)!)!.push({ market: mkt, ratio: mdl / mkt });
  }
  for (const list of known.values()) list.sort((a, b) => a.market - b.market);

  let held = 0;
  for (const id of ids) {
    if (boardIds.has(id)) continue;
    if (heldOut.has(id)) { held++; continue; }
    const pos = posOf(id)!;
    const info = players[id];
    const mkt = market[id] ?? 0;
    const mdl = model.get(id) ?? null;
    let blend: number, basis: PoolBasis;
    if (mdl != null && mkt > 0) { blend = share * mdl + (1 - share) * mkt; basis = "both"; }
    else if (mdl != null) { blend = share * mdl; basis = "model"; }
    else { blend = share * mkt * peerRatio(known.get(pos) ?? [], mkt) + (1 - share) * mkt; basis = "peers"; }
    const name = info?.full_name ?? id;
    rows.push({
      key: id, kind: "player", playerId: id, name, pos, team: info?.team ?? null, age: info?.age ?? null,
      market: mkt, model: mdl, own: null, blend: Math.round(blend), basis,
      gap: mdl != null ? mdl - mkt : null, adp: input.adp?.get(id) ?? null,
      rank: 0, posRank: 0, marketRank: null, modelRank: null, taken: isDrafted(id, name),
    });
  }

  let picks = 0, picksUnpriced = false;
  if (input.kind === "kickers" && input.picks) {
    const made = pickRows(input.picks);
    picks = made.length;
    picksUnpriced = made.length > 0 && made.every((r) => !(r.blend > 0));
    rows.push(...made);
  }

  // A pick ahead of a player at the same value (it is the scarcer of the two: only the next one can be had), an
  // earlier pick ahead of a later one, then the market's order and the name, so the order never depends on the input's.
  const kindOrder: Record<PoolRowKind, number> = { pick: 0, rookie: 1, player: 2 };
  rows.sort((a, b) => b.blend - a.blend || kindOrder[a.kind] - kindOrder[b.kind] || (a.pick?.n ?? 0) - (b.pick?.n ?? 0)
    || (a.board?.place ?? 0) - (b.board?.place ?? 0) || b.market - a.market || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const byPos: Record<string, number> = {};
  rows.forEach((r, i) => { r.rank = i + 1; byPos[r.pos] = (byPos[r.pos] ?? 0) + 1; r.posRank = byPos[r.pos]; });
  const rankBy = (value: (r: StartupPoolRow) => number | null, set: (r: StartupPoolRow, rank: number) => void) => {
    rows.filter((r) => (value(r) ?? 0) > 0)
      .sort((a, b) => value(b)! - value(a)! || a.rank - b.rank)
      .forEach((r, i) => set(r, i + 1));
  };
  rankBy((r) => r.market, (r, rank) => { r.marketRank = rank; });
  rankBy((r) => (r.kind === "pick" ? null : r.model), (r, rank) => { r.modelRank = rank; });

  const count = (basis: PoolBasis) => rows.filter((r) => r.basis === basis).length;
  return {
    kind: input.kind, rows, modelShare: share,
    counts: { both: count("both"), peers: count("peers"), model: count("model"), own: count("own"), picks, rookies, heldOut: held },
    picksUnpriced,
  };
}

/**
 * What can be taken now, best blend first: everything not taken, and of a kicker startup's picks only the one the
 * next kicker stands for (the later ones can't be had until it is gone).
 */
export function startupAvailable(pool: Pick<StartupPool, "rows">): StartupPoolRow[] {
  return pool.rows.filter((r) => !r.taken && (r.kind !== "pick" || r.pick?.next));
}

// ── The model's side ─────────────────────────────────────────

/**
 * The model's dynasty value of every player it has a next-season line for, in this league's lineup, size and scoring,
 * on the scale of the league's market values: the same read as Players → Model vs Market (hooks/useModelMarket.ts) and
 * the value engine (engine.ts: a player with no next-season line has no model value, not a value of nothing).
 * Empty when the league has no slot the model fills, or nothing can be put on the market's scale.
 */
export function startupModelValues(input: {
  /** The model's saves; `ros` empty outside the regular season (a January startup reads next season on). */
  ros: readonly RosRow[];
  next: readonly NextSeasonRow[];
  league: { roster_positions?: readonly string[] | null; scoring_settings?: Record<string, number> | null };
  teams: number;
  /** The league's market values (leagueValues): the scale. */
  marketDynasty: Readonly<Record<string, number>>;
  marketRedraft: Readonly<Record<string, number>>;
  model?: ModelValueModel | null;
}): Map<string, number> {
  const out = new Map<string, number>();
  const slots = modelLineupSlots(input.league.roster_positions ?? []);
  const scoring = input.league.scoring_settings;
  if (slots.length === 0 || !scoring || input.next.length === 0 || !(input.teams >= 2)) return out;
  const fitted = input.model === undefined ? MODEL_VALUE : input.model;
  const seasons = playerSeasons(input.ros, input.next, scoring, fitted);
  const result = modelValues({
    players: seasons, slots, teams: input.teams, marketDynasty: input.marketDynasty, marketRedraft: input.marketRedraft, model: fitted,
  });
  if (!(result.dynastyScale > 0)) return out;
  for (const p of seasons) {
    if (p.seasons.length === 0) continue;
    const v = result.values.get(p.id);
    if (v) out.set(p.id, v.dynasty);
  }
  return out;
}

// ── The user's board, for a startup that takes the class ─────

/**
 * The user's ranked board rookies as a startup values them: each at the user's Pick Values for the pick of his place.
 * `rows` is the board in the league's order when `places` has it (leagueBoard.ts draftBoardLeagueRows), else in the
 * board's own order, where a ranked row's place is its position in the list. Unranked prospects are left to the
 * pool's read of any other player.
 */
export function startupBoardRookies<T extends { name: string; position: string; overall_rank: number | null; sleeper_id?: string | null; draft_team?: string | null }>(
  rows: readonly T[],
  places: ReadonlyMap<T, Pick<LeaguePlace, "place" | "ovr">> | null,
  curve: PickCurve | null,
): StartupRookie[] {
  if (!curve) return [];
  const out: StartupRookie[] = [];
  let seen = 0;
  for (const row of rows) {
    if (row.overall_rank == null) continue;
    seen++;
    const at = places?.get(row);
    const place = at?.place ?? seen;
    out.push({
      playerId: row.sleeper_id ? String(row.sleeper_id) : null, name: row.name, pos: row.position, team: row.draft_team ?? null,
      place, ovr: at?.ovr ?? seen, value: Math.round(curveValueAt(curve, place)),
    });
  }
  return out.sort((a, b) => a.place - b.place);
}

// ── Sleeper's ADP ────────────────────────────────────────────

/** The dynasty ADP columns of Sleeper's list (the projections endpoint). Its plain `adp_dynasty` is empty (999 for
 *  every player, 12/10), so a one-QB league reads the column of its catch scoring. */
export type SleeperAdpKey = "adp_dynasty_2qb" | "adp_dynasty_ppr" | "adp_dynasty_half_ppr" | "adp_dynasty_std";

/** Sleeper writes 999 for "no ADP". */
const NO_ADP = 999;

/** Which of Sleeper's dynasty ADP columns a league reads: Superflex or two QBs → 2QB; else by its points a catch. */
export function startupAdpKey(league: { roster_positions?: string[] | null; scoring_settings?: Record<string, number> | null } | null | undefined): SleeperAdpKey {
  if (getLeagueNumQbs(league) >= 2) return "adp_dynasty_2qb";
  const rec = Number(league?.scoring_settings?.rec ?? 1);
  return rec >= 0.75 ? "adp_dynasty_ppr" : rec >= 0.25 ? "adp_dynasty_half_ppr" : "adp_dynasty_std";
}

/** Sleeper's ADP by Sleeper id for one column: only the players it has one for. */
export function sleeperAdpMap(entries: readonly unknown[], key: SleeperAdpKey): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of entries) {
    const e = (raw ?? {}) as { player_id?: string | number; stats?: Partial<Record<SleeperAdpKey, unknown>> | null };
    const adp = e.stats?.[key];
    if (e.player_id == null || typeof adp !== "number" || !Number.isFinite(adp) || adp <= 0 || adp >= NO_ADP) continue;
    out.set(String(e.player_id), adp);
  }
  return out;
}
