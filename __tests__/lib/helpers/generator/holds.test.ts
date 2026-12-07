// Holds (the user, 2026-12-05): a turned-down offer held 30 days or to the end of the league's playoffs, an owner's
// hold on one of his players in a league, the user's own holds and the "lower than market" list; and stages D and E
// of the 2026-12-04 answers plan (positional need, what a seller takes).

import { describe, it, expect } from "vitest";
import {
  activeOwnerHold, afterDraftRound3, declineHoldUntil, fantasySeasonEnd, holdDaysLeft, leagueLastWeek, nextSeasonStart,
  ownerHoldKey, ownerHoldKind, ownerHoldOfKind, ownerHoldUntil, DECLINE_HOLD_DAYS, HOLD_NO_END, OWNER_HOLDS,
} from "@/lib/helpers/generator/holds";
import { offerMemory } from "@/lib/helpers/generator/offerMemory";
import {
  keptPlayers, lowPlayers, stanceKind, stanceOfKind, stanceShift, stanceUntil, HOLD_STANCES, MY_STANCES, STANCE_HINT, STANCE_LABEL, THEIR_STANCES,
  type PlayerStances,
} from "@/lib/helpers/generator/stances";
import {
  heldAtLeast, sellerVetWhy, sellingTeam, slotsAt, unneededAt, withoutAnswerRules, GENERATOR_MODEL,
} from "@/lib/helpers/generator/tradeBoard";
import { CUT_TEXT } from "@/lib/helpers/generator/offerCheck";
import type { EngineAsset, PlayerAsset, SideRead, ValueEngine } from "@/lib/helpers/valueEngine/engine";
import type { TradeAttempt } from "@/lib/types";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

describe("the season's dates", () => {
  it("ends the fantasy season the Tuesday after its last week (week 17 of 2026: Sunday Jan 3, 2027)", () => {
    expect(iso(fantasySeasonEnd(Date.parse("2026-12-08T12:00:00Z")))).toBe("2027-01-05T12:00:00.000Z");
    // A league whose playoffs end in week 16.
    expect(iso(fantasySeasonEnd(Date.parse("2026-12-08T12:00:00Z"), 16))).toBe("2026-12-29T12:00:00.000Z");
    // Once it is over, the next one's.
    expect(iso(fantasySeasonEnd(Date.parse("2027-01-10T12:00:00Z")))).toBe("2028-01-04T12:00:00.000Z");
    expect(iso(fantasySeasonEnd(Date.parse("2027-05-01T12:00:00Z")))).toBe("2028-01-04T12:00:00.000Z");
  });
  it("reads the league's last week from its playoff start and playoff teams, week 17 when not known", () => {
    expect(leagueLastWeek({ settings: { playoff_week_start: 15, playoff_teams: 6 } })).toBe(17);
    expect(leagueLastWeek({ settings: { playoff_week_start: 15, playoff_teams: 4 } })).toBe(16);
    expect(leagueLastWeek({ settings: { playoff_week_start: 14, playoff_teams: 8 } })).toBe(16);
    expect(leagueLastWeek({ settings: { playoff_week_start: 16, playoff_teams: 8 } })).toBe(18);
    expect(leagueLastWeek(null)).toBe(17);
    expect(leagueLastWeek({ settings: {} })).toBe(17);
  });
  it("ends round 3 of the NFL draft on its Friday night (2027: first night Thursday April 22)", () => {
    expect(iso(afterDraftRound3(Date.parse("2026-12-05T12:00:00Z")))).toBe("2027-04-24T08:00:00.000Z");
    expect(iso(afterDraftRound3(Date.parse("2027-05-01T12:00:00Z")))).toBe("2028-04-29T08:00:00.000Z");
  });
  it("starts the next NFL season on the Thursday before week 1's Sunday", () => {
    // Labor Day 2027 is Monday September 6: week 1's Sunday is the 12th, opening night the 9th.
    expect(iso(nextSeasonStart(Date.parse("2026-12-05T12:00:00Z")))).toBe("2027-09-09T00:00:00.000Z");
  });
});

