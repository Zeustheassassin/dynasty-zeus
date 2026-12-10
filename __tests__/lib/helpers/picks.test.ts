import { describe, it, expect } from "vitest";
import {
  getPickValueKey,
  getStoredPickValue,
  isSnakeDraft,
  getDraftRoundSlot,
  rookieDraftRoundCount,
  applyPickValueOverrides,
  extendPickRounds,
  pickValueDefaults,
  leaguePickRounds,
  buildLeaguePickPool,
  cleanPickValueOverrides,
  nextPickValueClass,
  pickBandForSlot,
  slotValueFrom,
  userSlotCurveRounds,
  pickSeasonWindow,
  pickViaLabel,
  sortOwnerPicks,
} from "@/lib/helpers/picks";
import type { LeagueStartupPicks } from "@/lib/helpers/kickerPicks";
import type { SleeperDraft, SleeperRoster, SleeperTradedPick } from "@/lib/types";
import { CURRENT_YEAR } from "@/lib/helpers/season";

// Fixtures use the same NFL-season-year source the code compares against, so
// "current-year" assertions hold year-round (incl. the Jan/Feb rollover window).
const CY = CURRENT_YEAR;
const NY = String(Number(CURRENT_YEAR) + 1);

// ── getPickValueKey ──────────────────────────────────────────────────

describe("getPickValueKey", () => {
  it("returns slot-format key for a current-year pick with a known slot", () => {
    expect(getPickValueKey({ season: CY, round: 1, slot: "1.04" })).toBe(`${CY}-1.04`);
  });

  it("returns round-format key for a current-year pick with no slot", () => {
    expect(getPickValueKey({ season: CY, round: 2 })).toBe(`${CY}-2`);
  });

  it("returns round-format key for a current-year pick with a slot that has no dot", () => {
    expect(getPickValueKey({ season: CY, round: 1, slot: "7" })).toBe(`${CY}-1`);
  });

  // Until 2026-12-10 a slot counted only in the current season (no pick outside it carried one). A kicker pick does:
  // a January startup's picks are next season's by the app's calendar, each at an exact place (startup plan S3).
  it("returns slot-format key for a pick of any season whose slot is set", () => {
    expect(getPickValueKey({ season: NY, round: 1, slot: "1.03" })).toBe(`${NY}-1.03`);
    expect(getPickValueKey({ season: NY, round: 1, slot: "1" })).toBe(`${NY}-1`);
    expect(getPickValueKey({ season: NY, round: 1 })).toBe(`${NY}-1`);
  });

  it("handles numeric season values", () => {
    const numCY = Number(CY);
    expect(getPickValueKey({ season: numCY, round: 3 })).toBe(`${CY}-3`);
  });
});

// ── getStoredPickValue ───────────────────────────────────────────────

describe("getStoredPickValue", () => {
  it("returns exact slot value when present", () => {
    const pickValues = { [`${CY}-1.04`]: 800, [`${CY}-1`]: 600 };
    const pick = { season: CY, round: 1, slot: "1.04" };
    expect(getStoredPickValue(pickValues, pick)).toBe(800);
  });

  it("falls back to round key when slot key is missing", () => {
    const pickValues = { [`${CY}-1`]: 600 };
    const pick = { season: CY, round: 1, slot: "1.09" };
    // slot key "2026-1.09" not present → falls back to "2026-1"
    expect(getStoredPickValue(pickValues, pick)).toBe(600);
  });

  it("returns 0 when neither key exists", () => {
    const pick = { season: NY, round: 2 };
    expect(getStoredPickValue({}, pick)).toBe(0);
  });

  it("returns round-format value for future-year picks", () => {
    const pickValues = { [`${NY}-1`]: 1200 };
    const pick = { season: NY, round: 1 };
    expect(getStoredPickValue(pickValues, pick)).toBe(1200);
  });
});

// ── isSnakeDraft ─────────────────────────────────────────────────────

