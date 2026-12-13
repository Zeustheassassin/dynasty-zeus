// ============================================================
// A practice rookie draft (practice draft plan P3, 2026-12-12). Pure.
// ============================================================
// The user, 12/12: "add the practice mock drafts idea i love it and it will
// help me see exactlly how the entire system will work and if it works as
// effectivly as a i hope it will."
//
// P1 and P2 are the practice startup (practiceDraft.ts, on the Startup Board).
// This is the practice rookie draft, on the Live Draft Board: the selected
// league's own picks of the class and who holds them, in Sleeper's order when
// it is set and the app's projected order when it isn't, with every other team
// played by the model the board already predicts with (draftPrediction.ts).
//
// A pick of the room. The board's prediction is the top of a score:
//
//   −5.6 × ln(market place + 1) + weight × the manager's share
//
// (the market's order, and how often this manager took the player in his other
// rookie drafts of the class). The top of that score is a good prediction and
// a poor room. Drawn from as it stands it was measured 12/12 on the user's 108
// finished 2026 rookie drafts (5,124 picks, each read on the market the other
// 107 give it): after round 1 it is too sure of the top name (it says the best
// left goes 35% and 37% of the time in rounds 2 and 3; he went 28% and 23%)
// and it reaches too deep (it puts 12% of round 3's picks past the 12th left;
// real rooms made 6% there). The score reads a player by his place in the
// whole market, so one who has slid past his place looks like a near-certain
// pick, and real rooms keep passing on him.
//
// So a practice room draws by a shape of its own, fitted on those drafts
// (models/practiceRookieRoom.json, written by
// scripts/model/practice-rookie-check.ts --write):
//
//   left × ln(n) + [round 1] round1 × ln(n) + depth × n ÷ pick
//     + [n = 1] top + weight × share
//
// where n is the player's place among those LEFT on the market (1 = the best
// left), pick is the pick number (twelve places down the list at pick 36 is as
// far a reach as four at pick 12: rooms spread out as a draft goes on), top
// takes a little off the best left himself (ln(n) alone gives him too much
// over the second and third), and the last term is the board's own with the
// board's weights (fitted freely beside the new shape they come out 7.2 and
// 4.3 against the shipped 7.9 and 4.7, so they are kept). Held out, a pick's
// average log chance is −2.22 against −2.48 for the board's score. The best
// left goes 6 times in 10 in round 1, about 1 in 4 in round 2 and 1 in 5
// after, as in his real rooms; a manager's own guys go to him more often; and
// no two practices run the same. With nothing from a manager's other drafts
// the room's likeliest pick is the board's predicted one: the best left.
//
// How far the room strays (PracticeVariance, the same three as the startup's):
//
//   real    the fitted score as it is. The default.
//   tight   the user's numbers as a hard limit (12/12: "top 3 rounds
//           difference of 3 then 4-6 difference of 4"): a pick is one of the
//           top 3 left in rounds 1 to 3, the top 4 in rounds 4 to 6, by the
//           same chances.
//   loose   the market pulls less (LOOSE_PULL). Chosen, not measured.
//
// The check (scripts/model/practice-rookie-check.ts): each of the user's
// finished rookie drafts of the last class is played forward from pick 1 on
// its own market, by a room fitted without it, and compared with what the
// real room did.
//
// Seeded as the startup practice is: the draw for pick N reads only the seed
// and N, so a practice is a function of its setup, the market it was begun on
// and his own picks.
//
// Nothing here reads the network, the clock or storage. A practice's draft id
// starts with PRACTICE_PREFIX: whatever saves or sends anything about a draft
// must refuse one (isPracticeDraftId; P4).
// ============================================================

import type { AugmentedPick, RookieBoardPlayer, SleeperDraft, SleeperDraftPick, SleeperRoster } from "../types";
import {
  OWNER_PICK_WEIGHT, OWNER_PICK_WEIGHT_ROUND1, marketOrder, ownerTookShare, pickScore, type MarketOrderInput, type OwnerPickSignal,
} from "./draftPrediction";
import { normalizeRookieName } from "./formatting";
import { draftStage, isStartupDraft, slotLabel, slotRosters, type ListedDraft } from "./myDrafts";
import { MAX_SUPPORTED_ROUNDS, isSnakeDraft } from "./picks";
import roomJson from "./models/practiceRookieRoom.json";
import { LOOSE_PULL, PRACTICE_PREFIX, PRACTICE_VARIANCES, pickSeed, tightTop, type PracticeVariance } from "./practiceDraft";
import { mulberry32 } from "./startupRoom";

// ── The market a practice room drafts from ───────────────────

/** One rookie of the room's market. A practice keeps the market as it stood when it was begun. */
export interface RookiePracticePlayer {
  /** His Sleeper id, else `name:` and his normalized name: the key every pick names him by. */
  key: string;
  player_id: string | null;
  name: string;
  position: string;
  team: string;
  adp: number;
  fcValue: number;
}

