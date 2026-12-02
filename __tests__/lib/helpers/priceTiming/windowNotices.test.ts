import { describe, expect, it } from "vitest";
import { priceWindowAlerts, sellWindowActions, SELL_WINDOW_MIN_VALUE } from "../../../../lib/helpers/priceTiming/windowNotices";
import { PRICE_TIMING, type PriceTimingModel } from "../../../../lib/helpers/priceTiming/priceTiming";
import type { LeagueOverviewEntry, SleeperLeague, SleeperPlayer } from "../../../../lib/types";

// Older players priced 1,000–1,800 fall in the autumn: one kept cell.
const model: PriceTimingModel = {
  ...PRICE_TIMING,
  players: {
    ...PRICE_TIMING.players,
    tiers: [500, 1000, 1800, 3000], phases: [0, 59, 120, 181, 243], lastStart: 364,
    phaseNames: ["January and February", "March and April", "May and June", "July and August", "September to December"],
    oldAge: { QB: 31, RB: 27, WR: 28, TE: 29 }, youngAge: 23,
    cells: [{ tier: 1, group: "old", phase: 4, mean: -0.12, se: 0.02, n: 40, kept: true, years: [2021, 2022, 2023], agree: 3 }],
  },
};
const at = Date.UTC(2026, 11, 2);
const players = {
  old1: { player_id: "old1", full_name: "Old Receiver", position: "WR", age: 31, years_exp: 9 },
  cheap: { player_id: "cheap", full_name: "Cheap Back", position: "RB", age: 28, years_exp: 6 },
  young: { player_id: "young", full_name: "Young Star", position: "WR", age: 22, years_exp: 1 },
} as unknown as Record<string, SleeperPlayer>;
const value: Record<string, number> = { old1: 1400, cheap: SELL_WINDOW_MIN_VALUE - 100, young: 1400 };
const leagues = [{ league_id: "A", name: "Rebuild" }, { league_id: "B", name: "Contender" }, { league_id: "C", name: "Unread" }] as unknown as SleeperLeague[];
const entry = (ids: string[]) => ({ rosters: [{ roster_id: 1, owner_id: "me", co_owners: null, players: ids }, { roster_id: 2, owner_id: "x", players: [] }] }) as unknown as LeagueOverviewEntry;
const overview = { A: entry(["old1", "cheap", "young"]), B: entry(["old1"]), C: entry(["old1"]) };

describe("price windows in To-Do and Alerts", () => {
  it("lists a player in a sell window only where the team isn't pushing, and only when he is priced high enough", () => {
    const items = sellWindowActions({ leagues, leagueOverviewData: overview, userId: "me", players, lanes: { A: "sell", B: "push" }, value: (id) => value[id] ?? 0, at, model });
    expect(items.map((i) => i.key)).toEqual(["sellWindow:A:old1"]);
    expect(items[0]).toMatchObject({ kind: "sellWindow", title: "Shop Old Receiver", appTab: "ROSTERS", deadline: null });
    expect(items[0].detail).toMatch(/^Sell window: In 3 of 3 seasons/);
  });

  it("alerts a player of the user's in a window once per window", () => {
    const alerts = priceWindowAlerts({ at, players, owned: [{ id: "old1", shareCount: 3, value: 1400 }, { id: "cheap", shareCount: 1, value: 900 }], model });
    const mine = alerts.filter((a) => a.playerId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ category: "market", title: "Old Receiver: sell window" });
    expect(priceWindowAlerts({ at: at + 3_600_000, players, owned: [{ id: "old1", shareCount: 3, value: 1400 }], model }).find((a) => a.playerId)!.id).toBe(mine[0].id);
  });
});
