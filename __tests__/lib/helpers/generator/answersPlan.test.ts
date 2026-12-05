// The rules written from the user's first 50 "Makes no sense" answers (the 2026-12-04 answers plan, stages A–C):
// young players as owners hold them, the quarterback room, and late picks.

import { describe, it, expect } from "vitest";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import type { EngineAsset, PlayerAsset, TradeInput } from "@/lib/helpers/valueEngine/engine";
import {
  buildTradeBoard, heldYoung, readOffer, seenEdge, seenShare, withoutAnswerRules, youngShare, GENERATOR_MODEL,
  type BoardInput, type GeneratorModel,
} from "@/lib/helpers/generator/tradeBoard";
import { cornerstoneTopUp, gainContext, isCornerstone, timeProfile, SELLER_WEIGHTS } from "@/lib/helpers/generator/tradeGain";
import { whyText } from "@/lib/helpers/generator/offerCheck";

const LEAGUE = { roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } };
const POSITIONS = ["QB", "QB", "QB", "RB", "RB", "RB", "WR", "WR", "WR", "WR", "TE", "TE"];
const ODDS = [{ playoff: 96, title: 40 }, { playoff: 88, title: 30 }, { playoff: 70, title: 18 }, { playoff: 40, title: 8 }, { playoff: 10, title: 3 }, { playoff: 2, title: 1 }];

