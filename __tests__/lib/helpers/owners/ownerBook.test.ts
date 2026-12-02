import { describe, it, expect } from "vitest";
import { buildOwnerBook, seasonStart, ownerGrade, leagueGrade, type OwnerBookInput, type OwnerTrade, type OwnerLeagueInput } from "../../../../lib/helpers/owners/ownerBook";
import { appetiteMultiplier, moveChance, valueOnlyChance, OWNER_MODEL, type MoveInput } from "../../../../lib/helpers/owners/ownerModel";
import type { TradeAttempt } from "../../../../lib/types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1);

function league(id: string, rosters: Array<[number, string, string[]]>, startupEnd = 0): OwnerLeagueInput {
  return {
    leagueId: id, name: id, startupEnd,
    rosters: rosters.map(([rosterId, ownerId, players]) => ({ rosterId, ownerId, players })),
    names: Object.fromEntries(rosters.map(([, o]) => [o, `name-${o}`])),
  };
}
const trade = (leagueId: string, daysAgo: number, rosters: number[], extra: Partial<OwnerTrade> = {}): OwnerTrade => ({
  leagueId, at: NOW - daysAgo * DAY, rosters, adds: {}, drops: {}, picks: [], creator: null, ...extra,
});
const pick = (owner: number, prev: number) => ({ season: "2027", round: 1, roster_id: prev, owner_id: owner, previous_owner_id: prev });

function attempt(partial: Partial<TradeAttempt>): TradeAttempt {
  return {
    id: Math.random().toString(36), user_id: "u", league_id: "L1", partner_roster_id: 2, partner_name: "x",
    give_players: [], give_picks: [], receive_players: [], receive_picks: [], source: "CALCULATOR",
    initiated_by: "ME", status: "DECLINED", counter_details: null, attempted_at: new Date(NOW - 10 * DAY).toISOString(), resolved_at: null,
    ...partial,
  };
}

const players: OwnerBookInput["players"] = {
  qb1: { position: "QB", age: 26 }, rb1: { position: "RB", age: 23 }, wr1: { position: "WR", age: 24 }, wr2: { position: "WR", age: 29 },
  te1: { position: "TE", age: 27 }, rb2: { position: "RB", age: 28 }, my1: { position: "WR", age: 25 }, my2: { position: "RB", age: 22 },
};

describe("seasonStart / grades", () => {
  it("starts the season in mid-February", () => {
    expect(seasonStart(Date.UTC(2026, 11, 1))).toBe(Date.UTC(2026, 1, 15));
    expect(seasonStart(Date.UTC(2027, 0, 20))).toBe(Date.UTC(2026, 1, 15));
  });
  it("grades by the fitted cuts, F only for none", () => {
    const g = OWNER_MODEL.grades;
    expect(ownerGrade(g.ownerA)).toBe("A");
    expect(ownerGrade(g.ownerB)).toBe("B");
    expect(ownerGrade(g.ownerC)).toBe("C");
    expect(ownerGrade(0.2)).toBe("D");
    expect(ownerGrade(0)).toBe("F");
    expect(ownerGrade(null)).toBeNull();
    expect(leagueGrade(g.leagueA + 0.1)).toBe("A");
    expect(leagueGrade(0)).toBe("F");
    // The user's league cutlines (2026-12-02).
    expect([12, 10, 9.99, 7.5, 7.49, 5, 4.99, 2.5, 2.49].map(leagueGrade)).toEqual(["A", "A", "B", "B", "C", "C", "D", "D", "F"]);
  });
});

describe("the owner model", () => {
  it("rates a busy owner above a quiet one", () => {
    const busy = appetiteMultiplier({ ownPace: 2, recentPace: 2, otherPace: 2, otherLeagues: 3, leaguePace: 0.5 });
    const quiet = appetiteMultiplier({ ownPace: 0, recentPace: 0, otherPace: 0, otherLeagues: 3, leaguePace: 0.5 });
    expect(busy).toBeGreaterThan(1);
    expect(quiet).toBeLessThan(1);
  });
  it("gives a selling team's aging player a higher move chance than the same player on a buyer", () => {
    const base: MoveInput = {
      value: 4000, rank: 5, topValue: 8000, position: "RB", age: 29, yearsExp: 7, daysSinceTradedFor: null, draftedHere: false,
      heldElsewhere: 0, otherLeagues: 0, appetite: 1, playoffOdds: 0.05, leaguePace: 0.5,
    };
    expect(moveChance(base)).toBeGreaterThan(moveChance({ ...base, playoffOdds: 0.8 }));
    expect(valueOnlyChance(4000)).toBeGreaterThan(0);
  });
});

