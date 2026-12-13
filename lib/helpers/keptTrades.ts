// ============================================================
// The kept trades (league_transactions_cache, the league-transactions cron),
// read for one player (competitor sweep W5, 2026-12-13: on the player card,
// every team's trades of him across the leagues on the account) and for the
// user's own History.
//
// What a kept trade carries: Sleeper's trade as it was, plus the league's
// name and id when it was saved, and `rosterOwnerMap`, each roster's owner
// by DISPLAY NAME (display_name, else username, else "Team <n>"), as the
// cron last wrote it. Not user ids: until 12/13 the History tab matched the
// map against the user's Sleeper id and so never found an older trade of
// his (3,092 kept trades on 12/13, none carrying an id). Which roster is his
// is read by name; only where his name is nowhere in the map is the roster
// he holds in the league today used, and only for this season's league.
// ============================================================
import type { AnnotatedTransaction, LeagueOverviewEntry, SleeperTradedPick } from "../types";

/** The user as the kept trades can know him. */
export interface KeptTradeMe {
  /** His Sleeper user id. */
  userId: string;
  /** His Sleeper display name and username (the cron writes the display name, else the username). */
  names: readonly (string | null | undefined)[];
}

/** Who holds a roster in a league today (a league's current Sleeper id), or null when it isn't known. */
export type RosterOwnerOf = (leagueId: string, rosterId: number) => string | null;