/** Six teams of twelve, the generator tests' league. `trend30`: the market's 30-day change by player. */
function build(opts: { trend30?: Record<string, number> } = {}) {
  const players: Record<string, { position: string; age: number; full_name: string; years_exp: number }> = {};
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = [1.25, 1.15, 1.05, 0.95, 0.8, 0.65].map((lv, t) => ({
    roster_id: t + 1,
    players: POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${String.fromCharCode(97 + n)}`;
      const tilt = pos === "WR" ? (t % 2 ? 1.35 : 0.7) : pos === "RB" ? (t % 2 ? 0.7 : 1.35) : 1;
      players[id] = { position: pos, age: 23 + ((n * 3 + t) % 9), full_name: id, years_exp: 4 };
      dynasty[id] = Math.round(lv * tilt * (6200 - 430 * n));
      redraft[id] = Math.round(lv * tilt * (5000 - 380 * n) * (players[id].age >= 29 ? 1.25 : 0.9));
      return id;
    }),
  }));
  const picks = [2027, 2028, 2029].flatMap((season) => [1, 2, 3].flatMap((round) => rosters.map((r) => ({ season, round, roster_id: r.roster_id, owner_id: r.roster_id }))));
  const inp: AppDirectionInput = {
    league: LEAGUE, rosters, picks, players: players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
    sim: { odds: new Map(rosters.map((r, i) => [r.roster_id, ODDS[i]])) },
    dynastyValue: (id) => dynasty[id] ?? 0, redraftValues: redraft,
    pickValues: { "2027-1": 3200, "2027-1-early": 4300, "2027-1-mid": 3200, "2027-1-late": 2300, "2028-1": 2700, "2029-1": 2500, "2027-2": 1300, "2028-2": 1100, "2029-2": 1000, "2027-3": 700, "2028-3": 650, "2029-3": 600 },
  };
  const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)!, trend30: opts.trend30 ?? null })!;
  return { engine, rosters, picks, players, dynasty };
}

const LOOSE: GeneratorModel = { ...GENERATOR_MODEL, minChanceShare: 0, topGainShare: 1, minGain: 1, minGainShare: 0, theirFloorShare: -9, lateVetRule: false, cornerstonePremium: 0 };
const input = (b: ReturnType<typeof build>, myRosterId: number, extra: Partial<BoardInput> = {}): BoardInput =>
  ({ engine: b.engine, myRosterId, rosters: b.rosters, picks: b.picks, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE, ...extra });
const player = (b: ReturnType<typeof build>, id: string): PlayerAsset => b.engine.player(id)!;

describe("young players as owners hold them (stage A)", () => {
  const b = build();
  const youth = GENERATOR_MODEL.youth;
  const at = (age: number | null, trend: number | null = null): PlayerAsset => ({ ...player(b, "WR1g"), age, trend });

  it("ships on, at 24 and under, a 15% premium, and a fall of 15% in 30 days", () => {
    expect(youth).toEqual({ rule: true, maxAge: 24, premium: 0.15, fall: 0.15 });
    expect(withoutAnswerRules(GENERATOR_MODEL).youth.rule).toBe(false);
  });
  it("holds a player of 24 or under in full, one of 25 at half, and none older, falling or unread", () => {
    expect(youngShare(at(21), youth)).toBe(1);
    expect(youngShare(at(24), youth)).toBe(1);
    expect(youngShare(at(25), youth)).toBe(0.5);
    expect(youngShare(at(26), youth)).toBe(0);
    expect(youngShare(at(null), youth)).toBe(0);
    // Falling: a true decline of value, the user's exception.
    expect(youngShare(at(22, -0.2), youth)).toBe(0);
    expect(youngShare(at(22, -0.15), youth)).toBe(0);
    expect(youngShare(at(22, -0.1), youth)).toBe(1);
    expect(youngShare(at(22, 0.3), youth)).toBe(1);
    expect(heldYoung(at(24), youth)).toBe(true);
    expect(heldYoung(at(25), youth)).toBe(false);
    expect(youngShare(at(22), { ...youth, rule: false })).toBe(0);
    const pick = b.engine.pick(b.picks[0]);
    expect(youngShare(pick, youth)).toBe(0);
    expect(seenShare(pick, GENERATOR_MODEL)).toBe(1);
    expect(seenShare(at(22), GENERATOR_MODEL)).toBeCloseTo(1.15, 9);
    expect(seenShare(at(25), GENERATOR_MODEL)).toBeCloseTo(1.075, 9);
  });
  it("reads the engine's 30-day trend as a share of where the player was", () => {
    const id = "WR1g";
    const withTrend = build({ trend30: { [id]: -1000 } });
    const a = withTrend.engine.player(id)!;
    expect(a.trend).toBeCloseTo(-1000 / (a.market + 1000), 9);
    expect(build().engine.player(id)!.trend ?? null).toBeNull();
  });
  it("prices the edge at owners' prices: a young player for an older one of the same market price leaves the user behind", () => {
    const young = at(22), old = { ...at(30), id: "x" } as EngineAsset;
    const edge = seenEdge([young], [old], GENERATOR_MODEL, b.engine.k);
    expect(edge).toBeCloseTo(-0.15 / 1.15, 6);
    expect(seenEdge([young], [old], withoutAnswerRules(GENERATOR_MODEL), b.engine.k)).toBeCloseTo(0, 9);
    expect(seenEdge([old], [young], GENERATOR_MODEL, b.engine.k)).toBeCloseTo(0.15 / 1.15, 6);
  });
  it("reads a young player at least as a pick of his price, whatever round he was drafted in", () => {
    const ctx = gainContext(b.engine);
    const seller = timeProfile(SELLER_WEIGHTS, false);
    const young = at(22);
    expect(isCornerstone(young)).toBe(false);
    expect(cornerstoneTopUp(young, 0, seller, ctx)).toBe(0);
    expect(cornerstoneTopUp(young, 0, seller, ctx, true)).toBeCloseTo(ctx.worthOf(young) * seller.later, 6);
    expect(cornerstoneTopUp(b.engine.pick(b.picks[0]), 0, seller, ctx, true)).toBe(0);
  });
  it("trips the user's own line on a young player given at the market's price, and only with the rule on", () => {
    const me = 5;
    const off = withoutAnswerRules(LOOSE);
    const mine = b.engine.team(me)!.players.map((id) => player(b, id)).filter((a) => heldYoung(a, LOOSE.youth));
    expect(mine.length).toBeGreaterThan(0);
    // Every single piece of every other team: an older player or a pick.
    const theirs = b.rosters.filter((r) => r.roster_id !== me).flatMap((r) => [
      ...r.players.filter((id) => youngShare(player(b, id), LOOSE.youth) === 0).map((id) => ({ him: r.roster_id, side: { players: [id], picks: [] } })),
      ...b.picks.filter((p) => Number(p.owner_id) === r.roster_id).map((p) => ({ him: r.roster_id, side: { players: [] as string[], picks: [p] } })),
    ]);
    let caught = 0;
    for (const a of mine) {
      for (const { him, side } of theirs) {
        const trade: TradeInput = { a: { rosterId: me, players: [a.id], picks: [] }, b: { rosterId: him, ...side } };
        const on = readOffer(input(b, me), trade)!, was = readOffer(input(b, me, { model: off }), trade)!;
        expect(on.seenEdge).toBeLessThan(on.read.a.market.edge);
        expect(was.seenEdge).toBeCloseTo(was.read.a.market.edge, 9);
        expect(on.trips.includes("userBehind")).toBe(on.seenEdge < -LOOSE.userBehind.base);
        expect(was.trips.includes("userBehind")).toBe(was.read.a.market.edge < -LOOSE.userBehind.base);
        if (on.trips.includes("userBehind") && !was.trips.includes("userBehind")) {
          caught++;
          expect(whyText("userBehind", on, input(b, me))).toMatch(/held 15% over the market as a young player; on the market alone/);
        }
      }
    }
    expect(caught).toBeGreaterThan(0);
  });
  it("keeps every offer on a board inside both lines at owners' prices", () => {
    const board = buildTradeBoard(input(b, 5));
    expect(board.trades.length).toBeGreaterThan(0);
    for (const t of [...board.trades, ...board.pool]) {
      expect(t.seenEdge).toBeLessThanOrEqual(LOOSE.maxBehind + 1e-9);
      expect(t.seenEdge).toBeGreaterThanOrEqual(-LOOSE.userBehind.base - 1e-9);
    }
  });
});
