// ============================================================
// Holds: how long the Finder leaves a player or an offer alone (the user,
// 2026-12-05). Pure: dates and kinds; the generator reads them as BoardInput
// `keep` / `noAsk` / `avoid` (./tradeBoard.ts) and the offer log as its
// timers (./offerMemory.ts).
// ============================================================
// Three things, all about what the Finder BUILDS and SENDS. None of them
// touches the verdict on an offer someone else made: "if I get sent an offer
// I still might accept it if it makes true sense and is an overpay by them
// but I won't send offers out for them".
//
//   An offer turned down     the same offer, a piece he said he won't sell,
//   (offerMemory.ts)         a piece of the user's he doesn't want, a no over
//                            the price, the same offer with other picks: all
//                            held DECLINE_HOLD_DAYS (30) or until the league's
//                            fantasy playoffs end, whichever comes first
//                            ("if it's like week 14 then right when the
//                            playoffs end")
//
//   An owner's hold on one   league by league, on his own player: the Finder
//   of his players           never asks him for that player while it holds
//   (OwnerHold)                now      30 days
//                              season   to the end of the fantasy season
//                                       (its playoffs), the whole of the next
//                                       one when set in the offseason
//                              draft    until round 3 of the next NFL draft
//                                       is over
//                              never    "Don't bother": no end
//                            Saved in finder_temp_blocks under the league
//                            (kind OWNER_HOLD_<HOLD>, block_key
//                            "<roster>:<player>"): it follows the league
//                            through a renewal, and stops applying if the
//                            player moves to another roster.
//
//   The user's own holds     every league, as stances (./stances.ts: hold30,
//   and the "lower than      holdseason, holddraft, holdnext, low): a held
//   market" list             player of the user's is never offered by the
//                            Finder (BoardInput.keep) and, in an offer
//                            someone else sends, costs what a Keep does; a
//                            player on the "lower than market" list is never
//                            asked for by the Finder (BoardInput.noAsk) and
//                            counts for 40% less to the user wherever he is.
//                            Naming a player on purpose (every offer gives
//                            him, every offer asks for him, the Calculator)
//                            still works: the user asked.
// ============================================================

const DAY = 24 * 60 * 60 * 1000;

/** How long a turned-down offer is held, at most. */
export const DECLINE_HOLD_DAYS = 30;
/** How long an owner's "not now" lasts, and the user's own. */
export const HOLD_NOW_DAYS = 30;
/** "No end": the column needs a date. */
export const HOLD_NO_END = "2099-12-31T00:00:00.000Z";
/** The fantasy season's last week when the league's isn't known (playoffs from week 15, three rounds). */
export const DEFAULT_LAST_WEEK = 17;

/** Roughly when an NFL regular-season week is played (its Sunday): week 1 is the first Sunday after Labor Day. The
 *  same reading as owners/grades.ts lineupWeekTime. */
function weekSunday(season: number, week: number): number {
  const sept1 = new Date(Date.UTC(season, 8, 1));
  const laborDay = 1 + ((8 - sept1.getUTCDay()) % 7);
  return Date.UTC(season, 8, laborDay + 6 + (Math.max(1, week) - 1) * 7);
}

/** The league's last fantasy week: the first playoff week plus the rounds its playoff teams need (Sleeper settings;
 *  six or eight teams play three rounds, four play two). Week 17 when not known. */
export function leagueLastWeek(league: { settings?: { playoff_week_start?: number | null; playoff_teams?: number | null } | null } | null | undefined): number {
  const start = Number(league?.settings?.playoff_week_start) || 0;
  const teams = Number(league?.settings?.playoff_teams) || 0;
  if (!(start > 0) || !(teams > 1)) return DEFAULT_LAST_WEEK;
  return Math.min(18, start + Math.ceil(Math.log2(teams)) - 1);
}

/** When NFL season `season`'s fantasy season is over: the Tuesday after its last week, midday UTC (Monday night's
 *  game is done). */
export function fantasySeasonOverAt(season: number, lastWeek: number = DEFAULT_LAST_WEEK): number {
  return weekSunday(season, lastWeek) + 2 * DAY + 12 * 60 * 60 * 1000;
}

/** When the fantasy season in play is over; in the offseason, the next one's. */
export function fantasySeasonEnd(now: number, lastWeek: number = DEFAULT_LAST_WEEK): number {
  const year = new Date(now).getUTCFullYear();
  for (const season of [year - 1, year, year + 1]) {
    const end = fantasySeasonOverAt(season, lastWeek);
    if (end > now) return end;
  }
  return now;
}