describe("a turned-down offer", () => {
  it("is held 30 days, or until the league's playoffs end if sooner (the user: week 14 → the playoffs' end)", () => {
    const week14 = Date.parse("2026-12-08T12:00:00Z");
    expect(declineHoldUntil(week14)).toBe(fantasySeasonEnd(week14));
    expect(declineHoldUntil(week14)).toBeLessThan(week14 + DECLINE_HOLD_DAYS * DAY);
    const march = Date.parse("2027-03-01T12:00:00Z");
    expect(declineHoldUntil(march)).toBe(march + 30 * DAY);
    expect(DECLINE_HOLD_DAYS).toBe(30);
  });
  it("comes back on the board once the season ends, though 30 days haven't passed", () => {
    const answered = Date.parse("2026-12-20T12:00:00Z");
    const a: TradeAttempt = {
      id: "a1", user_id: "u", league_id: "L1", partner_roster_id: 4, partner_name: "Sam",
      give_players: [{ player_id: "m1", name: "M", position: "WR", value: 3000 }], give_picks: [],
      receive_players: [{ player_id: "h1", name: "H", position: "RB", value: 3000 }], receive_picks: [],
      source: "FINDER", initiated_by: "ME", status: "DECLINED", counter_details: null,
      attempted_at: iso(answered - DAY), resolved_at: iso(answered),
    };
    const at = (t: number) => offerMemory({ leagueId: "L1", attempts: [a], k: 1.45, now: t });
    expect(at(Date.parse("2027-01-04T12:00:00Z")).counts.quiet).toBe(1);
    expect(at(Date.parse("2027-01-06T12:00:00Z")).counts.quiet).toBe(0);
  });
});

describe("an owner's hold on one of his players", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  it("runs 30 days, the season, to round 3 of the draft, or never", () => {
    expect(OWNER_HOLDS).toEqual(["now", "season", "draft", "never"]);
    expect(Date.parse(ownerHoldUntil("now", now)) - now).toBe(30 * DAY);
    expect(ownerHoldUntil("season", now)).toBe("2027-01-05T12:00:00.000Z");
    expect(ownerHoldUntil("draft", now)).toBe("2027-04-24T08:00:00.000Z");
    expect(ownerHoldUntil("never", now)).toBe(HOLD_NO_END);
    expect(holdDaysLeft(HOLD_NO_END, now)).toBeNull();
    // As the database writes it back.
    expect(holdDaysLeft("2099-12-31T00:00:00+00:00", now)).toBeNull();
    expect(holdDaysLeft(ownerHoldUntil("now", now), now)).toBe(30);
  });
  it("saves under its own kind", () => {
    for (const h of OWNER_HOLDS) expect(ownerHoldOfKind(ownerHoldKind(h))).toBe(h);
    expect(ownerHoldOfKind("STANCE_WANT")).toBeNull();
    expect(ownerHoldOfKind("OWNER_HOLD_SOMEDAY")).toBeNull();
  });
  it("keeps the Finder from asking that owner for that player, and no one else for anyone else", () => {
    const holds = { [ownerHoldKey(4, "h1")]: { hold: "never" as const, until: HOLD_NO_END }, [ownerHoldKey(5, "h2")]: { hold: "now" as const, until: iso(now - DAY) } };
    const m = offerMemory({ leagueId: "L1", attempts: [], k: 1.45, ownerHolds: holds, now });
    expect(m.avoid(4, "h1")).toBe(true);
    expect(m.avoid(5, "h1")).toBe(false);
    // Run out.
    expect(m.avoid(5, "h2")).toBe(false);
    expect(m.counts.ownerHolds).toBe(1);
    expect(activeOwnerHold(holds, 4, "h1", now)?.hold).toBe("never");
    expect(activeOwnerHold(holds, 5, "h2", now)).toBeNull();
  });
});