describe("isSnakeDraft", () => {
  it("returns true when top-level type is 'snake'", () => {
    expect(isSnakeDraft({ type: "snake" })).toBe(true);
  });

  it("returns true when settings.type is 'snake'", () => {
    expect(isSnakeDraft({ settings: { type: "snake" } })).toBe(true);
  });

  it("returns true when settings.draft_type is 'snake'", () => {
    expect(isSnakeDraft({ settings: { draft_type: "snake" } })).toBe(true);
  });

  it("returns true when metadata.type is 'snake'", () => {
    expect(isSnakeDraft({ metadata: { type: "snake" } })).toBe(true);
  });

  it("returns true when metadata.draft_type is 'snake'", () => {
    expect(isSnakeDraft({ metadata: { draft_type: "snake" } })).toBe(true);
  });

  it("returns false for a linear draft type", () => {
    expect(isSnakeDraft({ type: "linear" })).toBe(false);
  });

  it("returns false for an empty draft object", () => {
    expect(isSnakeDraft({})).toBe(false);
  });

  it("is case-insensitive (SNAKE → true)", () => {
    expect(isSnakeDraft({ type: "SNAKE" })).toBe(true);
  });
});

// ── getDraftRoundSlot ────────────────────────────────────────────────

describe("getDraftRoundSlot", () => {
  const snakeDraft = { type: "snake" };
  const linearDraft = { type: "linear" };

  it("returns slot unchanged for a linear draft in any round", () => {
    expect(getDraftRoundSlot(linearDraft, 1, 3, 10)).toBe(3);
    expect(getDraftRoundSlot(linearDraft, 2, 3, 10)).toBe(3);
  });

  it("returns slot unchanged for odd rounds in a snake draft", () => {
    expect(getDraftRoundSlot(snakeDraft, 1, 3, 10)).toBe(3);
    expect(getDraftRoundSlot(snakeDraft, 3, 4, 12)).toBe(4);
  });

  it("reverses slot for even rounds in a snake draft", () => {
    // totalTeams - slot + 1 = 10 - 3 + 1 = 8
    expect(getDraftRoundSlot(snakeDraft, 2, 3, 10)).toBe(8);
    // 12 - 1 + 1 = 12
    expect(getDraftRoundSlot(snakeDraft, 2, 1, 12)).toBe(12);
  });

  it("returns baseSlot as-is when baseSlot is 0", () => {
    expect(getDraftRoundSlot(snakeDraft, 2, 0, 10)).toBe(0);
  });

  it("returns baseSlot as-is when totalTeams < 2", () => {
    expect(getDraftRoundSlot(snakeDraft, 2, 3, 1)).toBe(3);
  });
});

// Pick Values' round count (2026-10-11): the Live Draft Board — the only thing that loads a draft —
// is blank in Weeks 1–17, so the league's own draft_rounds setting stands in rather than a flat 4.
describe("rookieDraftRoundCount", () => {
  it("prefers the loaded draft's rounds, from settings or the top level", () => {
    expect(rookieDraftRoundCount({ settings: { rounds: 3 } }, { draft_rounds: 5 })).toBe(3);
    expect(rookieDraftRoundCount({ rounds: 5 }, { draft_rounds: 4 })).toBe(5);
  });

  it("falls back to the league's draft_rounds when no draft is loaded", () => {
    expect(rookieDraftRoundCount(null, { draft_rounds: 3 })).toBe(3);
    expect(rookieDraftRoundCount(undefined, { draft_rounds: 6 })).toBe(6);
  });

  it("skips a startup-sized or missing count, ending at 4", () => {
    expect(rookieDraftRoundCount({ settings: { rounds: 25 } }, { draft_rounds: 3 })).toBe(3);
    expect(rookieDraftRoundCount({ settings: { rounds: 25 } }, null)).toBe(4);
    expect(rookieDraftRoundCount(null, { draft_rounds: 0 })).toBe(4);
    expect(rookieDraftRoundCount(null, null)).toBe(4);
  });
});

