// ============================================================
// What an owner wants, and what he has put up (stage R8 of the 2026-12-02
// site revamp plan: owner asks + the trade block). Pure.
// ============================================================
// Entered by hand on the owner's panel of the League page (the user hears
// asks in the league chat; Sleeper's trade block is not in its public data),
// and read by the Trade Finder: an offer that GIVES him something he asked
// for, or ASKS him for something he put up, gets a set lift on its chance of
// a yes and so ranks higher. Nothing is hidden, no fairness rule is loosened,
// and he is not asked for more because he needs it (the user's OA-3, OA-4;
// the block is "just the owner stating that they are willing to sell": no
// discount and no premium, TB-4).
//
//   needs   one-tap asks (OA-1): a position at a level, flex fills, depth, a
//           bye-week quarterback, picks, injured players, youth, win-now vets.
//           A level is LEAGUE-WIDE (OA-2): in a 12-team league a WR2 is one of
//           receivers 13 to 24 by win-now value among the players rostered in
//           the league, not the owner's own second receiver.
//   asked   a piece of the user's he asked about (the older note, kept)
//   block   his pieces he has put up: the trade block (players and picks,
//           TB-3), a "will move" note, a player he offered the user
//
// How long they last: a need 45 days (a bye-week quarterback 10), or until he
// trades for or picks up a player who fits or comes close: asked for a WR2 and
// got a WR1 or a WR3 = filled (OA-5). The block until the league's trade
// deadline, or with none until the playoffs end (TB-5), and a piece leaves it
// when it leaves his roster. Needs follow the league through a renewal; the
// block does not (Sleeper wipes its own).
//
// The lift is a set number, not a fitted one (OA-10: "start with a set lift,
// save it with each offer, measure after about 50 answers"): 1.5 for a fitting
// ask, 1.5 for a block piece, both at once multiply, the chance capped at 90%.
// It is saved with the offer's prediction (`lift`, `fits`) for that measure.
// ============================================================

export const NEED_KEYS = [
  "QB1", "QB2", "QB3", "RB1", "RB2", "RB3", "WR1", "WR2", "WR3", "TE1",
  "FLEX_RB", "FLEX_WR", "FLEX_TE", "DEPTH", "BYE_QB", "PICKS", "INJURED", "YOUTH", "VETS",
] as const;
export type NeedKey = (typeof NEED_KEYS)[number];

export const NEED_LABEL: Readonly<Record<NeedKey, string>> = {
  QB1: "QB1", QB2: "QB2", QB3: "QB3", RB1: "RB1", RB2: "RB2", RB3: "RB3", WR1: "WR1", WR2: "WR2", WR3: "WR3", TE1: "TE1",
  FLEX_RB: "Flex fill RB", FLEX_WR: "Flex fill WR", FLEX_TE: "Flex fill TE", DEPTH: "Bench / flex depth", BYE_QB: "Bye-week QB",
  PICKS: "Picks", INJURED: "Injured players", YOUTH: "Youth", VETS: "Win-now vets",
};

export const isNeedKey = (key: string): key is NeedKey => (NEED_KEYS as readonly string[]).includes(key);

/** Days a need stays open with nothing closing it. */
export const NEED_DAYS = 45;
export const BYE_NEED_DAYS = 10;
export const needDays = (need: NeedKey): number => (need === "BYE_QB" ? BYE_NEED_DAYS : NEED_DAYS);

export const WANTS_MODEL = { askLift: 1.5, blockLift: 1.5, maxChance: 0.9, youthAge: 24, vetAge: 27 } as const;

/** A level at a position: tier 1 = the top `teams` at the position in the league, tier 2 the next `teams`, … */
interface TierRange { pos: string; from: number; to: number }
const range = (pos: string, from: number, to = from): TierRange => ({ pos, from, to });

/** The levels a need takes. A flex fill is "a backup that can start for them" (the user's OA-1): the level after the
 *  position's usual starters. */
const NEED_TIERS: Readonly<Partial<Record<NeedKey, readonly TierRange[]>>> = {
  QB1: [range("QB", 1)], QB2: [range("QB", 2)], QB3: [range("QB", 3)],
  RB1: [range("RB", 1)], RB2: [range("RB", 2)], RB3: [range("RB", 3)],
  WR1: [range("WR", 1)], WR2: [range("WR", 2)], WR3: [range("WR", 3)],
  TE1: [range("TE", 1)],
  FLEX_RB: [range("RB", 3, 4)], FLEX_WR: [range("WR", 4, 5)], FLEX_TE: [range("TE", 2)],
  DEPTH: [range("RB", 3, 4), range("WR", 4, 5), range("TE", 2)],
  BYE_QB: [range("QB", 2, 3)],
};

export interface PlayerTier { pos: string; tier: number; rank: number }