describe("the user's own holds and the lower-than-market list", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  it("are stances on the user's own roster (holds) and anyone's (lower than market), saved under their kinds", () => {
    for (const s of HOLD_STANCES) {
      expect(MY_STANCES).toContain(s);
      expect(THEIR_STANCES).not.toContain(s);
      expect(stanceOfKind(stanceKind(s))).toBe(s);
      expect(STANCE_LABEL[s]).toMatch(/^Not trading/);
      expect(STANCE_HINT[s]).toMatch(/never offers him/);
    }
    expect(MY_STANCES).toContain("low");
    expect(THEIR_STANCES).toContain("low");
    expect(stanceOfKind(stanceKind("low"))).toBe("low");
  });
  it("run 30 days, the season, to round 3 of the draft, the next season's start; lower than market has no end", () => {
    expect(Date.parse(stanceUntil("hold30", now)) - now).toBe(30 * DAY);
    expect(stanceUntil("holdseason", now)).toBe("2027-01-05T12:00:00.000Z");
    expect(stanceUntil("holddraft", now)).toBe("2027-04-24T08:00:00.000Z");
    expect(stanceUntil("holdnext", now)).toBe("2027-09-09T00:00:00.000Z");
    expect(stanceUntil("low", now)).toBe("2099-12-31T00:00:00.000Z");
  });
  it("keep a held or wanted player of the user's out of what is offered, and an avoided or lower-than-market player out of what is asked", () => {
    const stances: PlayerStances = {
      a: { stance: "hold30", until: iso(now + DAY) }, b: { stance: "want", until: HOLD_NO_END },
      c: { stance: "avoid", until: iso(now + DAY) }, d: { stance: "low", until: HOLD_NO_END }, e: { stance: "holddraft", until: iso(now - DAY) },
    };
    expect([...keptPlayers(stances, now)].sort()).toEqual(["a", "b"]);
    expect([...lowPlayers(stances, now)].sort()).toEqual(["c", "d"]);
    // In an offer someone sends, a held player of the user's costs 40% over his price; on another roster, nothing.
    const shift = stanceShift(stances, new Set(["a"]), now)!;
    const asset = (id: string) => ({ kind: "player", id } as EngineAsset);
    expect(shift(asset("a"))).toBe(1.4);
    expect(shift(asset("x"))).toBe(1);
    expect(stanceShift(stances, new Set(), now)!(asset("a"))).toBe(1);
    expect(shift(asset("d"))).toBe(0.85);
    expect(shift(asset("c"))).toBe(0.7);
    expect(shift(asset("b"))).toBe(1.15);
  });
});

