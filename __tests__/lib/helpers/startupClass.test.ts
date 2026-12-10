import { describe, it, expect } from "vitest";
import {
  NEITHER_AFTER_ROUNDS, kickerSlot, myKickerPicks, readStartup, type StartupReadInput,
} from "@/lib/helpers/startupClass";
import fixture from "../../fixtures/startup-kickers-2026-12-10.json";

// Startup draft plan S2 (2026-12-10): what a startup took (kickers that stand for the rookie draft's picks, rookies of
// the class, or neither) and each kicker's rookie pick, "Kicker number 1 is 1.01, Kicker number 2 is 1.02, Kicker
// number 14 is 2.02" (the user, 12/09).

type Row = [number, number, number, string, string];
interface FixtureStartup {
  label: string;
  draft: StartupReadInput["draft"];
  league: StartupReadInput["league"];
  picks: Row[];
  holdersAtConversion?: number[];
}
const asPicks = (rows: readonly Row[]): StartupReadInput["picks"] =>
  rows.map(([pick_no, round, roster_id, position, years_exp], i) => ({
    pick_no, round, roster_id, player_id: `p${i + 1}`, metadata: { position, years_exp, first_name: position, last_name: String(pick_no) },
  }));
const KICKER_STARTUPS = fixture.kickerStartups as unknown as FixtureStartup[];
const ROOKIE_STARTUP = fixture.rookieStartup as unknown as FixtureStartup;

describe("kickerSlot", () => {
  it("numbers the kickers in the order taken through the rookie draft's rounds", () => {
    expect(kickerSlot(1, 12, 4)?.slot).toBe("1.01");
    expect(kickerSlot(2, 12, 4)?.slot).toBe("1.02");
    expect(kickerSlot(12, 12, 4)?.slot).toBe("1.12");
    expect(kickerSlot(14, 12, 4)).toEqual({ round: 2, inRound: 2, slot: "2.02" });
    expect(kickerSlot(48, 12, 4)?.slot).toBe("4.12");
    expect(kickerSlot(49, 12, 4)).toBeNull();
    expect(kickerSlot(0, 12, 4)).toBeNull();
  });
});

describe("readStartup on the user's real startups", () => {
  // Three kicker startups: the team that took kicker N held rookie pick N when the commissioner turned the kickers
  // into Sleeper picks (holdersAtConversion: the rookie draft's own trades with every later pick trade rolled back).
  it.each(KICKER_STARTUPS.map((s) => [s.label, s] as const))("%s: kickers, and kicker N's taker held pick N", (_label, s) => {
    const read = readStartup({ draft: s.draft, league: s.league, picks: asPicks(s.picks) });
    expect(read.auto).toBe("kickers");
    expect(read.basis).toBe("kickers");
    expect(read.kind).toBe("kickers");
    expect(read.rookieRounds).toBe(4);
    expect(read.kickers.length).toBeGreaterThanOrEqual(48);
    const counted = read.kickers.filter((k) => k.slot);
    expect(counted).toHaveLength(48);
    expect(counted.map((k) => k.takenBy)).toEqual(s.holdersAtConversion);
    expect(read.nextSlot).toBeNull();
    // Before the NFL draft a years_exp of 0 is last year's class: never a rookie of this one.
    expect(read.rookiesTaken).toBe(0);
  });

  it("the extra kickers at the very end stand for no pick", () => {
    const extras = KICKER_STARTUPS.map((s) => readStartup({ draft: s.draft, league: s.league, picks: asPicks(s.picks) }).extraKickers);
    expect(extras).toEqual([0, 3, 0]);
    const colosseum = readStartup({ draft: KICKER_STARTUPS[1].draft, league: KICKER_STARTUPS[1].league, picks: asPicks(KICKER_STARTUPS[1].picks) });
    expect(colosseum.kickers.slice(48).map((k) => k.slot)).toEqual([null, null, null]);
    expect(colosseum.kickers.slice(48).every((k) => k.startupPickNo > 380)).toBe(true);
    // Its January pick of last year's rookie (years_exp 0 then) is in the picks, and not counted.
    expect(KICKER_STARTUPS[1].picks.some((p) => p[4] === "0")).toBe(true);
  });

  it("the first kicker of a startup is 1.01 wherever he went in it", () => {
    const s = KICKER_STARTUPS[0];
    const read = readStartup({ draft: s.draft, league: s.league, picks: asPicks(s.picks) });
    expect(read.kickers[0]).toMatchObject({ n: 1, slot: "1.01", startupPickNo: 14, startupSlot: "2.02" });
    expect(read.kickers[13]).toMatchObject({ n: 14, slot: "2.02" });
  });

  it("a startup after the NFL draft that took rookies is the season's only draft", () => {
    const s = ROOKIE_STARTUP;
    const read = readStartup({ draft: s.draft, league: s.league, picks: asPicks(s.picks) });
    expect(read.auto).toBe("rookies");
    expect(read.basis).toBe("rookies");
    expect(read.kickers).toEqual([]);
    expect(read.rookiesTaken).toBeGreaterThan(48);
    expect(read.nextSlot).toBeNull();
  });
});

