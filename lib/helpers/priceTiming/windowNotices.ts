// ============================================================
// Price windows outside the Trade Hub (stage 28 of the 2026-11-30 Trade
// Finder rework plan): the To-Do items and the Alerts built from
// priceTiming.ts's reads. Pure.
//
//   To-Do   a player of the user's in a sell window, in a league where the
//           user's team isn't pushing for this season (the sale fits the
//           team; a contender keeps his starters whatever the calendar says)
//           and only when he is priced SELL_WINDOW_MIN_VALUE or more: a 10%
//           move on a cheaper player is under the balancer floor the user
//           calls noise. Measured on the user's 36 leagues on 2026-12-02: 28
//           of his players were in a sell window on 75 rosters, most priced
//           500–1,000; with these two bars about a dozen items.
//   Alerts  a kind of pick in a buy window (the pick calendar's open runs,
//           one alert a run), and a player of the user's newly in a window
//           (one alert a player a window, naming how many rosters).
// ============================================================

import type { ActionItem } from "../actionQueue";
import type { AlertsCenterItem, LeagueOverviewEntry, SleeperLeague, SleeperPlayer } from "../../types";
import { partOfMonth, pickWindowCalendar, playerTiming, PRICE_TIMING, type PriceTimingModel } from "./priceTiming";

export const SELL_WINDOW_MIN_VALUE = 1000;

const isMine = (r: { owner_id: string; co_owners?: string[] | null }, userId: string) => r.owner_id === userId || (r.co_owners ?? []).includes(userId);

export interface SellWindowInput {
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  userId: string;
  players: Record<string, SleeperPlayer>;
  /** The lane the user's team is in, by league (Direction); a league with none read gets no item. */
  lanes: Record<string, string | null | undefined>;
  /** The market price the window is read on (FantasyCalc's, as the Finder's chips read it). */
  value: (id: string) => number;
  at: number;
  model?: PriceTimingModel;
}

export function sellWindowActions(input: SellWindowInput): ActionItem[] {
  const out: ActionItem[] = [];
  const model = input.model ?? PRICE_TIMING;
  for (const league of input.leagues) {
    const leagueId = String(league.league_id);
    const lane = input.lanes[leagueId];
    if (!lane || lane === "push") continue;
    const entry = input.leagueOverviewData[leagueId];
    const mine = entry?.rosters?.find((r) => isMine(r, input.userId));
    if (!mine) continue;
    for (const id of mine.players ?? []) {
      const p = input.players[id];
      const value = input.value(id);
      if (!p || value < SELL_WINDOW_MIN_VALUE) continue;
      const read = playerTiming({ pos: p.position ?? "", age: p.age ?? null, yearsExp: p.years_exp ?? null, value }, input.at, model);
      if (read.window !== "sell" || !read.text) continue;
      const name = p.full_name || id;
      out.push({
        key: `sellWindow:${leagueId}:${id}`,
        kind: "sellWindow",
        leagueId, leagueName: league.name, playerIds: [id],
        title: `Shop ${name}`,
        detail: `Sell window: ${read.text} · your team here isn't pushing this season`,
        deadline: null, deadlineLabel: null, expiresAt: null, earlyLockDay: null,
        appTab: "ROSTERS", asOf: entry?.rostersAsOf ?? null,
      });
    }
  }
  return out;
}

export interface WindowAlertInput {
  at: number;
  /** The user's players, each with how many of his rosters he is on, and his market price. */
  owned: readonly { id: string; shareCount: number; value: number }[];
  players: Record<string, SleeperPlayer>;
  model?: PriceTimingModel;
}

export function priceWindowAlerts(input: WindowAlertInput): AlertsCenterItem[] {
  const model = input.model ?? PRICE_TIMING;
  const out: AlertsCenterItem[] = [];
  for (const run of pickWindowCalendar(input.at, 60, model)) {
    if (!run.open || run.window !== "buy") continue;
    out.push({
      id: `price-window-${run.label.replace(/\s+/g, "-")}-${new Date(run.from).toISOString().slice(0, 10)}`,
      category: "market", source: "internal", severity: "low",
      title: `Buy window open: ${run.label}`,
      detail: `Through ${partOfMonth(run.to)}: in past seasons these picks rose ${Math.round(run.peak.change * 100)}% against the market by ${partOfMonth(run.peak.at)}. The Trade Finder counts it on offers that get you one.`,
      actionable: true, timestamp: run.from,
    });
  }
  for (const o of input.owned) {
    if (o.value < SELL_WINDOW_MIN_VALUE) continue;
    const p = input.players[o.id];
    if (!p) continue;
    const read = playerTiming({ pos: p.position ?? "", age: p.age ?? null, yearsExp: p.years_exp ?? null, value: o.value }, input.at, model);
    if (!read.window || !read.text || !read.peak) continue;
    // One alert per player per window: the window's end names it, so the same window doesn't alert twice.
    const until = new Date(read.peak.at).toISOString().slice(0, 7);
    out.push({
      id: `price-window-player-${o.id}-${read.window}-${until}`,
      category: "market", source: "internal", severity: "low",
      title: `${p.full_name || o.id}: ${read.window === "sell" ? "sell" : "buy"} window`,
      detail: `${read.text}. On ${o.shareCount} of your roster${o.shareCount === 1 ? "" : "s"}.${read.window === "sell" ? " To-Do lists it where your team isn't pushing." : ""}`,
      actionable: true, timestamp: Math.floor(input.at / 86_400_000) * 86_400_000, playerId: o.id, teamLabel: p.team ?? null,
    });
  }
  return out;
}