describe("stage D: he doesn't need that position", () => {
  // A league starting one tight end; his roster holds a TE worth 6,000 and one worth 1,000.
  const tes: Record<string, PlayerAsset> = {
    big: { kind: "player", id: "big", name: "Big", pos: "TE", age: 26, market: 6000 } as PlayerAsset,
    small: { kind: "player", id: "small", name: "Small", pos: "TE", age: 22, market: 1000 } as PlayerAsset,
    mid: { kind: "player", id: "mid", name: "Mid", pos: "TE", age: 26, market: 2000 } as PlayerAsset,
    star: { kind: "player", id: "star", name: "Star", pos: "TE", age: 24, market: 7000 } as PlayerAsset,
    wr: { kind: "player", id: "wr", name: "Wr", pos: "WR", age: 26, market: 2000 } as PlayerAsset,
  };
  const engine = {
    slots: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX"],
    player: (id: string) => tes[id] ?? null,
    team: (id: number) => (id === 1 ? { players: ["big", "small"] } : { players: [] }),
  } as unknown as ValueEngine;
  const rule = GENERATOR_MODEL.posNeed;
  it("ships on, for tight ends", () => {
    expect(rule).toEqual({ rule: true, positions: ["TE"] });
    expect(withoutAnswerRules(GENERATOR_MODEL).posNeed.rule).toBe(false);
    expect(CUT_TEXT.posNeed).toBeTruthy();
  });
  it("counts the slots and the players at least as good", () => {
    expect(slotsAt(engine.slots, "TE")).toBe(1);
    expect(heldAtLeast(engine, 1, "TE", 2000)).toBe(1);
    expect(heldAtLeast(engine, 1, "TE", 2000, new Set(["big"]))).toBe(0);
  });
  it("cuts a tight end sent to a team already set there, a lesser one coming back or not (Pitts for Raridon and a 2nd)", () => {
    expect(unneededAt(engine, 1, [tes.mid], [], rule)?.id).toBe("mid");
    expect(unneededAt(engine, 1, [tes.mid], [tes.small], rule)?.id).toBe("mid");
    // His starter going back: needed.
    expect(unneededAt(engine, 1, [tes.mid], [tes.big], rule)).toBeNull();
    // Better than his starter: needed.
    expect(unneededAt(engine, 1, [tes.star], [], rule)).toBeNull();
    // Another position, the rule off, a team with no tight end: needed.
    expect(unneededAt(engine, 1, [tes.wr], [], rule)).toBeNull();
    expect(unneededAt(engine, 1, [tes.mid], [], { ...rule, rule: false })).toBeNull();
    expect(unneededAt(engine, 2, [tes.mid], [], rule)).toBeNull();
  });
});

describe("stage E: what an owner selling or tanking takes", () => {
  const rule = GENERATOR_MODEL.sellerVet;
  const dir = (d: Partial<NonNullable<SideRead["direction"]>>) => ({ likely: "either", tanking: false, tank: false, ...d }) as SideRead["direction"];
  const p = (pos: string, age: number, market: number) => ({ kind: "player", id: `${pos}${age}`, name: `${pos}${age}`, pos, age, market }) as EngineAsset;
  const pick = { kind: "pick", key: "2028-1-3", market: 3000 } as EngineAsset;
  it("ships on, at 26 for a running back and for the main piece", () => {
    expect(rule).toEqual({ rule: true, rbAge: 26, mainAge: 26 });
    expect(withoutAnswerRules(GENERATOR_MODEL).sellerVet.rule).toBe(false);
    expect(CUT_TEXT.sellerVet).toBeTruthy();
  });
  it("reads an owner as selling by the same signs as otherProfile", () => {
    expect(sellingTeam(dir({ likely: "seller" }))).toBe(true);
    expect(sellingTeam(dir({ tanking: true }))).toBe(true);
    expect(sellingTeam(dir({ tank: true }))).toBe(true);
    expect(sellingTeam(dir({ likely: "buyer" }))).toBe(false);
    expect(sellingTeam(null)).toBe(false);
  });
  it("never sends a seller a second-contract running back, nor a main piece of 26 or older", () => {
    const seller = dir({ likely: "seller" });
    // Kyren Williams, 26, beside Trevor Lawrence.
    expect(sellerVetWhy([p("QB", 27, 6800), p("RB", 26, 2500)], seller, rule)).toBe("rb");
    // Khalil Shakir, 26, alone.
    expect(sellerVetWhy([p("WR", 26, 1300)], seller, rule)).toBe("main");
    // A young main piece with an older throw-in at another position: fine.
    expect(sellerVetWhy([p("WR", 23, 3000), p("WR", 27, 1000)], seller, rule)).toBeNull();
    expect(sellerVetWhy([pick, p("WR", 28, 1000)], seller, rule)).toBeNull();
    expect(sellerVetWhy([p("RB", 25, 2500)], seller, rule)).toBeNull();
    // A buyer takes him; the rule off reads nothing.
    expect(sellerVetWhy([p("RB", 27, 4300)], dir({ likely: "buyer" }), rule)).toBeNull();
    expect(sellerVetWhy([p("RB", 27, 4300)], seller, { ...rule, rule: false })).toBeNull();
  });
});