describe("buildOwnerBook", () => {
  const leagues = [
    league("L1", [[1, "me", ["my1", "my2"]], [2, "o2", ["qb1", "rb1", "wr1", "wr2", "te1", "rb2"]], [3, "o3", []]]),
    league("L2", [[1, "o2", ["rb1", "qb1"]], [2, "o9", []]]),
  ];
  const values = { qb1: 9000, rb1: 7000, wr1: 5000, wr2: 2500, te1: 1500, rb2: 800, my1: 4000, my2: 3000 };
  const trades: OwnerTrade[] = [
    trade("L1", 200, [2, 3], { creator: "o2", adds: { wr2: 2 }, drops: { wr2: 3 } }),
    trade("L1", 90, [2, 3], { creator: "o3", adds: { te1: 2 }, picks: [pick(3, 2), pick(3, 2)] }),
    trade("L1", 30, [2, 3], { creator: "o2", adds: { rb2: 2 }, picks: [pick(3, 2)] }),
    trade("L2", 60, [1, 2], { picks: [pick(1, 2)] }),
  ];
  const input: OwnerBookInput = { leagues, trades, now: NOW, players, values, myOwnerId: "me" };

  it("reads each team's season, lately and habits", () => {
    const book = buildOwnerBook(input);
    const t = book.team("L1", 2)!;
    expect(t.name).toBe("name-o2");
    expect(t.habits.trades).toBe(3);
    expect(t.habits.proposed).toBe(2);
    expect(t.habits.picksOut).toBe(3);
    expect(t.habits.positionsIn).toEqual({ WR: 1, TE: 1, RB: 1 });
    expect(t.lately.trades).toBe(2);
    expect(t.lately.label).toBe("paying with picks");
    expect(book.team("L1", 3)!.lately.label).toBe("taking picks");
    expect(t.grade).not.toBeNull();
    expect(t.appetite).toBeGreaterThan(book.team("L2", 2)!.appetite);
  });

  it("leaves out trades from the startup draft", () => {
    const book = buildOwnerBook({ ...input, leagues: [league("L1", [[2, "o2", []], [3, "o3", []]], NOW - 100 * DAY)] });
    // The trade 200 days ago was during the draft (it ended 100 days ago); the two after it count.
    expect(book.team("L1", 2)!.habits.trades).toBe(2);
  });

  it("grades the league per team and counts active teams", () => {
    const a = buildOwnerBook(input).league("L1")!;
    expect(a.trades).toBe(3);
    expect(a.activeTeams).toBe(2);
    expect(a.teams).toBe(3);
    expect(a.tradesPerTeamYear).toBeGreaterThan(0);
  });

  it("finds hard-to-pry players only in detail leagues", () => {
    const none = buildOwnerBook({ ...input, detailLeagues: new Set() });
    expect(none.team("L1", 2)!.players.size).toBe(0);
    const book = buildOwnerBook({ ...input, detailLeagues: new Set(["L1"]) });
    const t = book.team("L1", 2)!;
    expect(t.players.size).toBe(6);
    for (const m of t.hardToPry) expect(m.rel).toBeLessThan(OWNER_MODEL.hard.rel);
    // rb1 is on his other roster too.
    expect(t.players.get("rb1")!.heldElsewhere).toBe(1);
    expect(t.players.get("rb1")!.otherLeagues).toBe(1);
  });

  it("counts the user's offers and his, and turns his offers into asks", () => {
    const attempts = [
      attempt({ status: "ACCEPTED" }),
      attempt({ status: "NO_RESPONSE" }),
      attempt({ source: "PREDICTED_DECLINE" }),
      attempt({
        initiated_by: "THEM", status: "DECLINED", attempted_at: new Date(NOW - 20 * DAY).toISOString(),
        receive_players: [{ player_id: "wr2", name: "W2", position: "WR", value: 2500 }],
        give_players: [{ player_id: "my2", name: "M2", position: "RB", value: 3000 }],
        give_picks: [{ key: "2027-1-1", label: "2027 Round 1", value: 5000 }],
      }),
      // Too old: past both windows.
      attempt({ initiated_by: "THEM", attempted_at: new Date(NOW - 80 * DAY).toISOString(), receive_players: [{ player_id: "wr1", name: "W1", position: "WR", value: 5000 }] }),
    ];
    const book = buildOwnerBook({ ...input, attempts, detailLeagues: new Set(["L1"]) });
    const t = book.team("L1", 2)!;
    expect(t.withUser).toMatchObject({ sent: 2, accepted: 1, silent: 1, received: 2 });
    const kinds = t.asks.map((a) => `${a.kind}:${a.ref}`).sort();
    expect(kinds).toEqual(["asked:2027 Round 1", "asked:my2", "move:wr2"]);
    // An offered player's chance is lifted and he isn't "hard to pry".
    const wr2 = t.players.get("wr2")!;
    expect(wr2.askedToMove).toBe(true);
    expect(wr2.hard).toBe(false);
    // An RB ask closes once he trades for an RB after it (rb2 came 30 days ago, the ask was 20).
    const later = buildOwnerBook({ ...input, attempts, trades: [...trades, trade("L1", 5, [2, 3], { adds: { rb1: 2 } })] });
    expect(later.team("L1", 2)!.asks.some((a) => a.ref === "my2")).toBe(false);
    // The owner across leagues adds up the record.
    expect(book.owner("o2")!.withUser.sent).toBe(2);
    expect(book.owner("o2")!.guys.map((g) => g.id).sort()).toEqual(["qb1", "rb1"]);
  });

  it("keeps hand-noted asks until they expire or settle", () => {
    const notes = [
      { leagueId: "L1", rosterId: 2, kind: "position" as const, ref: "QB", expires: new Date(NOW + 10 * DAY).toISOString() },
      { leagueId: "L1", rosterId: 2, kind: "move" as const, ref: "te1", expires: new Date(NOW + 10 * DAY).toISOString() },
      { leagueId: "L1", rosterId: 2, kind: "move" as const, ref: "gone", expires: new Date(NOW + 10 * DAY).toISOString() },
      { leagueId: "L1", rosterId: 2, kind: "asked" as const, ref: "my1", expires: new Date(NOW - DAY).toISOString() },
    ];
    const t = buildOwnerBook({ ...input, notes }).team("L1", 2)!;
    expect(t.asks.map((a) => `${a.kind}:${a.ref}:${a.source}`).sort()).toEqual(["move:te1:note", "position:QB:note"]);
  });

  it("lists the user's players he holds elsewhere", () => {
    const withMine = [
      league("L1", [[1, "me", ["my1", "my2"]], [2, "o2", ["qb1"]]]),
      league("L2", [[1, "o2", ["my1"]], [2, "me", []]]),
    ];
    const t = buildOwnerBook({ ...input, leagues: withMine, detailLeagues: new Set(["L1"]) }).team("L1", 2)!;
    expect(t.minesHeHolds).toEqual([{ id: "my1", held: 1, of: 1 }]);
    expect(buildOwnerBook({ ...input, leagues: withMine }).team("L1", 1)!.mine).toBe(true);
  });

  it("says nothing it can't know early in a season", () => {
    const early = Date.UTC(2026, 1, 25);
    const t = buildOwnerBook({ ...input, now: early, trades: [] }).team("L1", 2)!;
    expect(t.grade).toBeNull();
    expect(t.appetite).toBe(1);
    expect(t.expected60).toBe(0);
  });
});