// 10/30: the user's own pick values (Draft Hub → Pick Values) layered over FantasyCalc.
// FantasyCalc currently prices the next class only by Early/Mid/Late band, so the 1.01 and
// the 1.04 cost the same — the gap these overrides exist to fill.
describe("pick value overrides", () => {
  const market: Record<string, number> = {
    "2027-1-early": 4942, "2027-1-mid": 3254, "2027-1-late": 2513, "2027-1": 2926,
    "2027-2-early": 2023, "2027-2-mid": 1682, "2027-2-late": 1444, "2027-2": 1597,
    "2027-3": 1093, "2027-4": 827,
    "2028-1": 2275, "2028-2": 1348,
  };

  it("with no overrides every price FantasyCalc has is untouched (the same object when there is no round to carry on)", () => {
    const out = applyPickValueOverrides(market, {});
    for (const key of Object.keys(market)) expect(out[key]).toBe(market[key]);
    // only rounds 5 and 6 of the class priced through round 4 are added
    expect(Object.keys(out).filter((key) => !(key in market)).sort()).toEqual(["2027-5", "2027-6"]);
    const shallow = { "2028-1": 2275, "2028-2": 1348 };
    expect(applyPickValueOverrides(shallow, {})).toBe(shallow);
    expect(applyPickValueOverrides({}, {})).toEqual({});
  });

  it("slot value falls back from exact slot to band to round", () => {
    expect(slotValueFrom(market, 2027, 1, 1)).toBe(4942);
    expect(slotValueFrom(market, 2027, 1, 6)).toBe(3254);
    expect(slotValueFrom(market, 2027, 1, 12)).toBe(2513);
    expect(slotValueFrom(market, 2027, 3, 1)).toBe(1093);
    expect(slotValueFrom({ ...market, "2027-1.01": 6000 }, 2027, 1, 1)).toBe(6000);
    expect(slotValueFrom(market, 2030, 1, 1)).toBe(0);
  });

  it("an edited 1.01 writes every slot of the class and rebuilds its bands and round average", () => {
    const out = applyPickValueOverrides(market, { "2027-1.01": 9000 });
    expect(out["2027-1.01"]).toBe(9000);
    expect(out["2027-1.02"]).toBe(4942);
    expect(out["2027-1.05"]).toBe(3254);
    expect(out["2027-1.12"]).toBe(2513);
    expect(out["2027-1-early"]).toBe(Math.round((9000 + 4942 * 3) / 4));
    expect(out["2027-1-mid"]).toBe(3254);
    expect(out["2027-1"]).toBe(Math.round((9000 + 4942 * 3 + 3254 * 4 + 2513 * 4) / 12));
    // other rounds of the same class get their slots too, at market prices, so slot lookups
    // (e.g. Draft History's pick equivalents) see the whole class
    expect(out["2027-2.01"]).toBe(2023);
    expect(out["2027-3.07"]).toBe(1093);
    expect(out["2027-2"]).toBe(Math.round((2023 * 4 + 1682 * 4 + 1444 * 4) / 12));
    // later classes untouched
    expect(out["2028-1"]).toBe(2275);
    expect(out["2028-1.01"]).toBeUndefined();
    // FantasyCalc's own map is never mutated
    expect(market["2027-1.01"]).toBeUndefined();
  });

  it("a round override replaces that round's value directly", () => {
    const out = applyPickValueOverrides(market, { "2028-1": 3100 });
    expect(out["2028-1"]).toBe(3100);
    expect(out["2028-2"]).toBe(1348);
    expect(out["2027-1.01"]).toBeUndefined();
  });

  it("cleans stored overrides: bad keys and non-positive values are dropped, values rounded", () => {
    expect(cleanPickValueOverrides({ "2027-1.01": "8500.4", "2028-2": 900, "2027-1-early": 5000, "x": 1, "2027-1.02": 0, "2027-1.03": -5 }))
      .toEqual({ "2027-1.01": 8500, "2028-2": 900 });
    expect(cleanPickValueOverrides(null)).toEqual({});
    expect(cleanPickValueOverrides([1, 2])).toEqual({});
  });

  it("knows which rounds carry the user's own slot curve", () => {
    expect([...userSlotCurveRounds({ "2027-1.01": 9000, "2027-1.02": 7000, "2027-2.05": 2100, "2028-1": 3000 })].sort())
      .toEqual(["2027-1", "2027-2"]);
  });

  it("bands split slots in thirds like the pick cards", () => {
    expect([1, 4, 5, 8, 9, 12].map((s) => pickBandForSlot(s))).toEqual(["early", "early", "mid", "mid", "late", "late"]);
    expect([1, 4, 5, 7, 8, 10].map((s) => pickBandForSlot(s, 10))).toEqual(["early", "early", "mid", "mid", "late", "late"]);
  });

  it("the editor's class is FantasyCalc's nearest priced class", () => {
    expect(nextPickValueClass(market)).toBe("2027");
    expect(nextPickValueClass({ "2028-1-early": 1, "2027-1.01": 1 })).toBe("2027");
  });
});