/** Every scored player's level at his position, league-wide: ranked by `score` (win-now value) among `playerIds`. */
export function leagueTiers(
  playerIds: Iterable<string>, positionOf: (id: string) => string | null | undefined, score: (id: string) => number, teams: number,
): Map<string, PlayerTier> {
  const size = Math.max(1, Math.round(teams));
  const byPos = new Map<string, Array<{ id: string; score: number }>>();
  for (const id of new Set(playerIds)) {
    const pos = positionOf(id), s = score(id);
    if (!pos || !(s > 0)) continue;
    if (!byPos.has(pos)) byPos.set(pos, []);
    byPos.get(pos)!.push({ id, score: s });
  }
  const out = new Map<string, PlayerTier>();
  for (const [pos, list] of byPos) {
    list.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    list.forEach((p, i) => out.set(p.id, { pos, tier: Math.ceil((i + 1) / size), rank: i + 1 }));
  }
  return out;
}

export interface WantsContext {
  tier: (playerId: string) => PlayerTier | null | undefined;
  age: (playerId: string) => number | null | undefined;
  injured: (playerId: string) => boolean;
}

/** One piece of an offer: a player's id, or a pick's key (`season-round-original roster`) with its label. */
export interface WantPiece { kind: "player" | "pick"; id: string; label?: string | null }

export interface OwnerWants {
  needs: readonly NeedKey[];
  /** Pieces of the user's he asked about: player ids, a pick's key or label. */
  asked: ReadonlySet<string>;
  /** Positions he asked for with no level (the older note). */
  positions: ReadonlySet<string>;
  /** His pieces he has put up: player ids and pick keys. */
  block: ReadonlySet<string>;
}

export const hasWants = (w: OwnerWants | null | undefined): w is OwnerWants =>
  !!w && (w.needs.length > 0 || w.asked.size > 0 || w.positions.size > 0 || w.block.size > 0);

const inRange = (t: PlayerTier, ranges: readonly TierRange[], slack = 0): boolean =>
  ranges.some((r) => r.pos === t.pos && t.tier >= r.from - slack && t.tier <= r.to + slack);

/** Does a piece he would get fit this need? */
export function needFits(need: NeedKey, piece: WantPiece, ctx: WantsContext): boolean {
  if (need === "PICKS") return piece.kind === "pick";
  if (piece.kind !== "player") return false;
  if (need === "INJURED") return ctx.injured(piece.id);
  const age = ctx.age(piece.id);
  if (need === "YOUTH") return age != null && age > 0 && age <= WANTS_MODEL.youthAge;
  const tier = ctx.tier(piece.id);
  if (need === "VETS") return age != null && age >= WANTS_MODEL.vetAge && !!tier && tier.tier <= 2;
  const ranges = NEED_TIERS[need];
  return !!ranges && !!tier && inRange(tier, ranges);
}

/** Has a need been filled by a player he got since (a trade or a pickup)? A level either side counts: asked for a
 *  WR2, got a WR1 or a WR3 = filled. Picks, injured players, youth and vets run their 45 days. */
export function needFilledBy(need: NeedKey, got: Iterable<string>, ctx: Pick<WantsContext, "tier">): boolean {
  const ranges = NEED_TIERS[need];
  if (!ranges) return false;
  for (const id of got) {
    const tier = ctx.tier(id);
    if (tier && inRange(tier, ranges, 1)) return true;
  }
  return false;
}

export interface WantsLift {
  /** What the chance of a yes is multiplied by. */
  lift: number;
  /** Why, for the card: "WR2", "asked about Puka Nacua", "on the block". */
  fits: string[];
}

/**
 * The lift on an offer of the user's to this owner: `gives` = what he would get, `asks` = what he would give up.
 * Null = nothing he said bears on the offer. `nameOf` words the reasons.
 */
export function wantsLift(
  wants: OwnerWants | null | undefined, gives: readonly WantPiece[], asks: readonly WantPiece[], ctx: WantsContext,
  nameOf: (piece: WantPiece) => string = (p) => p.label ?? p.id,
): WantsLift | null {
  if (!hasWants(wants)) return null;
  const fits: string[] = [];
  for (const need of wants.needs) if (gives.some((p) => needFits(need, p, ctx))) fits.push(NEED_LABEL[need]);
  for (const p of gives) {
    if (wants.asked.has(p.id) || (p.label != null && wants.asked.has(p.label))) fits.push(`asked about ${nameOf(p)}`);
    else if (p.kind === "player") {
      const tier = ctx.tier(p.id);
      // A position asked for with no level: any player there a team could start.
      if (tier && tier.tier <= 3 && wants.positions.has(tier.pos) && !fits.includes(`a ${tier.pos}`)) fits.push(`a ${tier.pos}`);
    }
  }
  const up = asks.filter((p) => wants.block.has(p.id));
  let lift = 1;
  if (fits.length > 0) lift *= WANTS_MODEL.askLift;
  if (up.length > 0) { lift *= WANTS_MODEL.blockLift; fits.push(up.length === 1 ? `${nameOf(up[0])} is on their block` : `${up.length} pieces on their block`); }
  return lift > 1 ? { lift, fits } : null;
}

/** The chance with a lift on it (never over 90%, and never lowered). */
export function liftedChance(chance: number, lift: number | null | undefined): number {
  if (!(lift != null && lift > 1) || !(chance > 0)) return chance;
  return Math.max(chance, Math.min(WANTS_MODEL.maxChance, chance * lift));
}

