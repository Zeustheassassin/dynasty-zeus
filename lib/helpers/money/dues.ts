// ============================================================
// League dues: who has paid, and who owes what (site revamp R11). Pure.
// ============================================================
// Payments live in league_payments (migration 128): one row per league
// (chain id), season and owner, the account's own dues under the owner id
// "me". They replace the paid_<year> columns of league_management and
// commissioner_payments, which are still read when the table isn't there yet
// (paidBookFromLegacy).
//
// What an owner owes in a league, by the league's own rules (the Management
// screen's switches):
//
//   the season in play        always
//   the season after          when the league collects a year ahead
//                             (year_in_advance)
//   a later season            when their own 1st- or 2nd-round pick of that
//                             season sits on another roster and the league
//                             makes an owner pay for the season of a pick they
//                             trade (picks_traded). The user (M-1): "X traded
//                             their 2029 2nd Round Pick, they owe dues on
//                             2029"; (G-3) "when someone trades a first or 2nd
//                             in my league in years they haven't paid for I
//                             make them pay for it".
//
// A season is owed until it is marked paid. Only the four seasons the
// Management screen tracks count (getPaymentYears): Sleeper trades picks three
// seasons out, so nothing further ahead can be owed (M-4).
//
// "Their own pick sits on another roster" is read from Sleeper's traded
// picks as they stand now: a pick traded away and got back is not owed for,
// and an acquired pick traded on is not either (the owner still holds their
// own for that season).
// ============================================================
import { rehomeLeagueRows, type LeagueChainIndex } from "../../leagueChain";
import type { SleeperRoster, SleeperTradedPick } from "../../types";

/** The owner id the account's own dues are stored under, in every league. */
export const SELF_OWNER = "me";

/** Trading an own pick in rounds 1 to this makes its season's dues owed (the user: "a first or 2nd"). */
export const PICK_DUES_ROUNDS = 2;

// ── Who has paid ─────────────────────────────────────────────

/** league (as it is now) → owner key (a Sleeper user id, or SELF_OWNER) → season → paid. */
export type PaidBook = Record<string, Record<string, Record<number, boolean>>>;

export interface PaymentRow {
  chain_id: string;
  season: number;
  owner_id: string;
  paid: boolean;
  updated_at?: string | null;
}

/** The league a payment row belongs to now: its chain id is the league's first season, one of the chain's
 *  members. A row of a league that isn't in the user's list keeps its own id (it is shown nowhere). */
export function leagueOfChain(index: LeagueChainIndex, chainId: string): string {
  return index.currentOf.get(chainId) ?? chainId;
}

/** The paid book from league_payments rows. Two rows for one league, owner and season (possible only when a row
 *  was copied in under a later season's id) resolve to the one saved last. */
export function paidBookFromRows(rows: readonly PaymentRow[], index: LeagueChainIndex): PaidBook {
  const book: PaidBook = {};
  const savedAt = new Map<string, number>();
  for (const row of rows) {
    const season = Number(row.season);
    if (!row.chain_id || !row.owner_id || !Number.isInteger(season)) continue;
    const leagueId = leagueOfChain(index, String(row.chain_id));
    const cell = `${leagueId}|${row.owner_id}|${season}`;
    const at = row.updated_at ? Date.parse(row.updated_at) || 0 : 0;
    const seen = savedAt.get(cell);
    if (seen != null && seen > at) continue;
    savedAt.set(cell, at);
    ((book[leagueId] ??= {})[String(row.owner_id)] ??= {})[season] = row.paid === true;
  }
  return book;
}

/** A row of league_management or commissioner_payments as saved: a league id and its paid_<year> columns. */
export type LegacyPaidRow = Record<string, unknown>;

function legacySeasons(row: LegacyPaidRow): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!k.startsWith("paid_")) continue;
    const season = Number(k.slice(5));
    if (Number.isInteger(season)) out[season] = v === true;
  }
  return out;
}

/**
 * The paid book from the old columns, for an account whose league_payments table isn't there yet. Rows are read
 * through the league chain as they always were (the newest season's row wins); the account's own row in a league
 * it runs is its league row.
 */