// 2026-12-09: FantasyCalc prices rounds 1 to 4, so a 5th-round pick read as 0 everywhere (a
// trade for a 5th alone graded as lost by 100%). The user: "a 5th round isnt in fantasycalc so
// it would have to be based on the curve i made with the other picks".
describe("rounds FantasyCalc doesn't price", () => {
  // The user's own 2027 slot values (Pick Values, as saved 2026-12-04) and later classes.
  const MINE_2027 = [
    7900, 6400, 5300, 5000, 4600, 4300, 3800, 3300, 3000, 2800, 2600, 2400,
    2200, 2100, 2000, 1900, 1800, 1750, 1700, 1650, 1600, 1550, 1500, 1450,
    1400, 1350, 1300, 1250, 1200, 1150, 1100, 1075, 1050, 1025, 1000, 975,
    950, 925, 900, 875, 850, 825, 800, 775, 750, 725, 700, 675,
  ];
  const own: Record<string, number> = {
    ...Object.fromEntries(MINE_2027.map((v, i) => [`2027-${Math.floor(i / 12) + 1}.${String((i % 12) + 1).padStart(2, "0")}`, v])),
    "2028-1": 2800, "2028-2": 1700, "2028-3": 1100, "2028-4": 850,
  };
  // FantasyCalc on 2026-12-09: bands for the next class, a round price for the ones after.
  const fc: Record<string, number> = {
    "2027-1-early": 5132, "2027-1-mid": 3380, "2027-1-late": 2656, "2027-1": 2902,
    "2027-2-early": 2178, "2027-2-mid": 1846, "2027-2-late": 1547, "2027-2": 1711,
    "2027-3-early": 1318, "2027-3-mid": 1140, "2027-3-late": 1027, "2027-3": 1098,
    "2027-4-early": 934, "2027-4-mid": 856, "2027-4-late": 792, "2027-4": 838,
    "2028-1": 2325, "2028-2": 1478, "2028-3": 1029, "2028-4": 826,
  };
  const row = (map: Record<string, number>, round: number) => Array.from({ length: 12 }, (_, i) => slotValueFrom(map, 2027, round, i + 1));

  it("carries the user's curve on at the pace its last round fell: 5.01 = 655, 5.12 = 467", () => {
    const out = applyPickValueOverrides(fc, own);
    // (4.12 / 3.12) ^ (1 / 12) a pick = x0.970 after a 4.12 of 675
    expect(row(out, 5)).toEqual([655, 635, 616, 597, 579, 562, 545, 528, 512, 497, 482, 467]);
    expect(row(out, 6)).toEqual([453, 439, 426, 413, 401, 388, 377, 365, 354, 344, 333, 323]);
    expect(out["2027-5"]).toBe(556);
    expect(out["2027-5-early"]).toBe(626);
    expect(out["2027-5-late"]).toBe(490);
    // rounds 1 to 4 are the user's own, untouched
    expect(row(out, 4)).toEqual(MINE_2027.slice(36));
    // never rises from the pick before it
    const all = [1, 2, 3, 4, 5, 6].flatMap((r) => row(out, r));
    all.forEach((v, i) => { if (i > 0) expect(v).toBeLessThanOrEqual(all[i - 1]); });
  });

  it("a class priced by round takes its round before times the next class's step", () => {
    const out = applyPickValueOverrides(fc, own);
    // 2027: 5th 556 on a 4th of 813; the 2028 4th is 850
    expect(out["2027-4"]).toBe(813);
    expect(out["2028-5"]).toBe(Math.round(850 * (556 / 813)));
    expect(out["2028-5"]).toBe(581);
    expect(out["2028-6"]).toBe(402);
    expect(out["2028-5.01"]).toBeUndefined();
  });

  it("with no values of the user's, FantasyCalc's own curve is carried on the same way", () => {
    const out = extendPickRounds(fc);
    expect(applyPickValueOverrides(fc, {})).toEqual(out);
    expect(row(out, 5)[0]).toBe(Math.round(792 * (792 / 1027) ** (1 / 12)));
    expect(row(out, 5)[11]).toBe(Math.round(792 * (792 / 1027)));
    expect(out["2028-5"]).toBeGreaterThan(0);
    expect(out["2028-5"]).toBeLessThan(826);
    // FantasyCalc's own keys are never changed, and its map is never mutated
    for (const key of Object.keys(fc)) expect(out[key]).toBe(fc[key]);
    expect(fc["2027-5"]).toBeUndefined();
    // done once: a map that has the rounds comes back as it is
    expect(extendPickRounds(out)).toBe(out);
  });

  it("only a class priced through round 4 gets a 5th; a price already there is kept", () => {
    expect(extendPickRounds({ "2028-1": 2275, "2028-2": 1348 })).toEqual({ "2028-1": 2275, "2028-2": 1348 });
    const priced = extendPickRounds({ ...fc, "2028-5": 700 });
    expect(priced["2028-5"]).toBe(700);
    expect(priced["2028-6"]).toBeGreaterThan(0);
  });

  it("the user's own 5th goes over the carried one, and the 6th follows it", () => {
    const base = applyPickValueOverrides(fc, own);
    const out = applyPickValueOverrides(fc, { ...own, "2027-5.01": 600, "2027-5.12": 400, "2028-5": 500 });
    expect(out["2027-5.01"]).toBe(600);
    expect(out["2027-5.02"]).toBe(635);
    expect(out["2027-5.12"]).toBe(400);
    expect(out["2027-5"]).toBe(Math.round((600 + 635 + 616 + 597 + 579 + 562 + 545 + 528 + 512 + 497 + 482 + 400) / 12));
    // the 6th carries on from the 5.12 he set (400), not the one carried on (467)
    expect(out["2027-6.01"]).toBeLessThan(400);
    expect(out["2027-6.01"]).toBeLessThan(base["2027-6.01"]);
    expect(out["2028-5"]).toBe(500);
    // rounds 1 to 4 don't move
    expect(row(out, 4)).toEqual(row(base, 4));
    expect(out["2027-1"]).toBe(base["2027-1"]);
  });

  it("the editor's defaults: FantasyCalc where it prices, the curve carried on past it", () => {
    const defaults = pickValueDefaults(fc, { ...own, "2027-5.01": 600 });
    expect(defaults["2027-5.01"]).toBe(655);
    expect(slotValueFrom(defaults, 2027, 1, 1)).toBe(5132);
    expect(defaults["2028-4"]).toBe(826);
    expect(defaults["2028-5"]).toBe(581);
    expect(pickValueDefaults(fc, {})["2027-5.01"]).toBe(extendPickRounds(fc)["2027-5.01"]);
  });

  it("a 5th-round pick reads a value by slot, by band and by round", () => {
    const out = applyPickValueOverrides(fc, own);
    expect(getStoredPickValue(out, { season: "2027", round: 5 })).toBe(556);
    expect(getStoredPickValue(out, { season: "2028", round: 5 })).toBe(581);
    expect(slotValueFrom(out, 2027, 5, 7)).toBe(545);
  });
});

