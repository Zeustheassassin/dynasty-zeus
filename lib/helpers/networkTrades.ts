// ============================================================
// Trades in other leagues (competitor sweep W10, 2026-12-13): real trades of
// a player in dynasty leagues the user isn't in, read by the app itself from
// Sleeper's public API. No provider permits it: KeepTradeCut's terms forbid
// it, Roster Audit's Tradabase is a web page only (its API has no trades and
// is non-commercial), FantasyCalc and Dynasty Dealer serve values, not trades.
//
// Where the leagues come from: every linked account's leaguemates (the owners
// in their leagues this season), each leaguemate's leagues this season, kept
// when dynasty, superflex or 2QB, and not IDP (the compile's network rule).
// Measured 12/13: 690 leaguemates, 8,443 such leagues, ~19 completed trades a
// league by week 14, two thirds of them in the offseason (leg 1). Every league
// a day is ~17,000 Sleeper calls; a fixed sample of NETWORK_TRADE_LEAGUES is
// read instead (~2,000 calls a day, ~25,000 trades a season).
//
// Nothing about the people is kept: no league name, no owner, no user id. A
// trade is kept as its sides (roster number → players, picks by season and
// round, FAAB) plus the league's format, so the card can say "12 teams · SF ·
// TE +0.5". Pure; lib/server/networkTrades.ts does the reading.
// ============================================================
import { leagueFormat } from "./leagueFormat";
import type { SleeperLeague, SleeperTransaction } from "../types";

/** Leagues read for trades (a fixed sample of the network; see sampleNetworkLeagues). */
export const NETWORK_TRADE_LEAGUES = 1000;

/** One team's side of a kept outside trade: what it GOT. */
export interface NetworkTradeSide {
  roster: number;
  players: string[];
  /** Picks it got: season, round, and the roster the pick first belonged to. */
  picks: { season: string; round: number; from: number }[];
  faab: number;
}

/** A league's format as kept with its trades. */
export interface NetworkLeagueFormat {
  teams: number;
  /** "SF" or "2QB" (1QB leagues are not read). */
  qb: "SF" | "2QB";
  ppr: number;
  /** Points per TE reception on top of PPR. */
  tep: number;
}

/** A row of network_trades (migration 141), as written and read. */
export interface NetworkTradeRow {
  transaction_id: string;
  league_id: string;
  season: string;
  completed_at: string;
  player_ids: string[];
  sides: NetworkTradeSide[];
  teams: number;
  qb: "SF" | "2QB";
  ppr: number;
  tep: number;
}

const IDP_POSITIONS = new Set(["DB", "DL", "LB", "IDP_FLEX", "DE", "DT", "CB", "S"]);

/** Dynasty (lib/helpers/leagueType.ts's rule) is checked by the caller; this is the rest: superflex or 2QB, no IDP. */
export function isNetworkFormat(l: Pick<SleeperLeague, "roster_positions">): boolean {
  const pos = l.roster_positions ?? [];
  if (pos.some((p) => IDP_POSITIONS.has(p))) return false;
  return pos.includes("SUPER_FLEX") || pos.filter((p) => p === "QB").length >= 2;
}

/** The format kept with a league's trades. */
export function networkLeagueFormat(l: SleeperLeague): NetworkLeagueFormat {
  const f = leagueFormat(l);
  return { teams: f.teams, qb: f.qb === "2QB" ? "2QB" : "SF", ppr: f.ppr, tep: f.tep };
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100));

/** "12 teams · SF · 1 PPR · TE +0.5" (PPR left out at 1 and TE premium at 0, the usual). */
export function formatLabel(f: NetworkLeagueFormat): string {
  const parts = [`${f.teams} teams`, f.qb];
  if (f.ppr !== 1) parts.push(f.ppr === 0 ? "no PPR" : `${num(f.ppr)} PPR`);
  if (f.tep > 0) parts.push(`TE +${num(f.tep)}`);
  return parts.join(" · ");
}

/** FNV-1a, so the sample is the same leagues on every run and every server. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * The leagues read: the `n` with the lowest hash of their id. Fixed, not random: a league stays in the sample from
 * one discovery to the next (so its season is read whole), and a league that leaves the network leaves it alone.
 */