export const rookiePracticeKey = (r: Pick<RookieBoardPlayer, "player_id" | "name">): string =>
  r.player_id ? String(r.player_id) : `name:${normalizeRookieName(r.name)}`;

const ROOKIE_POSITIONS: ReadonlySet<string> = new Set(["QB", "RB", "WR", "TE"]);

/** The market's order (draftPrediction.ts marketOrder) as the room's pool: place 1 first, each rookie once. */
export function rookiePracticePool(market: readonly RookieBoardPlayer[]): RookiePracticePlayer[] {
  const seen = new Set<string>();
  const out: RookiePracticePlayer[] = [];
  for (const r of market) {
    if (!r.name || !ROOKIE_POSITIONS.has(r.position)) continue;
    const key = rookiePracticeKey(r);
    const nameKey = `name:${normalizeRookieName(r.name)}`;
    if (seen.has(key) || seen.has(nameKey)) continue;
    seen.add(key);
    seen.add(nameKey);
    out.push({
      key, player_id: r.player_id ? String(r.player_id) : null, name: r.name, position: r.position, team: r.team || "",
      adp: typeof r.adp === "number" && Number.isFinite(r.adp) ? r.adp : Number.MAX_SAFE_INTEGER, fcValue: Number(r.fcValue) || 0,
    });
  }
  return out;
}

/**
 * The order a practice room drafts in: the rookies the market reads at all (a value, an ADP, or a consensus pick) in
 * the market's order (marketOrder), then the rest by name. marketOrder alone leaves the unread in the pool's own
 * order, which is the user's board, and a room never drafts off his board. `read` counts the first group.
 */
export function rookiePracticeMarketOrder(pool: readonly RookieBoardPlayer[], input: MarketOrderInput): { market: RookieBoardPlayer[]; read: number } {
  const isRead = (r: RookieBoardPlayer): boolean =>
    input.valueOf(r) > 0 || (typeof r.adp === "number" && r.adp < 9999) || (input.consensusActive && input.consensusPickOf(r) !== undefined);
  const read = marketOrder(pool.filter(isRead), input);
  const rest = pool.filter((r) => !isRead(r)).sort((a, b) => a.name.localeCompare(b.name));
  return { market: [...read, ...rest], read: read.length };
}

/** The pool as the board's market reads it. */
export const rookiePracticeMarket = (pool: readonly RookiePracticePlayer[]): RookieBoardPlayer[] =>
  pool.map((p) => ({ player_id: p.player_id, name: p.name, position: p.position, team: p.team, adp: p.adp, fcValue: p.fcValue }));

/** The pool's key for one of the board's rookies (by Sleeper id, else by name), or null when he isn't in it. */
export function rookiePracticeKeyIn(pool: readonly RookiePracticePlayer[], r: Pick<RookieBoardPlayer, "player_id" | "name">): string | null {
  if (r.player_id) {
    const byId = pool.find((p) => p.player_id === String(r.player_id));
    if (byId) return byId.key;
  }
  const name = normalizeRookieName(r.name);
  return name ? pool.find((p) => normalizeRookieName(p.name) === name)?.key ?? null : null;
}

// ── The order ────────────────────────────────────────────────

/** One pick of the practice, in pick order. */
export interface RookiePracticeSlot {
  pickNo: number;
  round: number;
  /** "2.05": round and place in the round, the board's cell. */
  slot: string;
  /** The roster holding it (after trades). */
  rosterId: number;
  /** The roster it came from; null for a kicker pick, which came from no team. */
  fromRosterId: number | null;
}

/** Where the order came from: Sleeper's own, the app's projected finish, the standings, or the league's kicker picks. */
export type RookieOrderSource = "set" | "projected" | "standings" | "kickers";
export type RookieDraftType = "linear" | "snake";

/** What a practice of a league's next rookie draft would be, before the user's choices. */
export interface RookiePracticePlan {
  /** The class: the season of the picks. */
  season: string;
  teams: number;
  rounds: number;
  /** Linear or snake, and whether Sleeper's own draft says so (else the league's last rookie draft, else linear). */
  type: RookieDraftType;
  typeSet: boolean;
  orderSource: RookieOrderSource;
  /** Round 1's order before trades: board column 1 first. For kicker picks, who holds each pick of round 1. */
  columns: number[];
  /** Picks that have changed hands: `round|the roster it came from` → the roster holding it. */
  owners: Record<string, number>;
  /** The league's kicker picks as the whole order (null: a league of ordinary picks). */
  kickerOrder: RookiePracticeSlot[] | null;
  myRosterId: number;
  /** The user's board column (null with kicker picks: there are no columns to move between). */
  mySeat: number | null;
}

export type RookiePracticePlanResult = { ok: true; plan: RookiePracticePlan } | { ok: false; why: string };