// ── When a block entry ends ──────────────────────────────────

const DAY = 86_400_000;

/** Roughly the Sunday of a regular-season week (Week 1 = the first Sunday after Labor Day). */
function weekSunday(season: number, week: number): number {
  const sept1 = new Date(Date.UTC(season, 8, 1));
  const laborDay = 1 + ((8 - sept1.getUTCDay()) % 7);
  return Date.UTC(season, 8, laborDay + 6 + (Math.max(1, week) - 1) * 7);
}

/**
 * Until when a piece put on the block now stays there (TB-5): the league's trade deadline (the end of that week's
 * Sunday), or with no deadline, or once it has passed, the end of the playoffs (the Tuesday after Week 17).
 * `tradeDeadline`: Sleeper's `settings.trade_deadline` (a week; 99 or 0 = none).
 */
export function blockUntil(now: number, season: number, tradeDeadline: number | null | undefined): number {
  const seasonEnd = (year: number) => weekSunday(year, 17) + 2 * DAY;
  const deadlineOf = (year: number) => {
    const week = Number(tradeDeadline);
    return week >= 1 && week <= 18 ? weekSunday(year, week) + DAY : null;
  };
  for (const year of [season, season + 1]) {
    const deadline = deadlineOf(year);
    if (deadline != null && deadline > now) return deadline;
    if (seasonEnd(year) > now) return seasonEnd(year);
  }
  return now + NEED_DAYS * DAY;
}

// ── One league's notes, read into what each owner wants ──────

export interface NeedNoteLike { rosterId: number; ownerId: string; need: NeedKey | null; text: string; expires: string }
export interface BlockNoteLike { rosterId: number; ownerId: string; ref: string; note: string; expires: string }
export interface AskNoteLike { rosterId: number; kind: "asked" | "move" | "position"; ref: string; expires: string }

export interface LeagueWantsInput<N extends NeedNoteLike = NeedNoteLike, B extends BlockNoteLike = BlockNoteLike> {
  rosters: readonly { rosterId: number; ownerId: string | null; players: readonly string[] }[];
  /** This league's notes only. */
  needs: readonly N[];
  block: readonly B[];
  asks: readonly AskNoteLike[];
  ctx: WantsContext;
  now: number;
  /** The players a roster got by trade or pickup since a moment (closes a need; absent = needs run their days). */
  gotSince?: (rosterId: number, since: number) => readonly string[];
  /** The roster holding a pick now, by its block ref (`pick:season-round-original roster`); null / absent = not known,
   *  and the entry is kept. */
  pickHolder?: (ref: string) => number | null;
}

export interface TeamWants<N extends NeedNoteLike = NeedNoteLike, B extends BlockNoteLike = BlockNoteLike> {
  wants: OwnerWants;
  /** The needs still open (free-text notes included: `need` null). */
  needs: N[];
  /** The block entries still standing. */
  block: B[];
}

export const isPickRef = (ref: string): boolean => ref.startsWith("pick:");

/**
 * What each owner wants and has put up, from the hand notes. A note is the OWNER's: one left for a roster's previous
 * owner is ignored. A need is dropped once he got a player who fits or comes close; a block piece once it has left
 * his roster.
 */
export function leagueWants<N extends NeedNoteLike, B extends BlockNoteLike>(input: LeagueWantsInput<N, B>): Map<number, TeamWants<N, B>> {
  const { now, ctx } = input;
  const out = new Map<number, TeamWants<N, B>>();
  const live = (expires: string) => Date.parse(expires) > now;
  for (const r of input.rosters) {
    if (!r.ownerId) continue;
    const held = new Set(r.players.map(String));
    const needs = input.needs.filter((n) => {
      if (n.rosterId !== r.rosterId || n.ownerId !== r.ownerId || !live(n.expires)) return false;
      if (!n.need || !input.gotSince) return true;
      const since = Date.parse(n.expires) - needDays(n.need) * DAY;
      return !needFilledBy(n.need, input.gotSince(r.rosterId, since), ctx);
    });
    const block = input.block.filter((b) => {
      if (b.rosterId !== r.rosterId || b.ownerId !== r.ownerId || !live(b.expires)) return false;
      if (!isPickRef(b.ref)) return held.has(b.ref);
      const holder = input.pickHolder?.(b.ref);
      return holder == null || holder === r.rosterId;
    });
    const asked = new Set<string>(), positions = new Set<string>(), up = new Set(block.map((b) => b.ref));
    for (const a of input.asks) {
      if (a.rosterId !== r.rosterId || !live(a.expires)) continue;
      if (a.kind === "asked") asked.add(a.ref);
      else if (a.kind === "position") positions.add(a.ref);
      else if (held.has(a.ref)) up.add(a.ref);
    }
    const wants: OwnerWants = { needs: needs.flatMap((n) => (n.need ? [n.need] : [])), asked, positions, block: up };
    if (needs.length > 0 || block.length > 0 || hasWants(wants)) out.set(r.rosterId, { wants, needs, block });
  }
  return out;
}