export function sampleNetworkLeagues<T extends { league_id: string }>(leagues: readonly T[], n: number = NETWORK_TRADE_LEAGUES): T[] {
  return [...leagues].sort((a, b) => hash(a.league_id) - hash(b.league_id) || a.league_id.localeCompare(b.league_id)).slice(0, n);
}

/** When a trade went through (its acceptance; the proposal when Sleeper gives no acceptance time). */
const completedAt = (t: Pick<SleeperTransaction, "status_updated" | "created">) => Number(t.status_updated || t.created || 0);

/** A completed Sleeper trade as kept: each team's side, nothing about who they are. Null for anything else. */
export function compactTrade(t: SleeperTransaction, league: { league_id: string; season: string }, format: NetworkLeagueFormat): NetworkTradeRow | null {
  if (t?.type !== "trade" || t.status !== "complete") return null;
  const at = completedAt(t);
  if (!(at > 0)) return null;
  const adds = t.adds ?? {};
  const rosters = [...new Set([...(t.roster_ids ?? []).map(Number), ...Object.values(adds).map(Number)])].filter(Number.isFinite).sort((a, b) => a - b);
  const sides: NetworkTradeSide[] = rosters.map((roster) => ({
    roster,
    players: Object.entries(adds).filter(([, r]) => Number(r) === roster).map(([pid]) => pid).sort(),
    picks: (t.draft_picks ?? [])
      .filter((p) => Number(p.owner_id) === roster && Number(p.previous_owner_id) !== roster)
      .map((p) => ({ season: String(p.season), round: Number(p.round), from: Number(p.roster_id) }))
      .sort((a, b) => a.season.localeCompare(b.season) || a.round - b.round || a.from - b.from),
    faab: (t.waiver_budget ?? []).filter((w) => Number(w.receiver) === roster).reduce((s, w) => s + Number(w.amount || 0), 0),
  }));
  const playerIds = Object.keys(adds).sort();
  if (playerIds.length === 0) return null; // picks for picks: nothing a player card would show
  return {
    transaction_id: String(t.transaction_id),
    league_id: league.league_id,
    season: String(league.season),
    completed_at: new Date(at).toISOString(),
    player_ids: playerIds,
    sides,
    ...format,
  };
}

/**
 * The transaction legs to read for a league this run. A league read through `legsRead` (0 = never) gets every leg
 * from the one after it to `currentLeg` (its season so far: leg 1 holds the whole offseason); one already read
 * through this leg or the last gets the current leg and the one before it, since Sleeper files a trade under the
 * leg it was proposed in and one accepted after the leg turns sits in the older leg (the league-transactions
 * cron's own measure: every trade completed in its filing leg or the next).
 */
export function legsToRead(currentLeg: number, legsRead: number): number[] {
  const cur = Math.max(1, Math.min(18, Math.floor(currentLeg) || 1));
  const from = legsRead >= cur - 1 ? Math.max(1, cur - 1) : Math.max(1, legsRead + 1);
  const legs: number[] = [];
  for (let leg = from; leg <= cur; leg++) legs.push(leg);
  return legs;
}

// ── One player's outside trades, for the card ──────────────────

export interface OutsideTradeView {
  id: string;
  at: number;
  format: NetworkLeagueFormat;
  /** The team that got him (his side first among its players). */
  got: NetworkTradeSide;
  /** Every other team's side (what they got for him). */
  others: NetworkTradeSide[];
}

/** A kept trade from the player's side: the team that got him, then the rest. Null when he wasn't in it. */
export function outsideTradeView(row: NetworkTradeRow, playerId: string): OutsideTradeView | null {
  const got = row.sides.find((s) => s.players.includes(playerId));
  if (!got) return null;
  return {
    id: row.transaction_id,
    at: Date.parse(row.completed_at),
    format: { teams: row.teams, qb: row.qb, ppr: Number(row.ppr), tep: Number(row.tep) },
    got: { ...got, players: [playerId, ...got.players.filter((p) => p !== playerId)] },
    others: row.sides.filter((s) => s !== got),
  };
}

/** Trades in the last `days` days, counted from `now`. */
export function tradesWithin(views: readonly OutsideTradeView[], days: number, now: number): number {
  const since = now - days * 86_400_000;
  return views.filter((v) => v.at >= since).length;
}