export interface RookiePracticePlanInput {
  /** The league's picks as the app holds them (allPicks): the earliest season's are the next rookie draft's. */
  picks: readonly Pick<AugmentedPick, "season" | "round" | "roster_id" | "owner_id" | "slot" | "kicker">[];
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners">[];
  myRosterId: number | null;
  /** The class the user's board is on (useDraftBoardClass): a practice drafts that class or none. */
  boardClass: number | null;
  /** The league's drafts the app holds (any season; a startup is skipped). The class's own, when listed and not yet
   *  started, gives the order, rounds and type; one that has started or finished means there is nothing to practice;
   *  an earlier one's type and rounds stand in until the class's own is listed. */
  drafts?: readonly (ListedDraft | null | undefined)[];
  /** The league's `settings.draft_rounds`. */
  leagueDraftRounds?: number | null;
  /** Where the app projects a roster to pick in round 1 (1 = first); null when it has no read. */
  projectedSlot?: (rosterId: number) => number | null;
  /** The standings as a fallback: a lower number picks earlier (the worst team first); null when unknown. */
  standingRank?: (rosterId: number) => number | null;
}

const rookieRounds = (raw: unknown): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_SUPPORTED_ROUNDS ? n : 0;
};

/** What a practice of the league's next rookie draft would be, or why there is none to practice. */
export function rookiePracticePlan(input: RookiePracticePlanInput): RookiePracticePlanResult {
  const rosterIds = input.rosters.map((r) => Number(r.roster_id));
  const teams = rosterIds.length;
  if (teams < 2 || !input.picks.length) return { ok: false, why: "This league's picks haven't loaded yet." };
  if (input.myRosterId == null || !rosterIds.includes(input.myRosterId)) {
    return { ok: false, why: "You have no team in this league, so there is no seat to practice from." };
  }
  const season = [...new Set(input.picks.map((p) => String(p.season)))].sort()[0];
  if (input.boardClass != null && Number(season) !== input.boardClass) {
    return {
      ok: false,
      why: Number(season) > input.boardClass
        ? `This league's ${input.boardClass} rookie draft is done. Its next one is the ${season} class, and a practice needs your board on that class (it turns at Week 1).`
        : `This league still lists picks of the ${season} class, and your board has moved on to ${input.boardClass}.`,
    };
  }
  const ofClass = input.picks.filter((p) => String(p.season) === season);
  const base = { season, teams, myRosterId: input.myRosterId };
  const drafts = (input.drafts ?? []).filter((d): d is ListedDraft => !!d && !isStartupDraft(d));
  const own = drafts.filter((d) => String(d.season) === season);
  if (own.some((d) => draftStage(d.status) === "live")) return { ok: false, why: `This league's ${season} rookie draft is under way: the board follows it.` };
  if (own.some((d) => draftStage(d.status) === "done")) return { ok: false, why: `This league's ${season} rookie draft is done.` };

  // Kicker picks (startup draft plan S3): each stands for an exact place and is held by whoever holds the kicker.
  if (ofClass.some((p) => p.kicker)) {
    const order: RookiePracticeSlot[] = [];
    for (let round = 1; round <= MAX_SUPPORTED_ROUNDS; round++) {
      const row = new Map<number, number>();
      for (const p of ofClass) {
        const m = /^(\d+)\.(\d+)$/.exec(String(p.slot ?? ""));
        if (m && Number(m[1]) === round && p.owner_id != null) row.set(Number(m[2]), Number(p.owner_id));
      }
      if (row.size !== teams || !Array.from({ length: teams }, (_, i) => i + 1).every((k) => row.has(k))) break;
      for (let k = 1; k <= teams; k++) {
        order.push({ pickNo: (round - 1) * teams + k, round, slot: slotLabel(round, k), rosterId: row.get(k)!, fromRosterId: null });
      }
    }
    if (!order.length) {
      return { ok: false, why: "This league's rookie picks are still being taken as kickers in its startup: a practice needs a whole round of them." };
    }
    return {
      ok: true,
      plan: {
        ...base, rounds: order.length / teams, type: "linear", typeSet: true, orderSource: "kickers",
        columns: order.slice(0, teams).map((o) => o.rosterId), owners: {}, kickerOrder: order, mySeat: null,
      },
    };
  }

  const real = own[0] ?? null;
  const last = drafts.filter((d) => Number(d.season) < Number(season)).sort((a, b) => Number(b.season) - Number(a.season))[0] ?? null;
  // How long: the class's own draft, the league's setting, the rounds the league holds picks of, its last draft's.
  const rounds = rookieRounds(real?.settings?.rounds ?? real?.rounds) || rookieRounds(input.leagueDraftRounds)
    || rookieRounds(Math.max(0, ...ofClass.map((p) => Number(p.round) || 0)))
    || rookieRounds(last?.settings?.rounds ?? last?.rounds) || 4;
  const typeFrom = real ?? last;
  const type: RookieDraftType = typeFrom && isSnakeDraft(typeFrom as Parameters<typeof isSnakeDraft>[0]) ? "snake" : "linear";

  let columns: number[] | null = null;
  let orderSource: RookieOrderSource = "set";
  if (real) {
    const bySlot = slotRosters(real, input.rosters, teams);
    const set = Array.from({ length: teams }, (_, i) => bySlot.get(i + 1));
    if (set.every((rid) => rid != null && rosterIds.includes(rid)) && new Set(set).size === teams) columns = set as number[];
  }
  if (!columns) {
    const projected = rosterIds.map((rid) => input.projectedSlot?.(rid) ?? null);
    const fromProjection = projected.every((s) => s != null && Number.isFinite(s));
    const rank = fromProjection ? (rid: number) => input.projectedSlot!(rid)! : (rid: number) => input.standingRank?.(rid) ?? Number.MAX_SAFE_INTEGER;
    orderSource = fromProjection ? "projected" : "standings";
    columns = [...rosterIds].sort((a, b) => rank(a) - rank(b) || a - b);
  }

  const owners: Record<string, number> = {};
  for (const p of ofClass) {
    if (p.owner_id != null && Number(p.owner_id) !== Number(p.roster_id)) owners[`${Number(p.round)}|${Number(p.roster_id)}`] = Number(p.owner_id);
  }
  return {
    ok: true,
    plan: { ...base, rounds, type, typeSet: !!real, orderSource, columns, owners, kickerOrder: null, mySeat: columns.indexOf(input.myRosterId) + 1 },
  };
}