export function paidBookFromLegacy(
  mgmtRows: readonly LegacyPaidRow[],
  commRows: readonly LegacyPaidRow[],
  index: LeagueChainIndex,
  mySleeperId: string | null,
): PaidBook {
  const book: PaidBook = {};
  for (const row of rehomeLeagueRows(commRows, index, { oldestFirst: true })) {
    const owner = String(row.owner_id ?? "");
    if (!owner || owner === mySleeperId) continue;
    (book[String(row.league_id)] ??= {})[owner] = legacySeasons(row);
  }
  for (const row of rehomeLeagueRows(mgmtRows, index, { oldestFirst: true })) {
    (book[String(row.league_id)] ??= {})[SELF_OWNER] = legacySeasons(row);
  }
  return book;
}

/** A league's seasons as the screens still read them on a management row: { paid_2026: true, … }. */
export function paidFields(seasons: Record<number, boolean> | undefined): Record<`paid_${number}`, boolean> {
  const out: Record<`paid_${number}`, boolean> = {};
  for (const [season, paid] of Object.entries(seasons ?? {})) out[`paid_${Number(season)}`] = paid === true;
  return out;
}

/** The key an owner's payments are kept under: the account's own Sleeper id reads as SELF_OWNER. */
export function ownerKey(ownerId: string, mySleeperId: string | null | undefined): string {
  return ownerId === SELF_OWNER || (!!mySleeperId && ownerId === mySleeperId) ? SELF_OWNER : ownerId;
}

// ── What is owed ─────────────────────────────────────────────

export interface DuesRules {
  /** The league collects the season after the one in play too. */
  yearInAdvance: boolean;
  /** Trading an own 1st or 2nd means paying that pick's season. */
  pickRule: boolean;
}

export type DueReason =
  | { kind: "season" }
  | { kind: "ahead" }
  | { kind: "pick"; round: number; to: number };