/** Who holds a roster today, from the leagues on the account (current league ids only). */
export function rosterOwnerFromOverview(overview: Record<string, LeagueOverviewEntry> | null | undefined): RosterOwnerOf {
  return (leagueId, rosterId) => overview?.[leagueId]?.rosters?.find((r) => Number(r.roster_id) === rosterId)?.owner_id ?? null;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/**
 * The user's roster in a kept trade, or null when he wasn't in it. By name in the trade's own owner map; when his
 * name is nowhere in that map (renamed since, say), by who holds the roster today, only when the trade's league is
 * a league he is in now (`ownerOf` answers for current league ids alone).
 */
export function myRosterInKeptTrade(t: AnnotatedTransaction, me: KeptTradeMe, ownerOf?: RosterOwnerOf): number | null {
  const names = new Set(me.names.map(norm).filter(Boolean));
  const map = t.rosterOwnerMap ?? {};
  const ids = (t.roster_ids ?? []).map(Number);
  const named = Object.entries(map).filter(([, owner]) => names.has(norm(owner))).map(([rid]) => Number(rid));
  if (named.length > 0) return ids.find((rid) => named.includes(rid)) ?? null;
  if (!ownerOf) return null;
  return ids.find((rid) => ownerOf(String(t.leagueId), rid) === me.userId) ?? null;
}

/** A completed trade that moved this player. */
export function tradeMovesPlayer(t: AnnotatedTransaction, playerId: string): boolean {
  return t?.type === "trade" && t.status === "complete" && t.adds != null && Object.prototype.hasOwnProperty.call(t.adds, playerId);
}

/** When a trade went through (its acceptance; the proposal when Sleeper gives no acceptance time). */
export const tradeAt = (t: Pick<AnnotatedTransaction, "status_updated" | "created">): number => Number(t.status_updated || t.created || 0);

// ── One player's trades ────────────────────────────────────────

export interface TradeSidePick {
  season: string;
  round: number;
  /** "1.04" once the pick's place in its draft is known, else null. */
  slot: string | null;
  /** The roster the pick first belonged to. */
  originalRosterId: number;
  /** The pick as kept, for a value lookup. */
  raw: SleeperTradedPick;
}

/** What one team in the trade got. */
export interface TradeSide {
  rosterId: number;
  /** The owner's name as the trade was kept ("Team <n>" when the map didn't have one). */
  team: string;
  mine: boolean;
  /** This team got the player. */
  gotHim: boolean;
  /** Players this team got, the player himself first. */
  players: string[];
  picks: TradeSidePick[];
  /** FAAB dollars this team got. */
  faab: number;
}

export interface PlayerTradeRow {
  transactionId: string;
  /** The league's id as kept (an earlier season's id for a trade made then). */
  leagueId: string;
  /** The league's name as kept. */
  leagueName: string;
  at: number;
  /** The user was in it. */
  mine: boolean;
  /** The team that got him first, then the team that sent him, then any other. */
  sides: TradeSide[];
}

/** A kept pick's place in its draft ("1.04"), when the cron could tell it (a bare round otherwise). */
function pickSlot(p: SleeperTradedPick): string | null {
  const s = p.resolvedSlot?.match(/(\d+\.\d+)$/)?.[1] ?? p.slot ?? null;
  return s && /^\d+\.\d+$/.test(s) ? s : null;
}

/**
 * Every kept trade that moved `playerId`, newest first, one row a trade (the same trade kept twice, as a league's
 * id changes over a season, shows once). Each team's side: the players, picks and FAAB it got.
 */
export function playerTradeRows(trades: readonly AnnotatedTransaction[], playerId: string, me: KeptTradeMe, ownerOf?: RosterOwnerOf): PlayerTradeRow[] {
  const seen = new Set<string>();
  const rows: PlayerTradeRow[] = [];
  for (const t of trades) {
    if (!tradeMovesPlayer(t, playerId)) continue;
    const id = String(t.transaction_id);
    if (seen.has(id)) continue;
    seen.add(id);
    const myRoster = myRosterInKeptTrade(t, me, ownerOf);
    const adds = t.adds ?? {};
    const to = Number(adds[playerId]);
    const from = t.drops?.[playerId] != null ? Number(t.drops[playerId]) : null;
    const rosterIds = [...new Set([...(t.roster_ids ?? []).map(Number), to, ...(from != null ? [from] : [])])];
    const sides: TradeSide[] = rosterIds.map((rid) => {
      const players = Object.entries(adds).filter(([, r]) => Number(r) === rid).map(([pid]) => pid)
        .sort((a, b) => Number(b === playerId) - Number(a === playerId));
      const picks = (t.draft_picks ?? []).filter((p) => Number(p.owner_id) === rid && Number(p.previous_owner_id) !== rid)
        .map((p) => ({ season: String(p.season), round: Number(p.round), slot: pickSlot(p), originalRosterId: Number(p.roster_id), raw: p }))
        .sort((a, b) => a.season.localeCompare(b.season) || a.round - b.round);
      const faab = (t.waiver_budget ?? []).filter((w) => Number(w.receiver) === rid).reduce((s, w) => s + Number(w.amount || 0), 0);
      return { rosterId: rid, team: t.rosterOwnerMap?.[rid] ?? `Team ${rid}`, mine: myRoster === rid, gotHim: rid === to, players, picks, faab };
    });
    const rank = (s: TradeSide) => (s.gotHim ? 0 : s.rosterId === from ? 1 : 2);
    sides.sort((a, b) => rank(a) - rank(b));
    rows.push({ transactionId: id, leagueId: String(t.leagueId), leagueName: t.leagueName || "League", at: tradeAt(t), mine: myRoster != null, sides });
  }
  return rows.sort((a, b) => b.at - a.at);
}

/** The UTC day of a moment, YYYY-MM-DD (the value history's own days are the cron's UTC day). */
export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * A value history's value on a day: the last saved point on or before it, when that point is no more than
 * `maxGapDays` older (null otherwise: before the history starts, or in a gap too long to read across).
 */
export function valueOnDay(history: readonly { date: string; value: number }[], day: string, maxGapDays = 7): number | null {
  let hit: { date: string; value: number } | null = null;
  for (const p of history) {
    if (p.date <= day) hit = p;
    else break;
  }
  if (!hit) return null;
  const gap = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${hit.date}T00:00:00Z`)) / 86_400_000;
  return gap <= maxGapDays ? hit.value : null;
}