/** Round 1's order with the user in board column `seat`, everyone else keeping the order they were in. */
export function rookieColumnsWithSeat(columns: readonly number[], myRosterId: number, seat: number): number[] {
  const at = Math.min(columns.length, Math.max(1, Math.round(seat)));
  const others = columns.filter((rid) => rid !== myRosterId);
  if (others.length === columns.length) return [...columns];
  return Array.from({ length: columns.length }, (_, i) => (i + 1 === at ? myRosterId : others.shift()!));
}

/** Every pick in order with who holds it. A snake runs the even rounds back; a trade follows the roster a pick came from. */
export function rookiePracticeOrder(
  plan: Pick<RookiePracticePlan, "teams" | "rounds" | "columns" | "owners" | "kickerOrder">, type: RookieDraftType,
): RookiePracticeSlot[] {
  if (plan.kickerOrder) return plan.kickerOrder.map((o) => ({ ...o }));
  const out: RookiePracticeSlot[] = [];
  for (let round = 1; round <= plan.rounds; round++) {
    for (let k = 1; k <= plan.teams; k++) {
      const column = type === "snake" && round % 2 === 0 ? plan.teams - k + 1 : k;
      const from = plan.columns[column - 1];
      out.push({ pickNo: (round - 1) * plan.teams + k, round, slot: slotLabel(round, k), rosterId: plan.owners[`${round}|${from}`] ?? from, fromRosterId: from });
    }
  }
  return out;
}

// ── A practice ───────────────────────────────────────────────

export interface RookiePracticeSetup {
  /** A new seed is a new room. */
  seed: number;
  leagueId: string;
  /** The class. */
  season: string;
  teams: number;
  rounds: number;
  type: RookieDraftType;
  orderSource: RookieOrderSource;
  /** Round 1's order as practiced (his seat applied): the board's columns. */
  columns: number[];
  /** Every pick in order with who holds it. */
  order: RookiePracticeSlot[];
  myRosterId: number;
  variance: PracticeVariance;
  /** When it was begun (the caller's clock). */
  startedAt: number;
}

export interface RookiePracticeChoice {
  seed: number;
  leagueId: string;
  /** His board column when the order isn't Sleeper's own (default: where the plan has him). */
  seat?: number | null;
  /** Linear or snake when Sleeper's draft doesn't say (default: the plan's). */
  type?: RookieDraftType;
  variance?: PracticeVariance;
  startedAt?: number;
}

export function rookiePracticeSetup(plan: RookiePracticePlan, choice: RookiePracticeChoice): RookiePracticeSetup {
  const movable = plan.orderSource !== "set" && plan.orderSource !== "kickers";
  const columns = movable && choice.seat != null ? rookieColumnsWithSeat(plan.columns, plan.myRosterId, choice.seat) : [...plan.columns];
  const type = plan.typeSet ? plan.type : choice.type ?? plan.type;
  return {
    seed: choice.seed >>> 0, leagueId: choice.leagueId, season: plan.season, teams: plan.teams, rounds: plan.rounds, type,
    orderSource: plan.orderSource, columns, order: rookiePracticeOrder({ ...plan, columns }, type), myRosterId: plan.myRosterId,
    variance: choice.variance ?? "real", startedAt: choice.startedAt ?? 0,
  };
}