export interface DueSeason {
  season: number;
  why: DueReason[];
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th"];
export const roundName = (round: number) => ORDINAL[round] ?? `round ${round}`;

/** Each roster's own early-round picks that sit on another roster, for seasons after the league's. */
export function tradedOwnPicks(
  tradedPicks: readonly SleeperTradedPick[] | null | undefined,
  leagueSeason: number,
  rounds: number = PICK_DUES_ROUNDS,
): Map<number, { season: number; round: number; to: number }[]> {
  const out = new Map<number, { season: number; round: number; to: number }[]>();
  const seen = new Set<string>();
  for (const pick of tradedPicks ?? []) {
    const season = Number(pick.season);
    const round = Number(pick.round);
    const from = Number(pick.roster_id);
    const to = Number(pick.owner_id);
    if (!Number.isInteger(season) || !Number.isInteger(round) || !Number.isInteger(from) || !Number.isInteger(to)) continue;
    if (season <= leagueSeason || round < 1 || round > rounds || from === to) continue;
    const key = `${from}|${season}|${round}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = out.get(from) ?? [];
    list.push({ season, round, to });
    out.set(from, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.season - b.season || a.round - b.round);
  return out;
}

/** The seasons an owner has to have paid, soonest first, each with why. Seasons outside `window` don't count. */
export function dueSeasons(input: {
  leagueSeason: number;
  rules: DuesRules;
  /** The owner's own picks that sit on another roster (tradedOwnPicks). */
  traded?: readonly { season: number; round: number; to: number }[];
  /** The seasons the Management screen tracks (getPaymentYears). */
  window: readonly number[];
}): DueSeason[] {
  const { leagueSeason, rules, window } = input;
  const tracked = new Set(window);
  const bySeason = new Map<number, DueReason[]>();
  const add = (season: number, why: DueReason) => {
    if (!tracked.has(season)) return;
    const list = bySeason.get(season) ?? [];
    list.push(why);
    bySeason.set(season, list);
  };
  if (Number.isInteger(leagueSeason)) {
    add(leagueSeason, { kind: "season" });
    if (rules.yearInAdvance) add(leagueSeason + 1, { kind: "ahead" });
  }
  if (rules.pickRule) for (const p of input.traded ?? []) add(p.season, { kind: "pick", round: p.round, to: p.to });
  return [...bySeason.entries()].sort((a, b) => a[0] - b[0]).map(([season, why]) => ({ season, why }));
}

/** The due seasons not marked paid. */
export function owedSeasons(due: readonly DueSeason[], paid: Record<number, boolean> | undefined): DueSeason[] {
  return due.filter((d) => paid?.[d.season] !== true);
}

export interface OwnerDues {
  rosterId: number;
  /** The key the owner's payments are kept under (SELF_OWNER for the account's own team). */
  key: string;
  name: string;
  mine: boolean;
  due: DueSeason[];
  owed: DueSeason[];
  /** Tracked seasons marked paid. */
  paid: number[];
}

const isMine = (r: Pick<SleeperRoster, "owner_id" | "co_owners">, userId: string | null | undefined) =>
  !!userId && (r.owner_id === userId || (r.co_owners ?? []).includes(userId));

/**
 * Every team's dues in one league, in roster order. A team with no owner is left out (nobody to collect from).
 * `paid` is the league's slice of the paid book.
 */
export function leagueOwnerDues(input: {
  leagueSeason: number;
  rosters: readonly SleeperRoster[];
  tradedPicks?: readonly SleeperTradedPick[] | null;
  /** Owner's Sleeper id → display name. */
  names: Record<string, string>;
  rules: DuesRules;
  paid: Record<string, Record<number, boolean>> | undefined;
  window: readonly number[];
  myUserId: string | null | undefined;
}): OwnerDues[] {
  const traded = tradedOwnPicks(input.tradedPicks, input.leagueSeason);
  const out: OwnerDues[] = [];
  for (const roster of [...input.rosters].sort((a, b) => Number(a.roster_id) - Number(b.roster_id))) {
    if (!roster.owner_id) continue;
    const mine = isMine(roster, input.myUserId);
    const key = mine ? SELF_OWNER : String(roster.owner_id);
    const rosterId = Number(roster.roster_id);
    const due = dueSeasons({ leagueSeason: input.leagueSeason, rules: input.rules, traded: traded.get(rosterId), window: input.window });
    const paidSeasons = input.paid?.[key];
    out.push({
      rosterId, key, mine,
      name: input.names[String(roster.owner_id)] || `Team ${rosterId}`,
      due,
      owed: owedSeasons(due, paidSeasons),
      paid: input.window.filter((y) => paidSeasons?.[y] === true),
    });
  }
  return out;
}

// ── How it reads ─────────────────────────────────────────────

/** "2027" / "2027 and 2028" / "2027, 2028 and 2029". */
export function seasonWords(seasons: readonly number[]): string {
  if (seasons.length <= 1) return seasons.join("");
  return `${seasons.slice(0, -1).join(", ")} and ${seasons[seasons.length - 1]}`;
}

/** Why one season is due, as a short clause: "the season in play", "a year ahead", "traded their 2029 2nd". */
export function dueReasonText(d: DueSeason, whose: "their" | "your" = "their"): string {
  const parts: string[] = [];
  if (d.why.some((w) => w.kind === "season")) parts.push("the season in play");
  if (d.why.some((w) => w.kind === "ahead")) parts.push("paid a year ahead here");
  const picks = d.why.filter((w): w is Extract<DueReason, { kind: "pick" }> => w.kind === "pick");
  if (picks.length) parts.push(`traded ${whose} ${d.season} ${picks.map((p) => roundName(p.round)).join(" and ")}`);
  return parts.join(", ");
}

/**
 * One line per owed season that a traded pick caused, the way the user asked to read it (M-1):
 * "Sam traded their 2029 2nd-round pick: owes 2029 dues".
 */
export function pickDuesLines(owner: Pick<OwnerDues, "name" | "mine" | "owed">): string[] {
  const lines: string[] = [];
  for (const d of owner.owed) {
    const picks = d.why.filter((w): w is Extract<DueReason, { kind: "pick" }> => w.kind === "pick");
    if (!picks.length) continue;
    const rounds = picks.map((p) => roundName(p.round)).join(" and ");
    lines.push(owner.mine
      ? `You traded your ${d.season} ${rounds}-round pick${picks.length > 1 ? "s" : ""}: you owe ${d.season} dues`
      : `${owner.name} traded their ${d.season} ${rounds}-round pick${picks.length > 1 ? "s" : ""}: owes ${d.season} dues`);
  }
  return lines;
}

/** An owner's dues in a few words: "Owes 2027 and 2029" / "Paid through 2028" / "Paid 2026" / "Nothing due". */
export function duesSummary(owner: Pick<OwnerDues, "due" | "owed" | "paid">): { owes: boolean; text: string } {
  if (owner.owed.length) return { owes: true, text: `Owes ${seasonWords(owner.owed.map((d) => d.season))}` };
  if (!owner.paid.length) return { owes: false, text: "Nothing due" };
  const first = owner.due[0]?.season ?? owner.paid[0];
  let through = owner.paid.includes(first) ? first : owner.paid[0];
  for (const y of owner.paid) if (y === through + 1) through = y;
  return { owes: false, text: through > first ? `Paid through ${through}` : `Paid ${through}` };
}