describe("leaguePickRounds", () => {
  it("is the most of this season's rookie draft, the league's setting and the deepest traded pick, 4 to 6", () => {
    expect(leaguePickRounds([], null)).toBe(4);
    expect(leaguePickRounds([], { settings: { rounds: 5 } })).toBe(5);
    expect(leaguePickRounds([], null, 5)).toBe(5);
    expect(leaguePickRounds([{ round: 6 }], { settings: { rounds: 4 } }, 5)).toBe(6);
    expect(leaguePickRounds([], { settings: { rounds: 3 } }, 3)).toBe(4);
  });

  it("leaves a startup-sized count out", () => {
    expect(leaguePickRounds([], { settings: { rounds: 25 } })).toBe(4);
    expect(leaguePickRounds([], { rounds: 30 }, 28)).toBe(4);
    expect(leaguePickRounds([{ round: 14 }], null)).toBe(6);
  });

  it("a league that drafts five rounds has its 5ths in the all-leagues pool from the setting alone", () => {
    const rosters = [1, 2].map((id) => ({ roster_id: id, owner_id: `u${id}`, players: [], settings: {} })) as never;
    const pool = buildLeaguePickPool(rosters, [], [], "overview", null, 5);
    expect(Math.max(...pool.map((p) => p.round))).toBe(5);
    expect(Math.max(...buildLeaguePickPool(rosters, [], [], "overview").map((p) => p.round))).toBe(4);
  });
});