/** One pick made: `picks[i]` of a practice is its (i + 1)th pick, always. */
export interface RookiePracticePick {
  pickNo: number;
  rosterId: number;
  /** The pool's key of who went. */
  key: string;
  by: "me" | "room";
  /** His place in the market's order (1 = its first); 0 when he was off it. */
  market: number;
  /** His place among those left on the market when he went. */
  place: number;
  /** The chance the model gave the room's pick (null for the user's own). */
  chance: number | null;
  /** The manager's other rookie drafts of the class when they had something to say: took him in `took` of `of`. */
  took?: { took: number; of: number } | null;
}

export interface RookiePracticeState {
  setup: RookiePracticeSetup;
  picks: RookiePracticePick[];
  /** The pool ran out before the last pick. */
  ended: boolean;
}

export const rookiePracticeStart = (setup: RookiePracticeSetup): RookiePracticeState => ({ setup, picks: [], ended: false });

export const ROOKIE_PRACTICE_PREFIX = `${PRACTICE_PREFIX}rookie-`;
export const rookiePracticeDraftId = (setup: Pick<RookiePracticeSetup, "leagueId" | "seed">): string =>
  `${ROOKIE_PRACTICE_PREFIX}${setup.leagueId}-${setup.seed}`;

export interface RookiePracticeClock {
  done: boolean;
  /** The pick on the clock (null: done). */
  pick: RookiePracticeSlot | null;
  /** It is the user's. */
  mine: boolean;
  /** The user's picks still to make, in order. */
  myPicks: RookiePracticeSlot[];
  /** Picks until his next one (0: on the clock; null: none left). */
  myNextIn: number | null;
  made: number;
  total: number;
}

export function rookiePracticeClock(state: RookiePracticeState): RookiePracticeClock {
  const { order, myRosterId } = state.setup;
  const made = state.picks.length;
  const done = state.ended || made >= order.length;
  const ahead = done ? [] : order.slice(made);
  const myPicks = ahead.filter((p) => p.rosterId === myRosterId);
  const pick = ahead[0] ?? null;
  return {
    done, pick, mine: !!pick && pick.rosterId === myRosterId, myPicks,
    myNextIn: pick && myPicks.length ? myPicks[0].pickNo - pick.pickNo : null, made, total: order.length,
  };
}

// ── One pick of the room ─────────────────────────────────────

/** How a practice room spreads a pick over the players left on the market (the header says why it isn't the board's
 *  score). A player's place among those left is n (1 = the market's best left). */
export interface RookieRoomModel {
  /** × ln(n). */
  left: number;
  /** × ln(n) more in round 1, where rooms follow the market closest. */
  round1: number;
  /** × n ÷ the pick number: what cuts the long reaches off, less sharply the deeper the draft is. */
  depth: number;
  /** Added for the best left himself (n = 1): ln(n) alone gives him a little too much over the second and third. */
  top: number;
  /** What it was fitted on. */
  fitted?: { at: string; season: number; drafts: number; picks: number };
}

export const ROOKIE_ROOM_MODEL = roomJson as RookieRoomModel;

/** How far down those left a pick is read: past it a chance is under one in a million. */
export const ROOKIE_ROOM_REACH = 120;

export interface RookieRoomOptions {
  /** The room's spread (default: the fitted one). */
  model?: RookieRoomModel | null;
  /** Roster → what its managers did in their other rookie drafts of the class (draftPrediction.ts ownerPickSignal). */
  signals?: ReadonlyMap<number, OwnerPickSignal> | null;
  /** Normalized name → Sleeper id, for a pool rookie with no id (draftPrediction.ts pickNameIds). */
  nameIds?: ReadonlyMap<string, string> | null;
}

/** One who can be taken at a pick, with the chance the room takes him. */
export interface RookieOdds {
  key: string;
  /** His place in the market's order. */
  market: number;
  /** His place among those left (1 = the market's best left). */
  place: number;
  chance: number;
  took: { took: number; of: number } | null;
}

const marketPull = (variance: PracticeVariance): number => (variance === "loose" ? LOOSE_PULL : 1);

/**
 * Everyone the room can take at this pick with his chance, the market's best left first. `gone` holds the keys already
 * taken. A chance is e^score over the sum of those the pick chooses among (the header has the score).
 */