describe("readStartup before the picks say", () => {
  const SEASON = "2027";
  const FEB = Date.UTC(2027, 1, 10);
  const JUNE = Date.UTC(2027, 5, 10);
  const NO_K = { roster_positions: ["QB", "RB", "WR", "TE", "SUPER_FLEX", "BN"], settings: { draft_rounds: 3 } };
  const WITH_K = { roster_positions: ["QB", "RB", "WR", "TE", "K", "BN"], settings: { draft_rounds: 3 } };
  const draft = (start_time: number | null) => ({ season: SEASON, start_time: start_time as number, settings: { teams: 10, rounds: 25 } });
  const vets = (n: number, from = 1): Row[] => Array.from({ length: n }, (_, i) => [from + i, Math.ceil((from + i) / 10), ((from + i - 1) % 10) + 1, "WR", "4"]);

  it("goes by the timing: before the NFL draft with no K slot, kickers; after it, rookies", () => {
    expect(readStartup({ draft: draft(FEB), league: NO_K, picks: [] })).toMatchObject({ auto: "kickers", basis: "timing", nextSlot: "1.01" });
    expect(readStartup({ draft: draft(JUNE), league: NO_K, picks: [] })).toMatchObject({ auto: "rookies", basis: "timing", nextSlot: null });
    // A lineup with a K slot: its kickers are kickers.
    expect(readStartup({ draft: draft(FEB), league: WITH_K, picks: [] })).toMatchObject({ auto: "ownPicks", basis: "timing" });
    // No start time yet: now.
    expect(readStartup({ draft: draft(null), league: NO_K, picks: [], now: FEB }).auto).toBe("kickers");
    expect(readStartup({ draft: draft(null), league: NO_K, picks: [], now: JUNE }).auto).toBe("rookies");
  });

  it("reads neither only after NEITHER_AFTER_ROUNDS rounds with no kicker and no rookie", () => {
    const early = readStartup({ draft: draft(FEB), league: NO_K, picks: asPicks(vets(10 * NEITHER_AFTER_ROUNDS - 1)) });
    expect(early).toMatchObject({ auto: "kickers", basis: "timing" });
    const late = readStartup({ draft: draft(FEB), league: NO_K, picks: asPicks(vets(10 * NEITHER_AFTER_ROUNDS)) });
    expect(late).toMatchObject({ auto: "ownPicks", basis: "neither", nextSlot: null });
  });

  it("one kicker taken makes it a kicker startup, and the next kicker stands for the next pick", () => {
    const picks = asPicks([...vets(3), [4, 1, 4, "K", "2"], [5, 1, 5, "RB", "1"], [6, 1, 6, "K", "7"]]);
    const read = readStartup({ draft: draft(FEB), league: NO_K, picks });
    expect(read).toMatchObject({ auto: "kickers", basis: "kickers", picksMade: 6, nextSlot: "1.03" });
    expect(read.kickers.map((k) => [k.slot, k.takenBy, k.startupSlot])).toEqual([["1.01", 4, "1.04"], ["1.02", 6, "1.06"]]);
    expect(myKickerPicks(read, new Set([6])).map((k) => k.slot)).toEqual(["1.02"]);
    // In a league with a K slot the same picks hold no kicker picks.
    expect(readStartup({ draft: draft(FEB), league: WITH_K, picks }).kickers).toEqual([]);
  });

  it("a rookie taken after the NFL draft makes it the only draft", () => {
    const picks = asPicks([...vets(2), [3, 1, 3, "WR", "0"]]);
    expect(readStartup({ draft: draft(JUNE), league: NO_K, picks })).toMatchObject({ auto: "rookies", basis: "rookies", rookiesTaken: 1 });
  });

  it("the user's call wins over the picks, which are still read", () => {
    const picks = asPicks([[1, 1, 1, "K", "3"]]);
    const read = readStartup({ draft: draft(FEB), league: NO_K, picks, call: "ownPicks" });
    expect(read).toMatchObject({ auto: "kickers", call: "ownPicks", kind: "ownPicks", nextSlot: null });
    expect(read.kickers).toHaveLength(1);
    expect(readStartup({ draft: draft(JUNE), league: NO_K, picks: [], call: "kickers" })).toMatchObject({ auto: "rookies", kind: "kickers", nextSlot: "1.01" });
  });

  it("a league that doesn't say its rookie rounds gets four", () => {
    expect(readStartup({ draft: draft(FEB), league: { roster_positions: [] }, picks: [] }).rookieRounds).toBe(4);
    expect(readStartup({ draft: draft(FEB), league: null, picks: [] }).rookieRounds).toBe(4);
  });
});