describe("the record with the user (Finder rework stage 23)", () => {
  const leagues = [
    league("L1", [[1, "me", ["my1"]], [2, "o2", ["qb1"]], [3, "o3", []]]),
    league("L2", [[4, "me", []], [5, "o2", []]]),
  ];
  const trades: OwnerTrade[] = [
    trade("L1", 50, [1, 2], { creator: "o2" }),
    trade("L1", 20, [1, 2], { creator: "me" }),
    trade("L2", 10, [4, 5], { creator: "o2" }),
    trade("L1", 5, [2, 3], { creator: "o3" }),
  ];
  const input: OwnerBookInput = { leagues, trades, now: NOW, players, values: {}, myOwnerId: "me" };

  it("counts completed trades with the user from the trades themselves, with who proposed", () => {
    const book = buildOwnerBook(input);
    const here = book.team("L1", 2)!;
    expect(here.deals.here).toBe(2);
    expect(here.deals.anywhere).toBe(3);
    expect(here.deals.proposedByHim).toBe(2);
    expect(here.deals.last).toBe(NOW - 10 * DAY);
    // The same owner's team in the other league carries the same record across leagues.
    expect(book.team("L2", 5)!.deals).toMatchObject({ here: 1, anywhere: 3 });
    // An owner the user never traded with, and the user's own team.
    expect(book.team("L1", 3)!.deals).toEqual({ here: 0, anywhere: 0, proposedByHim: 0, last: null });
    expect(book.team("L1", 1)!.deals.anywhere).toBe(0);
  });

  it("doesn't count a completed trade logged from the Trade Log as an offer he said yes to", () => {
    const attempts = [
      // The old button: an accepted Finder offer "sent by me" with no answer date.
      attempt({ source: "FINDER", status: "ACCEPTED", resolved_at: null }),
      // The new one.
      attempt({ source: "TRADE_LOG", status: "ACCEPTED", initiated_by: "THEM" }),
      // An offer marked accepted from the Attempts tab.
      attempt({ source: "FINDER", status: "ACCEPTED", resolved_at: new Date(NOW - 9 * DAY).toISOString() }),
      attempt({ status: "DECLINED" }),
    ];
    const w = buildOwnerBook({ ...input, attempts }).team("L1", 2)!.withUser;
    expect(w.sent).toBe(2);
    expect(w.accepted).toBe(1);
    expect(w.received).toBe(0);
    expect(w.last).not.toBeNull();
  });
});