export function rookieRoomOdds(
  pool: readonly RookiePracticePlayer[], gone: ReadonlySet<string>, at: Pick<RookiePracticeSlot, "pickNo" | "round" | "rosterId">,
  variance: PracticeVariance = "real", opts: RookieRoomOptions = {},
): RookieOdds[] {
  const { round } = at;
  const signal = opts.signals?.get(at.rosterId) ?? null;
  const model = opts.model ?? ROOKIE_ROOM_MODEL;
  const ownerWeight = round === 1 ? OWNER_PICK_WEIGHT_ROUND1 : OWNER_PICK_WEIGHT;
  const pull = marketPull(variance);
  const byLog = (model.left + (round === 1 ? model.round1 : 0)) * pull, byPlace = model.depth * pull / Math.max(1, at.pickNo);
  const limit = variance === "tight" ? tightTop(round) : ROOKIE_ROOM_REACH;
  const rows: { key: string; market: number; score: number; took: RookieOdds["took"] }[] = [];
  for (let i = 0; i < pool.length && rows.length < limit; i++) {
    const p = pool[i];
    if (gone.has(p.key)) continue;
    const id = p.player_id ?? opts.nameIds?.get(normalizeRookieName(p.name)) ?? null;
    const t = ownerTookShare(signal, id);
    const n = rows.length + 1;
    rows.push({
      key: p.key, market: i + 1,
      score: byLog * Math.log(n) + byPlace * n + (n === 1 ? model.top * pull : 0) + ownerWeight * t.share,
      took: signal && t.of + t.took > 0 ? { took: t.took, of: t.of } : null,
    });
  }
  if (!rows.length) return [];
  const top = Math.max(...rows.map((r) => r.score));
  const weights = rows.map((r) => Math.exp(r.score - top));
  const total = weights.reduce((s, w) => s + w, 0);
  return rows.map((r, j) => ({ key: r.key, market: r.market, place: j + 1, chance: weights[j] / total, took: r.took }));
}

/** The room's pick, drawn from its odds by the practice's seed and the pick number alone. Null: nobody is left. */
export function rookieRoomDraw(odds: readonly RookieOdds[], seed: number, pickNo: number): RookieOdds | null {
  if (!odds.length) return null;
  let x = mulberry32(pickSeed(seed, pickNo))();
  for (const o of odds) { x -= o.chance; if (x <= 0) return o; }
  return odds[odds.length - 1];
}

const goneOf = (state: RookiePracticeState): Set<string> => new Set(state.picks.map((p) => p.key));

/** The pick on the clock as the room would make it: everyone who can go, with his chance. Empty when done. */
export function rookiePracticeOdds(state: RookiePracticeState, pool: readonly RookiePracticePlayer[], opts: RookieRoomOptions = {}): RookieOdds[] {
  const clock = rookiePracticeClock(state);
  if (!clock.pick) return [];
  return rookieRoomOdds(pool, goneOf(state), clock.pick, state.setup.variance, opts);
}

export type RookiePracticeTakeResult = { ok: true; state: RookiePracticeState } | { ok: false; why: string };

/** The user's own pick: any rookie of the pool still there. */
export function rookiePracticeTake(state: RookiePracticeState, pool: readonly RookiePracticePlayer[], key: string): RookiePracticeTakeResult {
  const clock = rookiePracticeClock(state);
  if (clock.done || !clock.pick) return { ok: false, why: "The practice draft is over." };
  if (!clock.mine) return { ok: false, why: "It isn't your pick." };
  const at = pool.findIndex((p) => p.key === key);
  if (at < 0) return { ok: false, why: "He isn't in this practice's pool." };
  const gone = goneOf(state);
  if (gone.has(key)) return { ok: false, why: "He is already taken." };
  let place = 1;
  for (let i = 0; i < at; i++) if (!gone.has(pool[i].key)) place++;
  const pick: RookiePracticePick = { pickNo: clock.pick.pickNo, rosterId: state.setup.myRosterId, key, by: "me", market: at + 1, place, chance: null };
  return { ok: true, state: { ...state, picks: [...state.picks, pick] } };
}

export interface RookiePracticeRunOptions extends RookieRoomOptions {
  /** "one": the next pick, if it is the room's. "mine": every pick up to the user's next. "end": the rest of the
   *  draft (stopping at the user's pick unless the room plays his seat). */
  to: "one" | "mine" | "end";
  /** "room": the room makes the user's picks too. */
  seat?: "user" | "room";
}

/** Plays the room's picks forward. The state comes back as it was when the user is on the clock. */
export function rookiePracticeRun(state: RookiePracticeState, pool: readonly RookiePracticePlayer[], opts: RookiePracticeRunOptions): RookiePracticeState {
  const { setup } = state;
  if (state.ended || state.picks.length >= setup.order.length) return state;
  const picks = [...state.picks];
  const gone = goneOf(state);
  let ended = false;
  while (picks.length < setup.order.length) {
    const o = setup.order[picks.length];
    if (o.rosterId === setup.myRosterId && opts.seat !== "room") break;
    const c = rookieRoomDraw(rookieRoomOdds(pool, gone, o, setup.variance, opts), setup.seed, o.pickNo);
    if (!c) { ended = true; break; }
    gone.add(c.key);
    picks.push({ pickNo: o.pickNo, rosterId: o.rosterId, key: c.key, by: "room", market: c.market, place: c.place, chance: c.chance, took: c.took });
    if (opts.to === "one") break;
  }
  return picks.length === state.picks.length && !ended ? state : { ...state, picks, ended };
}