/** The NFL draft's first night (the fourth Thursday of April; draftClass.ts nflDraftDay reads it the same way). */
function draftThursday(year: number): number {
  const firstWeekday = new Date(Date.UTC(year, 3, 1)).getUTCDay();
  return Date.UTC(year, 3, 1 + ((4 - firstWeekday + 7) % 7) + 21);
}

/** When round 3 of the next NFL draft is over: the Friday night of draft week, read as Saturday 08:00 UTC. */
export function afterDraftRound3(now: number): number {
  const year = new Date(now).getUTCFullYear();
  for (const y of [year, year + 1]) {
    const end = draftThursday(y) + 2 * DAY + 8 * 60 * 60 * 1000;
    if (end > now) return end;
  }
  return now;
}

/** When the next NFL season starts: its opening Thursday (three days before week 1's Sunday). */
export function nextSeasonStart(now: number): number {
  const year = new Date(now).getUTCFullYear();
  for (const y of [year, year + 1]) {
    const kickoff = weekSunday(y, 1) - 3 * DAY;
    if (kickoff > now) return kickoff;
  }
  return now;
}

/** When a turned-down offer comes off its hold: 30 days after the answer, or the end of the fantasy season if that
 *  is sooner. */
export const declineHoldUntil = (answeredAt: number, lastWeek: number = DEFAULT_LAST_WEEK): number =>
  Math.min(answeredAt + DECLINE_HOLD_DAYS * DAY, fantasySeasonEnd(answeredAt, lastWeek));

// ── An owner's hold on one of his players ───────────────────

export type OwnerHold = "now" | "season" | "draft" | "never";
export const OWNER_HOLDS: readonly OwnerHold[] = ["now", "season", "draft", "never"];
export const OWNER_HOLD_LABEL: Readonly<Record<OwnerHold, string>> = {
  now: "Won't trade him now",
  season: "Not this season",
  draft: "Not till after the draft",
  never: "Don't bother",
};
export const OWNER_HOLD_HINT: Readonly<Record<OwnerHold, string>> = {
  now: `He doesn't want to trade him now: the Finder won't ask him for this player in this league for ${HOLD_NOW_DAYS} days.`,
  season: "He won't trade him this season: the Finder won't ask him for this player in this league until the fantasy season (its playoffs) is over.",
  draft: "He won't move him until after the NFL draft: the Finder won't ask him for this player in this league until round 3 of the draft is over.",
  never: "He'll never trade him: the Finder never asks him for this player in this league, until you take this off.",
};
export const OWNER_HOLD_KIND_PREFIX = "OWNER_HOLD_";
export const ownerHoldKind = (hold: OwnerHold): string => `${OWNER_HOLD_KIND_PREFIX}${hold.toUpperCase()}`;
export function ownerHoldOfKind(kind: string): OwnerHold | null {
  if (!kind.startsWith(OWNER_HOLD_KIND_PREFIX)) return null;
  const h = kind.slice(OWNER_HOLD_KIND_PREFIX.length).toLowerCase();
  return (OWNER_HOLDS as readonly string[]).includes(h) ? (h as OwnerHold) : null;
}

/** When an owner's hold set now stops applying (ISO). `lastWeek`: the league's last fantasy week. */
export function ownerHoldUntil(hold: OwnerHold, now: number, lastWeek: number = DEFAULT_LAST_WEEK): string {
  switch (hold) {
    case "now": return new Date(now + HOLD_NOW_DAYS * DAY).toISOString();
    case "season": return new Date(fantasySeasonEnd(now, lastWeek)).toISOString();
    case "draft": return new Date(afterDraftRound3(now)).toISOString();
    case "never": return HOLD_NO_END;
  }
}

export interface OwnerHoldEntry { hold: OwnerHold; until: string }
/** leagueId → "<roster>:<player>" → the owner's hold. */
export type OwnerHolds = Record<string, Record<string, OwnerHoldEntry>>;
export const ownerHoldKey = (rosterId: number | string, playerId: string): string => `${Number(rosterId)}:${playerId}`;

/** An owner's hold on his player while it holds (null: none, or run out). `league`: the league's holds. */
export function activeOwnerHold(league: Readonly<Record<string, OwnerHoldEntry>> | null | undefined, rosterId: number, playerId: string, now: number): OwnerHoldEntry | null {
  const entry = league?.[ownerHoldKey(rosterId, playerId)];
  return entry && Date.parse(entry.until) > now ? entry : null;
}

/** Days left on a hold (null: no end). The end is read as a time: the account's copy comes back from the database
 *  written another way ("2099-12-31T00:00:00+00:00"), which as text sorts before HOLD_NO_END. */
export function holdDaysLeft(until: string, now: number): number | null {
  const at = Date.parse(until);
  if (!(at < Date.parse(HOLD_NO_END))) return null;
  return Math.max(1, Math.ceil((at - now) / DAY));
}