// ── Startups and kicker picks (startup draft plan S3, 2026-12-10) ────

describe("the pick pool in a league with a startup", () => {
  const Y = (n: number) => String(Number(CY) + n);
  const rosters = [1, 2, 3, 4].map((id) => ({ roster_id: id, owner_id: `u${id}`, players: [], settings: {} })) as unknown as SleeperRoster[];
  const startupDraft = (status: string, season = CY) => ({ draft_id: "s", season, status, settings: { rounds: 25, teams: 4 }, draft_order: { u1: 4, u2: 3, u3: 2, u4: 1 } }) as unknown as SleeperDraft;
  const kicker = (n: number, holder: number, takenBy = holder) => {
    const round = Math.ceil(n / 4), inRound = n - (round - 1) * 4;
    return { n, round, inRound, slot: `${round}.0${inRound}`, playerId: `k${n}`, name: `Kicker ${n}`, startupPickNo: 20 + n, startupSlot: "", takenBy, holder, held: "taken" as const };
  };
  const live = (season: string, picks: ReturnType<typeof kicker>[]): LeagueStartupPicks =>
    ({ spent: [], kickerSeasons: [season], live: { season, draftId: "s", teams: 4, rounds: 4, picks }, wantsTrades: false });

  it("a startup that took the rookies retires the season before it is finished; without a read only once it is", () => {
    const spent: LeagueStartupPicks = { spent: [CY], kickerSeasons: [], live: null, wantsTrades: false };
    expect(pickSeasonWindow([startupDraft("drafting")], CY)).toEqual([Y(0), Y(1), Y(2)]);
    expect(pickSeasonWindow([startupDraft("drafting")], CY, spent)).toEqual([Y(1), Y(2), Y(3)]);
    expect(pickSeasonWindow([startupDraft("pre_draft")], CY, spent)).toEqual([Y(1), Y(2), Y(3)]);
    expect(pickSeasonWindow([startupDraft("complete")], CY)).toEqual([Y(1), Y(2), Y(3)]);
  });

  it("a finished kicker startup does not retire the season: the kickers are the rookie draft's picks", () => {
    const kickers: LeagueStartupPicks = { spent: [], kickerSeasons: [CY], live: null, wantsTrades: false };
    expect(pickSeasonWindow([startupDraft("complete")], CY, kickers)).toEqual([Y(0), Y(1), Y(2)]);
    // Once the rookie draft that followed is finished the season is spent, as ever.
    const rookieDone = { draft_id: "r", season: CY, status: "complete", settings: { rounds: 4 } } as unknown as SleeperDraft;
    expect(pickSeasonWindow([rookieDone, startupDraft("complete")], CY, kickers)).toEqual([Y(1), Y(2), Y(3)]);
  });

  it("a season of kicker picks is one pick a kicker taken, at its place, held by who holds the kicker", () => {
    const startup = live(CY, [kicker(1, 3), kicker(2, 3), kicker(3, 1), kicker(4, 2, 4), kicker(5, 4)]);
    // Sleeper's own traded picks for that season are of picks it doesn't carry yet: left out. A later season's count.
    const traded = [
      { season: CY, round: 1, roster_id: 1, owner_id: 2, previous_owner_id: 1 },
      { season: Y(1), round: 1, roster_id: 1, owner_id: 2, previous_owner_id: 1 },
    ] as SleeperTradedPick[];
    for (const mode of ["perLeague", "overview"] as const) {
      const pool = buildLeaguePickPool(rosters, traded, [startupDraft("drafting")], mode, CY, 4, startup);
      const season = pool.filter((p) => p.season === CY);
      expect(season.map((p) => `${p.slot}:${p.owner_id}`)).toEqual(["1.01:3", "1.02:3", "1.03:1", "1.04:2", "2.01:4"]);
      expect(season.every((p) => !!p.kicker)).toBe(true);
      expect(season[3]).toMatchObject({ round: 1, kicker: { n: 4, playerId: "k4", name: "Kicker 4" }, previous_owner_id: 4 });
      // season-round-roster_id stays one key a pick.
      expect(new Set(pool.map((p) => `${p.season}-${p.round}-${p.roster_id}`)).size).toBe(pool.length);
      // The seasons after it are every team's own picks, with Sleeper's trades.
      expect(pool.filter((p) => p.season === Y(1))).toHaveLength(16);
      expect(pool.find((p) => p.season === Y(1) && p.round === 1 && p.roster_id === 1)?.owner_id).toBe(2);
      expect(pool.some((p) => p.season === Y(1) && p.kicker)).toBe(false);
    }
  });

  it("before the first kicker the season has no pick, and the startup's order labels nothing", () => {
    const pool = buildLeaguePickPool(rosters, [], [startupDraft("drafting")], "perLeague", CY, 4, live(CY, []));
    expect(pool.filter((p) => p.season === CY)).toEqual([]);
    expect(pool).toHaveLength(32);
  });

  it("a kicker pick of a season the app's calendar hasn't reached still reads its exact place", () => {
    // A January startup: the league's season is next year's by CURRENT_YEAR.
    const pool = buildLeaguePickPool(rosters, [], [startupDraft("drafting", NY)], "perLeague", NY, 4, live(NY, [kicker(2, 3), kicker(6, 1)]));
    const mine = sortOwnerPicks(pool, 3);
    expect(mine[0]).toMatchObject({ season: NY, slot: "1.02" });
    const values = { [`${NY}-1.02`]: 8200, [`${NY}-1`]: 6000, [`${NY}-2.02`]: 2400, [`${NY}-2`]: 2000 };
    expect(getStoredPickValue(values, mine[0])).toBe(8200);
    expect(getStoredPickValue(values, pool.find((p) => p.kicker?.n === 6)!)).toBe(2400);
    // A place nobody priced (a 14-team league's 1.13) falls back to the round.
    expect(getStoredPickValue(values, { season: NY, round: 1, slot: "1.13" })).toBe(6000);
  });

  it("the rookie draft's order labels the picks, not the startup's, whichever Sleeper lists first", () => {
    const rookie = { draft_id: "r", season: CY, status: "pre_draft", type: "linear", settings: { rounds: 4, teams: 4 }, draft_order: { u1: 1, u2: 2, u3: 3, u4: 4 } } as unknown as SleeperDraft;
    for (const drafts of [[rookie, startupDraft("complete")], [startupDraft("complete"), rookie]]) {
      const pool = buildLeaguePickPool(rosters, [], drafts, "perLeague", CY, 4, { spent: [], kickerSeasons: [CY], live: null, wantsTrades: false });
      expect(pool.find((p) => p.season === CY && p.round === 1 && p.roster_id === 1)?.slot).toBe("1.01");
      expect(pool.find((p) => p.season === CY && p.round === 1 && p.roster_id === 4)?.slot).toBe("1.04");
    }
  });

  it("names the kicker in place of a team the pick came from", () => {
    const name = (id: number) => `Team ${id}`;
    expect(pickViaLabel({ roster_id: 2, owner_id: 3, kicker: { n: 2, playerId: "k2", name: "Harrison Butker" } }, name)).toBe(" (K Harrison Butker)");
    expect(pickViaLabel({ roster_id: 2, owner_id: 3 }, name)).toBe(" (via Team 2)");
    expect(pickViaLabel({ roster_id: 3, owner_id: 3 }, name)).toBe("");
  });
});