/** Steps back. "myLast": to the user's last pick, which is on the clock again (with none made, to the start). "one":
 *  the last pick alone. */
export function rookiePracticeBack(state: RookiePracticeState, to: "myLast" | "one"): RookiePracticeState {
  let keep = 0;
  if (to === "one") keep = Math.max(0, state.picks.length - 1);
  else for (let i = state.picks.length - 1; i >= 0; i--) if (state.picks[i].by === "me") { keep = i; break; }
  if (keep === state.picks.length && !state.ended) return state;
  return { ...state, picks: state.picks.slice(0, keep), ended: false };
}

/** The same practice from its first pick, with a new seed when one is given (a new room). */
export const rookiePracticeRestart = (state: RookiePracticeState, seed?: number): RookiePracticeState =>
  rookiePracticeStart(seed == null ? state.setup : { ...state.setup, seed: seed >>> 0 });

export type RookiePracticeMoveResult = { ok: true; state: RookiePracticeState } | { ok: false; why: string };

/** A pick still to be made moved to another team by hand (P4), as a trade of it would. Back and Start over keep it. */
export function rookiePracticeMovePick(state: RookiePracticeState, pickNo: number, toRosterId: number): RookiePracticeMoveResult {
  const { setup } = state;
  const at = setup.order.findIndex((o) => o.pickNo === pickNo);
  if (at < 0) return { ok: false, why: "That pick isn't in this practice." };
  const pick = setup.order[at];
  if (state.picks.some((p) => p.pickNo === pickNo)) return { ok: false, why: `Pick ${pick.slot} is made already: only a pick still to come can move.` };
  const teams = new Set([...setup.columns, ...setup.order.map((o) => o.rosterId), ...setup.order.flatMap((o) => (o.fromRosterId != null ? [o.fromRosterId] : []))]);
  if (!teams.has(toRosterId)) return { ok: false, why: "That team isn't in this practice." };
  if (pick.rosterId === toRosterId) return { ok: false, why: `That team holds pick ${pick.slot} already.` };
  const order = setup.order.map((o, i) => (i === at ? { ...o, rosterId: toRosterId } : o));
  return { ok: true, state: { ...state, setup: { ...setup, order } } };
}

/** Where the picks since his last one start: the index after his last pick (0 when he has made none). */
export function rookiePracticeSinceMine(picks: readonly Pick<RookiePracticePick, "by">[]): number {
  for (let i = picks.length - 1; i >= 0; i--) if (picks[i].by === "me") return i + 1;
  return 0;
}

/**
 * What the Live Draft Board would have predicted at each pick made, one pick ahead: the top of its own score
 * (draftPrediction.ts pickScore: the market's place, and the manager's other drafts) among those left at that moment.
 * `out[i]` is the pool key for `picks[i]`; null when nobody was left.
 */
export function rookieBoardPredictions(
  state: RookiePracticeState, pool: readonly RookiePracticePlayer[], opts: Pick<RookieRoomOptions, "signals" | "nameIds"> = {},
): (string | null)[] {
  const gone = new Set<string>();
  return state.picks.map((pick, i) => {
    const o = state.setup.order[i];
    const signal = o ? opts.signals?.get(o.rosterId) ?? null : null;
    let best: string | null = null, bestScore = -Infinity;
    for (let at = 0; at < pool.length; at++) {
      const p = pool[at];
      if (gone.has(p.key)) continue;
      const id = p.player_id ?? opts.nameIds?.get(normalizeRookieName(p.name)) ?? null;
      const score = pickScore(at + 1, ownerTookShare(signal, id).share, o?.round ?? 1);
      if (score > bestScore) { best = p.key; bestScore = score; }
      // With nothing from the manager's other drafts the best left is the top score: no need to read on.
      if (!signal) break;
    }
    gone.add(pick.key);
    return best;
  });
}

/** A kept practice still fits the league: the same class, size and seat, and every team in its order is in the league. */
export function rookiePracticeFits(
  setup: Pick<RookiePracticeSetup, "season" | "teams" | "myRosterId" | "order">,
  league: { season: string; rosterIds: readonly number[]; myRosterId: number | null },
): boolean {
  if (setup.season !== league.season || setup.teams !== league.rosterIds.length || setup.myRosterId !== league.myRosterId) return false;
  const ids = new Set(league.rosterIds);
  return setup.order.every((o) => ids.has(o.rosterId));
}

// ── As the Live Draft Board reads a draft ────────────────────

/** The practice as Sleeper's draft: drafting until its last pick is made. Its id starts with PRACTICE_PREFIX. */
export function rookiePracticeDraft(state: RookiePracticeState): SleeperDraft {
  const { setup } = state;
  const done = state.ended || state.picks.length >= setup.order.length;
  return {
    draft_id: rookiePracticeDraftId(setup), league_id: setup.leagueId, season: setup.season, season_type: "regular",
    status: done ? "complete" : "drafting", type: setup.type, sport: "nfl",
    created: setup.startedAt, updated: setup.startedAt, start_time: setup.startedAt, last_picked: setup.startedAt,
    rounds: setup.rounds, last_message_id: null,
    slot_to_roster_id: Object.fromEntries(setup.columns.map((rid, i) => [String(i + 1), rid])), draft_order: null,
    metadata: { name: "Practice rookie draft", scoring_type: "dynasty_2qb" },
    settings: { teams: setup.teams, rounds: setup.rounds, pick_timer: 0 } as SleeperDraft["settings"],
  };
}

/** The picks made as Sleeper lists a draft's. A rookie with no Sleeper id goes by his pool key (`name:` + his name),
 *  which is how the board marks a name-only rookie drafted. */
export function rookiePracticeSleeperPicks(state: RookiePracticeState, pool: readonly RookiePracticePlayer[], userId = ""): SleeperDraftPick[] {
  const { setup } = state;
  const draftId = rookiePracticeDraftId(setup);
  const playerOf = new Map(pool.map((p) => [p.key, p]));
  return state.picks.map((p, i): SleeperDraftPick => {
    const o = setup.order[i];
    const player = playerOf.get(p.key);
    const name = (player?.name ?? p.key).trim();
    const cut = name.indexOf(" ");
    return {
      pick_id: `${draftId}-${p.pickNo}`, draft_id: draftId, player_id: player?.player_id ?? p.key, picked_by: p.by === "me" ? userId : "",
      roster_id: p.rosterId, round: o?.round ?? Math.ceil(p.pickNo / setup.teams), draft_slot: ((p.pickNo - 1) % setup.teams) + 1, pick_no: p.pickNo,
      is_keeper: null,
      metadata: {
        first_name: cut < 0 ? name : name.slice(0, cut), last_name: cut < 0 ? "" : name.slice(cut + 1), position: player?.position ?? "",
        team: player?.team ?? "", years_exp: "0",
      },
    };
  });
}

/** The practice's picks as the board's grid reads a league's: every cell's slot and who holds it. */
export function rookiePracticeBoardPicks(setup: RookiePracticeSetup): AugmentedPick[] {
  return setup.order.map((o) => ({
    season: setup.season, round: o.round, roster_id: o.fromRosterId ?? o.rosterId, owner_id: o.rosterId,
    previous_owner_id: o.fromRosterId ?? o.rosterId, slot: o.slot,
  }));
}

// ── Kept in the browser ──────────────────────────────────────
// As the startup practice: localStorage only, one per league, with the market it was begun on, so the room drafts off
// the same order after a reload. The board's own numbers (his board, the league's order) are today's.

export const ROOKIE_PRACTICE_SESSION_VERSION = 1;

export interface RookiePracticeSession {
  v: typeof ROOKIE_PRACTICE_SESSION_VERSION;
  state: RookiePracticeState;
  /** The market's order when the practice was begun. */
  pool: RookiePracticePlayer[];
  /** When he last moved it (P4; absent on one kept before P4: its start stands in). */
  touchedAt?: number;
}

export const rookiePracticeSession = (state: RookiePracticeState, pool: readonly RookiePracticePlayer[], touchedAt?: number): RookiePracticeSession =>
  (touchedAt != null
    ? { v: ROOKIE_PRACTICE_SESSION_VERSION, state, pool: [...pool], touchedAt }
    : { v: ROOKIE_PRACTICE_SESSION_VERSION, state, pool: [...pool] });

/** A session read back from storage, or null when it isn't one (an older shape, another league, a broken write). */
export function readRookiePracticeSession(raw: unknown, leagueId: string | null): RookiePracticeSession | null {
  if (!raw || typeof raw !== "object" || !leagueId) return null;
  const s = raw as Partial<RookiePracticeSession>;
  const setup = s.state?.setup;
  if (s.v !== ROOKIE_PRACTICE_SESSION_VERSION || !setup || setup.leagueId !== leagueId) return null;
  if (!Number.isFinite(setup.seed) || !(setup.teams >= 2) || !(setup.rounds >= 1) || !Number.isFinite(setup.myRosterId)) return null;
  if (!Array.isArray(setup.order) || setup.order.length !== setup.teams * setup.rounds) return null;
  if (!Array.isArray(setup.columns) || setup.columns.length !== setup.teams) return null;
  if (setup.type !== "linear" && setup.type !== "snake") return null;
  if (!PRACTICE_VARIANCES.includes(setup.variance)) return null;
  if (!Array.isArray(s.state?.picks) || s.state.picks.length > setup.order.length || !Array.isArray(s.pool)) return null;
  return s as RookiePracticeSession;
}
