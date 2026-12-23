import { describe, it, expect } from "vitest";
import {
  backToListedPatch, combineMatches, draftYearOf, keptBecause, lineSize, matchCombineSizes, matchPastedList, measuredFact, measuredHeightText,
  measuredShort, measuredTitle, parseCombineSizes, parseMeasuredHeight, sizeChanges,
  fortySourceOf, lineForty, lineSelf, missingOfficial, missingOfficialText, pastedFortyChanges, usualDay,
  type CombineSizeRow, type SizeMatch, type SizeProspect,
} from "@/lib/scouting/measuredSize";
import { matchFortyRows } from "@/lib/scouting/fortyFill";
import { parseHeightInches } from "@/lib/scouting/prospectAge";

// Stage 5 of the 2026-11-26 scouting plan: measured sizes replace the listed
// ones. Combine, then the most recent other measurement, then listed.

const p = (id: string, name: string, extra: Partial<SizeProspect> = {}): SizeProspect => ({
  id, name, position: "RB", school: "Florida", draft_class_year: 2027, height: `6'1"`, weight: 212, ...extra,
});
const sb = (h: number | null, w: number | null, on = "2027-01-27"): SizeMatch =>
  ({ measurement: { source: "senior_bowl", measuredOn: on, heightEighths: h, weight: w } });

describe("heights", () => {
  it("writes eighths as a measured height, reduced", () => {
    expect(measuredHeightText(72 * 8)).toBe(`6'0"`);
    expect(measuredHeightText(72 * 8 + 3)).toBe(`6'0 3/8"`);
    expect(measuredHeightText(70 * 8 + 6)).toBe(`5'10 3/4"`);
    expect(measuredHeightText(71 * 8 + 4)).toBe(`5'11 1/2"`);
  });
  it("reads the formats lists use", () => {
    expect(parseMeasuredHeight("6003")).toBe(72 * 8 + 3);
    expect(parseMeasuredHeight("5106")).toBe(70 * 8 + 6);
    expect(parseMeasuredHeight(`6'0 3/8"`)).toBe(72 * 8 + 3);
    expect(parseMeasuredHeight("6-0 3/8")).toBe(72 * 8 + 3);
    expect(parseMeasuredHeight("6’1”")).toBe(73 * 8);
    expect(parseMeasuredHeight("6-2")).toBe(74 * 8);
    expect(parseMeasuredHeight("72.375")).toBe(72 * 8 + 3);
    expect(parseMeasuredHeight("72 1/2")).toBe(72 * 8 + 4);
  });
  it("drops what isn't a height", () => {
    // 6123: 12 inches; 6018: an eighth of 8; 4110: 4'11", too short to be measured here.
    for (const s of ["", "2027", "6123", "6018", "4110", "6'12\"", "4.45", "228", "10'4\"", "6'0 9/8\"", "abc"]) expect(parseMeasuredHeight(s), s).toBeNull();
  });
  it("every score still reads a measured height to the nearest inch", () => {
    expect(parseHeightInches(`6'0 3/8"`)).toBe(72);
    expect(parseHeightInches(`6'0 1/2"`)).toBe(73);
    expect(parseHeightInches(`5'11 7/8"`)).toBe(72);
    expect(parseHeightInches(`6'2"`)).toBe(74);
  });
});

describe("lineSize", () => {
  it("finds the height and the weight in a pasted line", () => {
    expect(lineSize("Jordan Doe  RB  Florida  6003  228")).toEqual({ heightEighths: 72 * 8 + 3, weight: 228 });
    expect(lineSize(`C.J. Doe, WR, Georgia, 5'11 1/4", 197 lbs`)).toEqual({ heightEighths: 71 * 8 + 2, weight: 197 });
    expect(lineSize("1\tSam Roe\tTE\tIowa\t6-4 5/8\t251")).toEqual({ heightEighths: 76 * 8 + 5, weight: 251 });
  });
  it("skips the other numbers measurement lists carry", () => {
    // Hand 9 1/4, arm 32 1/2, wing 77 3/4, 40 4.45, broad 10'4", bench 22, a year.
    expect(lineSize(`Jordan Doe RB 6003 228 9 1/4 32 1/2 77 3/4 4.45 10'4" 22 2027`)).toEqual({ heightEighths: 72 * 8 + 3, weight: 228 });
  });
  it("keeps a line with only a weight, and drops one with neither", () => {
    expect(lineSize("Jordan Doe 228 lbs")).toEqual({ heightEighths: null, weight: 228 });
    expect(lineSize("Name Pos School Height Weight")).toBeNull();
  });
});

describe("matchPastedList", () => {
  const pool = [
    p("doe", "Jordan Doe"),
    p("cj", "CJ Roe", { position: "WR" }),
    p("lee", "Will Lee", { position: "WR" }),
    p("leesmith", "Will Lee Smith", { position: "TE" }),
    p("young", "Kid Young", { draft_class_year: 2028 }),
    p("twin1", "Sam Twin"), p("twin2", "Sam Twin", { position: "WR" }),
  ];
  const list = [
    "Name  Pos  School  Ht  Wt",
    "Jordan Doe Jr.  RB  Florida  6003  228",
    "C.J. Roe  WR  Georgia  5111  197",
    "Will Lee Smith  TE  Iowa  6044  251",
    "Will Leeson  WR  Ohio  6010  190",
    "Kid Young  RB  Utah  5100  201",
    "Sam Twin  RB  Ohio  5110  205",
    "Big Tackle  OT  Ohio  6050  320",
  ].join("\n");
  const r = matchPastedList(list, pool, "senior_bowl", "2027-01-27");

  it("matches by the whole name, suffixes and punctuation aside, and the longer name wins", () => {
    expect(r.matches.get("doe")?.measurement).toEqual({ source: "senior_bowl", measuredOn: "2027-01-27", heightEighths: 72 * 8 + 3, weight: 228 });
    expect(r.matches.get("cj")?.measurement.weight).toBe(197);
    expect(r.matches.get("leesmith")?.measurement.weight).toBe(251);
    expect(r.matches.has("lee")).toBe(false); // "Will Leeson" isn't Will Lee
  });
  it("leaves a name two prospects share out, and lists a skill player it couldn't place", () => {
    expect(r.ambiguous).toEqual(["Sam Twin  RB  Ohio  5110  205"]);
    expect(r.unmatched).toEqual(["Will Leeson  WR  Ohio  6010  190"]); // the OT isn't worth a look
    expect(r.sized).toBe(7);
  });
  it("unticks a class that doesn't fit the measurement day", () => {
    expect(r.matches.get("young")?.note).toMatch(/2028 class.*2027 draft/);
    expect(r.matches.get("doe")?.note).toBeUndefined();
  });
  it("unticks a line that names a different position", () => {
    const m = matchPastedList("Jordan Doe  LB  Florida  6003  228", pool, "senior_bowl", "2027-01-27");
    expect(m.matches.get("doe")?.note).toMatch(/at LB/);
  });
  it("drops a prospect named on two lines", () => {
    const m = matchPastedList("Jordan Doe 6003 228\nJordan Doe 6004 230", pool, "pro_day", "2027-03-20");
    expect(m.matches.has("doe")).toBe(false);
    expect(m.repeated).toEqual([{ id: "doe", name: "Jordan Doe" }]);
  });
  it("reads a measurement day as its draft", () => {
    expect(draftYearOf("2027-01-27")).toBe(2027);
    expect(draftYearOf("2027-04-20")).toBe(2027);
    expect(draftYearOf("2026-09-01")).toBe(2027);
    expect(draftYearOf("bad")).toBeNull();
  });
});

describe("precedence", () => {
  it("anything replaces a listed size, and the combine replaces anything", () => {
    expect(keptBecause(p("a", "A"), sb(1, 1).measurement)).toBeNull();
    const combine = { source: "combine" as const, measuredOn: null, heightEighths: 1, weight: 1 };
    expect(keptBecause(p("a", "A", { size_source: "pro_day", size_measured_on: "2027-04-01" }), combine)).toBeNull();
  });
  it("nothing replaces the combine; an older measurement doesn't replace a newer one", () => {
    expect(keptBecause(p("a", "A", { size_source: "combine" }), sb(1, 1).measurement)).toMatch(/combine/);
    expect(keptBecause(p("a", "A", { size_source: "pro_day", size_measured_on: "2027-03-20" }), sb(1, 1).measurement)).toMatch(/Pro day, Mar 20, 2027/);
    // Same day or later: replaces (a corrected re-import).
    expect(keptBecause(p("a", "A", { size_source: "senior_bowl", size_measured_on: "2027-01-27" }), sb(1, 1).measurement)).toBeNull();
  });
});

describe("sizeChanges", () => {
  it("the first measurement replaces the listed size and keeps it as listed", () => {
    const { changes, kept } = sizeChanges([p("a", "Jordan Doe")], new Map([["a", sb(72 * 8 + 3, 205)]]));
    expect(kept).toEqual([]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      prospectId: "a", on: true, source: "senior_bowl", from: `6'1" 212 (listed)`, to: `6'0 3/8" 205`,
      patch: { height: `6'0 3/8"`, weight: 205, size_source: "senior_bowl", size_measured_on: "2027-01-27", listed_height: `6'1"`, listed_weight: 212 },
    });
  });
  it("a later one keeps the listed size from before the first", () => {
    const cur = p("a", "A", { height: `6'0 3/8"`, weight: 205, size_source: "senior_bowl", size_measured_on: "2027-01-27", listed_height: `6'1"`, listed_weight: 212 });
    const { changes } = sizeChanges([cur], new Map([["a", combineMatch(72 * 8, 207)]]));
    expect(changes[0].patch).toEqual({ height: `6'0"`, weight: 207, size_source: "combine", size_measured_on: null });
    expect(changes[0].from).toBe(`6'0 3/8" 205 (Senior Bowl, Jan 27, 2027)`);
  });
  it("lists an outranked measurement as kept, and leaves out one already on file", () => {
    const combineOnFile = p("c", "C", { size_source: "combine" });
    const same = p("s", "S", { height: `6'0 3/8"`, weight: 205, size_source: "senior_bowl", size_measured_on: "2027-01-27" });
    const { changes, kept } = sizeChanges([combineOnFile, same], new Map([["c", sb(1, 1)], ["s", sb(72 * 8 + 3, 205)]]));
    expect(changes).toEqual([]);
    expect(kept.map((k) => k.id)).toEqual(["c"]);
  });
  it("the same numbers but a listed mark is a change: it stops PFF overwriting them", () => {
    const { changes } = sizeChanges([p("a", "A", { height: `6'0"`, weight: 205 })], new Map([["a", sb(72 * 8, 205)]]));
    expect(changes[0].patch).toEqual({ size_source: "senior_bowl", size_measured_on: "2027-01-27", listed_height: `6'0"`, listed_weight: 205 });
  });
  it("a field the measurement lacks stays, and a note says so; a match's note unticks it", () => {
    const { changes } = sizeChanges(
      [p("a", "A"), p("b", "B")],
      new Map<string, SizeMatch>([["a", sb(null, 205)], ["b", { ...sb(72 * 8, 205), note: "the list has him at LB" }]]),
    );
    expect(changes[0]).toMatchObject({ on: true, to: `6'1" 205`, note: "no height in it: his stays" });
    expect((changes[0].patch as { height?: string }).height).toBeUndefined();
    expect(changes[1]).toMatchObject({ on: false, note: "the list has him at LB" });
  });
});

function combineMatch(h: number, w: number): SizeMatch {
  return { measurement: { source: "combine", measuredOn: null, heightEighths: h, weight: w } };
}

describe("the combine", () => {
  const csv = [
    "season,draft_year,draft_team,draft_round,draft_ovr,pfr_id,cfb_id,player_name,pos,school,ht,wt,forty,bench,vertical,broad_jump,cone,shuttle",
    "2026,,,,,X,y,Kaytron Allen,RB,Penn St.,5-11,216,,,,,,",
    "2026,,,,,X,y,Fast Guy,WR,\"Miami (FL)\",6-1,190,4.38,,,,,",
    "2026,,,,,X,y,Big Tackle,OT,Ohio St.,6-5,311,,,,,,",
    "2026,,,,,X,y,No Size,TE,Iowa,,,,,,,,",
    "2025,,,,,X,y,Old Back,RB,Utah,5-10,205,4.5,,,,,",
  ].join("\n");

  it("reads every skill player's height and weight, ran or not", () => {
    const { rows, inYear } = parseCombineSizes(csv, 2026);
    expect(inYear).toBe(4);
    expect(rows).toEqual([
      { name: "Kaytron Allen", school: "Penn St.", position: "RB", heightEighths: 71 * 8, weight: 216 },
      { name: "Fast Guy", school: "Miami (FL)", position: "WR", heightEighths: 73 * 8, weight: 190 },
    ]);
    expect(parseCombineSizes(csv, 2027).inYear).toBe(0);
  });
  it("matches at his position in his class, a different school unticked", () => {
    const { rows } = parseCombineSizes(csv, 2026);
    const pool = [
      p("allen", "Kaytron Allen", { school: "Penn State", draft_class_year: 2026 }),
      p("fast", "Fast Guy", { position: "WR", school: "Oregon", draft_class_year: 2026 }),
    ];
    const found = combineMatches(matchFortyRows<CombineSizeRow>(pool, rows, 2026));
    expect(found.get("allen")).toEqual({ measurement: { source: "combine", measuredOn: null, heightEighths: 568, weight: 216 } });
    expect(found.get("fast")?.note).toMatch(/Miami/);
    const { changes } = sizeChanges(pool, found);
    expect(changes.map((c) => [c.prospectId, c.on, c.to])).toEqual([["allen", true, `5'11" 216`], ["fast", false, `6'1" 190`]]);
  });
  it("finds a prospect the combine spells differently, ticked, with its spelling on the line", () => {
    const rows: CombineSizeRow[] = [{ name: "De'Zhaun-Ryan Stribling", school: "Mississippi", position: "WR", heightEighths: 74 * 8, weight: 207 }];
    const pool = [p("s", "De'Zhaun Stribling", { position: "WR", school: "Ole Miss", draft_class_year: 2026, height: "6'2\"", weight: 210 })];
    const found = matchCombineSizes(pool, rows, 2026);
    expect(found.get("s")).toMatchObject({ remark: "the combine spells him De'Zhaun-Ryan Stribling" });
    expect(found.get("s")?.note).toBeUndefined();
    const { changes } = sizeChanges(pool, found);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ on: true, to: `6'2" 207`, note: "the combine spells him De'Zhaun-Ryan Stribling" });
    // Another school: not his row.
    expect(matchCombineSizes([{ ...pool[0], school: "Oklahoma State" }], rows, 2026).size).toBe(0);
  });
  it("matches at another skill position only when the school agrees too", () => {
    const { rows } = parseCombineSizes(csv, 2026);
    const pool = [
      p("allen", "Kaytron Allen", { position: "WR", school: "Penn State", draft_class_year: 2026 }), // the combine: RB, Penn St.
      p("fast", "Fast Guy", { position: "RB", school: "Oregon", draft_class_year: 2026 }),            // the combine: WR, Miami
    ];
    const found = matchCombineSizes(pool, rows, 2026);
    expect([...found.keys()]).toEqual(["allen"]);
    expect(found.get("allen")?.note).toBeUndefined();
  });
});

describe("a pasted combine line", () => {
  it("is undated and skips the draft-cycle check", () => {
    const m = matchPastedList("Jordan Doe 6003 228", [p("doe", "Jordan Doe", { draft_class_year: 2026 })], "combine", "2026-11-27");
    expect(m.matches.get("doe")).toEqual({
      measurement: { source: "combine", measuredOn: null, heightEighths: 72 * 8 + 3, weight: 228 }, line: "Jordan Doe 6003 228",
    });
  });
});

describe("on file", () => {
  const measured = p("a", "A", { height: `6'0 3/8"`, weight: 205, size_source: "senior_bowl", size_measured_on: "2027-01-27", listed_height: `6'1"`, listed_weight: 212 });
  it("says where it was measured and what he was listed at", () => {
    expect(measuredShort(measured)).toBe("SB");
    expect(measuredTitle(measured)).toBe(`Measured: Senior Bowl, Jan 27, 2027. Listed 6'1" 212.`);
    expect(measuredFact(measured)).toBe(`measured at the Senior Bowl (listed 6'1" 212)`);
    expect(measuredTitle(p("b", "B", { size_source: "combine" }))).toBe("Measured: Combine.");
    expect(measuredShort(p("c", "C"))).toBeNull();
    expect(measuredTitle(p("c", "C"))).toBeNull();
    expect(measuredFact(p("c", "C"))).toBeNull();
  });
  it("Back to listed restores the listed size and drops the measurement", () => {
    expect(backToListedPatch(measured)).toEqual({
      height: `6'1"`, weight: 212, size_source: null, size_measured_on: null, listed_height: null, listed_weight: null,
    });
    expect(backToListedPatch(p("n", "N", { size_source: "combine", listed_height: null, listed_weight: null })).height).toBe("");
  });
});

describe("a 40 in a pasted line", () => {
  it("is read only from a source a 40 is run at", () => {
    expect(fortySourceOf("combine")).toBe("combine");
    expect(fortySourceOf("pro_day")).toBe("pro_day");
    expect(fortySourceOf("senior_bowl")).toBeNull();
    expect(fortySourceOf("all_star")).toBeNull();
  });

  it("takes the first time from 4.10 to 5.99, past the other numbers a results line carries", () => {
    // Height in inches, hand, arm, the 40, its 10-yard split, vertical, broad, shuttle, 3-cone.
    expect(lineForty(`Jordan Doe WR 72.375 205 9.25 32.5 4.45 1.52 36.5 10'4" 4.21 6.95`)).toBe(4.45);
    expect(lineForty("C.J. Roe, WR, Georgia, 5'11 1/4\", 197 lbs, 4.5")).toBe(4.5);
    expect(lineForty("Jordan Doe RB 6003 228")).toBeNull();
    expect(lineForty("Slow Guy TE 6.95 7.10 4.05")).toBeNull();
  });

  const pool = [
    p("doe", "Jordan Doe", { position: "WR", draft_class_year: 2026 }),
    p("roe", "CJ Roe", { position: "WR", draft_class_year: 2026 }),
    p("lee", "Sam Lee", { position: "RB", draft_class_year: 2026 }),
  ];

  it("reads the size and the 40 from a pro-day list, and a line with only a 40", () => {
    const m = matchPastedList("Jordan Doe WR 6003 205 4.45\nC.J. Roe 4.52\nSam Lee RB 5110 212", pool, "pro_day", "2026-03-12");
    expect(m.sized).toBe(3);
    expect(m.matches.get("doe")).toMatchObject({ measurement: { source: "pro_day", measuredOn: "2026-03-12", heightEighths: 72 * 8 + 3, weight: 205 }, forty: 4.45 });
    expect(m.matches.get("roe")).toMatchObject({ measurement: { heightEighths: null, weight: null }, forty: 4.52 });
    expect(m.matches.get("lee")?.forty).toBeUndefined();
    // A line with only a 40 measures no size.
    expect(sizeChanges(pool, m.matches).changes.map((c) => c.prospectId)).toEqual(["doe", "lee"]);
  });

  it("reads no 40 from an all-star list", () => {
    const m = matchPastedList("Jordan Doe WR 6003 205 4.45\nC.J. Roe 4.52", pool, "senior_bowl", "2026-01-27");
    expect(m.sized).toBe(1);
    expect(m.matches.get("doe")?.forty).toBeUndefined();
    expect(m.matches.has("roe")).toBe(false);
  });

  it("under a table's header takes the 40 from its column, so a shuttle is never read for a player who didn't run", () => {
    const table = [
      "Player\tPos\tHt\tWt\t40\t10 split\tShuttle\t3-cone",
      "Jordan Doe\tWR\t6003\t205\t4.45\t1.52\t4.21\t6.95",
      "C.J. Roe\tWR\t5110\t197\tDNP\t\t4.18\t6.88",
    ].join("\n");
    const m = matchPastedList(table, pool, "pro_day", "2026-03-12");
    expect(m.matches.get("doe")?.forty).toBe(4.45);
    expect(m.matches.get("roe")?.measurement.weight).toBe(197);
    expect(m.matches.get("roe")?.forty).toBeUndefined();
    // Without the header the same line would give his shuttle.
    expect(matchPastedList("C.J. Roe\tWR\t5110\t197\tDNP\t\t4.18\t6.88", pool, "pro_day", "2026-03-12").matches.get("roe")?.forty).toBe(4.18);
  });

  it("takes the faster of two 40 columns, and reads no 40 under a header that has none", () => {
    const two = "Name\tHt\tWt\t40 (1)\t40 (2)\nJordan Doe\t6003\t205\t4.48\t4.44";
    expect(matchPastedList(two, pool, "pro_day", "2026-03-12").matches.get("doe")?.forty).toBe(4.44);
    const none = "Name\tHt\tWt\tShuttle\nJordan Doe\t6003\t205\t4.21";
    expect(matchPastedList(none, pool, "pro_day", "2026-03-12").matches.get("doe")?.forty).toBeUndefined();
  });
});

describe("a pasted line's own source and day", () => {
  it("reads the day, the source and drops the link", () => {
    expect(lineSelf("Jordan Doe, WR, Florida, 6'0 3/8\", 205, 4.45, pro day, 2026-03-12, https://example.com/2026/03/12/4.31-results")).toEqual({
      text: expect.not.stringContaining("example.com"), day: "2026-03-12", sources: ["pro_day"],
    });
    expect(lineSelf("Jordan Doe 6003 205 Pro-Day 3/12/2026").day).toBe("2026-03-12");
    expect(lineSelf("Jordan Doe 6003 205 combine").sources).toEqual(["combine"]);
    expect(lineSelf("Jordan Doe 6003 205")).toEqual({ text: "Jordan Doe 6003 205", day: null, sources: [] });
    expect(lineSelf("Jordan Doe 6003 205 13/45/2026").day).toBeNull();
  });

  const pool = [p("doe", "Jordan Doe", { position: "WR", draft_class_year: 2026 }), p("roe", "CJ Roe", { position: "WR", draft_class_year: 2026 })];

  it("lets a line's own source and day beat the panel's, and never reads a link or a date as a number", () => {
    const answer = [
      "Name, Position, School, Height, Weight, 40, Source, Date, Link",
      "Jordan Doe, WR, Florida, 6'0 3/8\", 205, 4.45, pro day, 2026-03-12, https://example.com/2026/03/12/cj-roe-4.31-and-228-pounds",
      "C.J. Roe, WR, Georgia, 5'11 1/4\", 197, 4.38, combine, , https://example.com/combine",
    ].join("\n");
    const m = matchPastedList(answer, pool, "senior_bowl", "2026-12-23");
    expect(m.sized).toBe(2);
    expect(m.matches.get("doe")).toMatchObject({ measurement: { source: "pro_day", measuredOn: "2026-03-12", heightEighths: 72 * 8 + 3, weight: 205 }, forty: 4.45 });
    expect(m.matches.get("doe")?.note).toBeUndefined();
    expect(m.matches.get("roe")).toMatchObject({ measurement: { source: "combine", measuredOn: null, heightEighths: 71 * 8 + 2, weight: 197 }, forty: 4.38 });
    expect(m.repeated).toEqual([]); // the link's "cj-roe" is not a second line for him
  });

  it("reads an all-star game by its name", () => {
    expect(lineSelf("Jordan Doe 6003 205 Senior Bowl 2026-01-27").sources).toEqual(["senior_bowl"]);
    expect(lineSelf("Jordan Doe 6003 205 East-West Shrine Bowl").sources).toEqual(["shrine_bowl"]);
    expect(lineSelf("Jordan Doe 6003 205 Hula Bowl").sources).toEqual(["all_star"]);
    // Two of its words for the same source are one source, not two.
    expect(lineSelf("Jordan Doe 6003 205 HBCU Legacy Bowl all-star game").sources).toEqual(["all_star"]);
    const m = matchPastedList("Jordan Doe, WR, Florida, 6'0 3/8\", 205, , Hula Bowl, 2026-01-10", pool, "pro_day", "2026-03-12");
    expect(m.matches.get("doe")).toMatchObject({ measurement: { source: "all_star", measuredOn: "2026-01-10", heightEighths: 72 * 8 + 3, weight: 205 } });
    // No 40 is timed there: a time on an all-star line is not read as one.
    expect(matchPastedList("Jordan Doe 6003 205 4.45 Hula Bowl 2026-01-10", pool, "pro_day", "2026-03-12").matches.get("doe")?.forty).toBeUndefined();
  });

  it("gives a player on a line an event his size from one and his 40 from the other", () => {
    const answer = [
      "Jordan Doe, WR, Florida, 6'0 3/8\", 205, , Senior Bowl, 2026-01-27, https://example.com/sb",
      "Jordan Doe, WR, Florida, , 201, 4.45, pro day, 2026-03-12, https://example.com/pd",
    ].join("\n");
    const m = matchPastedList(answer, pool, "combine", "2026-12-23");
    expect(m.repeated).toEqual([]);
    // The size: the line with a height, though the pro day is later; its weight goes beside the 40 as his weigh-in there.
    expect(m.matches.get("doe")).toMatchObject({
      measurement: { source: "senior_bowl", measuredOn: "2026-01-27", heightEighths: 72 * 8 + 3, weight: 205 },
      forty: 4.45, fortyFrom: { source: "pro_day", measuredOn: "2026-03-12", weight: 201 },
    });
    expect(pastedFortyChanges(pool, m.matches).changes[0]).toMatchObject({ to: "4.45 pro day at 201 lb" });
    // Two full measurements: the later one.
    const later = matchPastedList("Jordan Doe 6003 205 Senior Bowl 2026-01-27\nJordan Doe 6004 201 pro day 2026-03-12", pool, "combine", "2026-12-23");
    expect(later.matches.get("doe")?.measurement).toMatchObject({ source: "pro_day", heightEighths: 72 * 8 + 4, weight: 201 });

    const split = [
      "Jordan Doe, WR, Florida, 6'0 3/8\", 205, , Senior Bowl, 2026-01-27",
      "Jordan Doe, WR, Florida, , , 4.45, pro day, 2026-03-12",
    ].join("\n");
    const s = matchPastedList(split, pool, "combine", "2026-12-23");
    expect(s.matches.get("doe")).toMatchObject({
      measurement: { source: "senior_bowl", measuredOn: "2026-01-27", heightEighths: 72 * 8 + 3, weight: 205 },
      forty: 4.45, fortyFrom: { source: "pro_day", measuredOn: "2026-03-12", weight: null },
    });
    expect(sizeChanges(pool, s.matches).changes[0]).toMatchObject({ source: "senior_bowl", on: true, to: `6'0 3/8" 205` });
    expect(pastedFortyChanges(pool, s.matches).changes[0]).toMatchObject({
      source: "pro_day", measuredOn: "2026-03-12", on: true, to: "4.45 pro day", patch: { forty_time: 4.45, forty_source: "pro_day" },
    });
  });

  it("takes the combine's size over a pro day's and the pro day's 40 when he didn't run at the combine", () => {
    const answer = "Jordan Doe, WR, Florida, 6'0 3/8\", 205, , combine\nJordan Doe, WR, Florida, 6'0 1/2\", 208, 4.45, pro day, 2026-03-12";
    const m = matchPastedList(answer, pool, "senior_bowl", "2026-12-23");
    expect(m.matches.get("doe")).toMatchObject({
      measurement: { source: "combine", measuredOn: null, heightEighths: 72 * 8 + 3, weight: 205 },
      forty: 4.45, fortyFrom: { source: "pro_day", measuredOn: "2026-03-12", weight: 208 },
    });
    // His weigh-in beside the 40 is the pro day's, where he ran it.
    expect(pastedFortyChanges(pool, m.matches).changes[0].patch).toEqual({ forty_time: 4.45, forty_source: "pro_day", forty_weight: 208 });
    // Two lines from the same source are still left out.
    expect(matchPastedList("Jordan Doe 6003 205 pro day\nJordan Doe 6004 208 pro day", pool, "combine", "2026-03-12").repeated).toEqual([{ id: "doe", name: "Jordan Doe" }]);
  });

  it("checks a line's own day against his class, and unticks a line that names two sources", () => {
    const late = matchPastedList("Jordan Doe 6003 205 4.45 pro day 2027-03-12", pool, "pro_day", "2026-03-12");
    expect(late.matches.get("doe")?.note).toMatch(/a 2027-03-12 measurement is for the 2027 draft/);
    const two = matchPastedList("Jordan Doe 6003 205 combine, 4.45 at his pro day", pool, "pro_day", "2026-03-12");
    expect(two.matches.get("doe")).toMatchObject({ measurement: { source: "pro_day" }, note: "the line names two sources: check which the numbers are from" });
  });

  // The user, 2026-12-23: an AI tool's answer was pro days at a dozen schools, three with no date, and the panel
  // stood at Senior Bowl and today. Those three took today's date and came in unticked as "for the 2027 draft".
  it("dates a line with no date about when its event is held in his class year, ticked", () => {
    const m = matchPastedList("Jordan Doe, WR, Florida, 6'0 3/8\", 205, 4.45, pro day, , https://example.com/a", pool, "senior_bowl", "2026-12-23");
    expect(m.matches.get("doe")).toMatchObject({
      measurement: { source: "pro_day", measuredOn: "2026-03-15" }, forty: 4.45,
      remark: "no date on the line: saved as Mar 15, 2026, about when pro days are held",
    });
    expect(m.matches.get("doe")?.note).toBeUndefined();
    const size = sizeChanges(pool, m.matches).changes[0], forty = pastedFortyChanges(pool, m.matches).changes[0];
    expect(size).toMatchObject({ on: true, patch: { size_source: "pro_day", size_measured_on: "2026-03-15" } });
    expect(size.note).toMatch(/no date on the line/);
    expect(forty).toMatchObject({ on: true, patch: { forty_time: 4.45, forty_source: "pro_day" } });
    // The events in the order they are held, so a later one still outranks an earlier one.
    expect((["all_star", "shrine_bowl", "senior_bowl", "pro_day"] as const).map((s) => usualDay(s, 2027)))
      .toEqual(["2027-01-15", "2027-01-25", "2027-01-31", "2027-03-15"]);
    expect(usualDay("combine", 2027)).toBeNull();
    expect(usualDay("pro_day", null)).toBeNull();
  });

  it("puts the panel's date on undated lines from the panel's own event only, and needs no date at all", () => {
    // The panel says Senior Bowl, Jan 27: a line that names no source, or the Senior Bowl, takes that day.
    const three = [...pool, p("lee", "Sam Lee", { draft_class_year: 2026 })];
    const same = matchPastedList("Jordan Doe 6003 205\nC.J. Roe 5110 197 Senior Bowl\nSam Lee RB 5110 212 Shrine Bowl", three, "senior_bowl", "2026-01-27");
    expect(same.matches.get("doe")).toMatchObject({ measurement: { source: "senior_bowl", measuredOn: "2026-01-27" } });
    expect(same.matches.get("doe")?.remark).toBeUndefined();
    expect(same.matches.get("roe")).toMatchObject({ measurement: { source: "senior_bowl", measuredOn: "2026-01-27" } });
    // A line from another event doesn't take the Senior Bowl's day.
    expect(same.matches.get("lee")).toMatchObject({
      measurement: { source: "shrine_bowl", measuredOn: "2026-01-25" }, remark: "no date on the line: saved as Jan 25, 2026, about when the Shrine Bowl is held",
    });
    // No date in the panel: every undated line is dated by its event.
    const blank = matchPastedList("Jordan Doe 6003 205\nC.J. Roe 5110 197 Hula Bowl", pool, "senior_bowl", null);
    expect(blank.matches.get("doe")).toMatchObject({ measurement: { source: "senior_bowl", measuredOn: "2026-01-31" } });
    expect(blank.matches.get("roe")).toMatchObject({ measurement: { source: "all_star", measuredOn: "2026-01-15" } });
    // A deliberate date in another draft cycle is still caught.
    expect(matchPastedList("Jordan Doe 6003 205", pool, "senior_bowl", "2027-01-27").matches.get("doe")?.note).toMatch(/is for the 2027 draft/);
    // The combine stays undated; a prospect with no class has no year to date an undated line in.
    expect(matchPastedList("Jordan Doe 6003 205 combine", pool, "senior_bowl", null).matches.get("doe")?.measurement).toMatchObject({ source: "combine", measuredOn: null });
    const noClass = matchPastedList("Jordan Doe 6003 205 pro day", [p("doe", "Jordan Doe", { draft_class_year: null })], "senior_bowl", null);
    expect(noClass.matches.size).toBe(0);
    expect(noClass.undated).toEqual(["Jordan Doe 6003 205 pro day"]);
  });
});

describe("pastedFortyChanges", () => {
  const match = (source: "combine" | "pro_day", forty: number, weight: number | null = null, extra: Partial<SizeMatch> = {}): SizeMatch =>
    ({ measurement: { source, measuredOn: source === "combine" ? null : "2026-03-12", heightEighths: null, weight }, forty, ...extra });
  const one = (pr: SizeProspect, m: SizeMatch) => pastedFortyChanges([pr], new Map([[pr.id, m]]));

  it("fills a blank, ticked, with the line's weight as his weigh-in there", () => {
    const { changes, kept } = one(p("a", "A"), match("pro_day", 4.45, 205));
    expect(kept).toEqual([]);
    expect(changes).toEqual([expect.objectContaining({
      key: "a|forty", prospectId: "a", source: "pro_day", measuredOn: "2026-03-12", from: "40 blank", to: "4.45 pro day at 205 lb", on: true,
      patch: { forty_time: 4.45, forty_source: "pro_day", forty_weight: 205 },
    })]);
    expect(changes[0].note).toBeUndefined();
  });

  it("never replaces a combine time with a pro day's, and puts the combine's over a pro day's", () => {
    const kept = one(p("a", "A", { forty_time: 4.5, forty_source: "combine" }), match("pro_day", 4.41));
    expect(kept.changes).toEqual([]);
    expect(kept.kept[0].why).toMatch(/his combine 40 is on file \(4\.50\)/);
    const over = one(p("a", "A", { forty_time: 4.41, forty_source: "pro_day", forty_weight: 201 }), match("combine", 4.5));
    expect(over.changes[0]).toMatchObject({ on: true, from: "40 4.41 pro day at 201 lb", to: "4.50 combine" });
    // The pro day's weigh-in doesn't stay beside the combine's time.
    expect(over.changes[0].patch).toEqual({ forty_time: 4.5, forty_source: "combine", forty_weight: null });
  });

  it("leaves a different time from the same place unticked, adds a missing weigh-in, and skips what is on file", () => {
    const differs = one(p("a", "A", { forty_time: 4.48, forty_source: "pro_day" }), match("pro_day", 4.45));
    expect(differs.changes[0]).toMatchObject({ on: false, note: "differs from the pro day time you have" });
    const weighIn = one(p("a", "A", { forty_time: 4.45, forty_source: "pro_day" }), match("pro_day", 4.45, 205));
    expect(weighIn.changes[0]).toMatchObject({ on: true, patch: { forty_time: 4.45, forty_source: "pro_day", forty_weight: 205 } });
    expect(one(p("a", "A", { forty_time: "4.45", forty_source: "pro_day", forty_weight: 205 }), match("pro_day", 4.45, 205)).changes).toEqual([]);
    expect(one(p("a", "A", { forty_time: 4.45, forty_source: "pro_day", forty_weight: 205 }), match("pro_day", 4.45)).changes).toEqual([]);
  });

  it("unticks what the size side would, and reads nothing without a 40 or from an all-star list", () => {
    expect(one(p("a", "A"), match("pro_day", 4.45, null, { note: "the list has him at LB" })).changes[0]).toMatchObject({ on: false, note: "the list has him at LB" });
    expect(one(p("a", "A"), { measurement: { source: "pro_day", measuredOn: "2026-03-12", heightEighths: 576, weight: 205 } }).changes).toEqual([]);
    expect(one(p("a", "A"), { measurement: { source: "senior_bowl", measuredOn: "2026-01-27", heightEighths: 576, weight: 205 }, forty: 4.45 }).changes).toEqual([]);
  });
});

describe("who is missing official numbers", () => {
  const pool = [
    p("te", "Zed Tight", { position: "TE", draft_class_year: 2026 }),
    p("done", "All Done", { position: "WR", draft_class_year: 2026, size_source: "combine", forty_time: 4.4, forty_source: "combine" }),
    p("size", "Needs Size", { position: "WR", draft_class_year: 2026, school: "Ole Miss", forty_time: 4.5, forty_source: "pro_day" }),
    p("forty", "Needs Forty", { position: "RB", draft_class_year: 2026, size_source: "pro_day", size_measured_on: "2026-03-12" }),
    p("next", "Next Year", { position: "QB", draft_class_year: 2027 }),
  ];

  it("lists everyone with no measured size or no timed 40, by class, position and name", () => {
    const rows = missingOfficial(pool);
    expect(rows.map((r) => [r.id, r.size, r.forty])).toEqual([["forty", false, true], ["size", true, false], ["te", true, true], ["next", true, true]]);
    // A listed height and weight and a projected 40 are not official.
    expect(missingOfficial([p("a", "A", { height: "6'2\"", weight: 205 })])).toMatchObject([{ size: true, forty: true }]);
  });

  it("words the list as a request whose answer the paste reads", () => {
    const text = missingOfficialText(missingOfficial(pool.filter((x) => x.draft_class_year === 2026)));
    expect(text).toMatch(/^Find the official measurements for these 2026 NFL draft prospects/);
    expect(text).toContain("Name, Position, School, Height, Weight, 40, Source, Date, Link");
    expect(text).toMatch(/Do not guess\./);
    // A size may come from an all-star game; a 40 only from the combine or a pro day; one line an event.
    expect(text).toMatch(/at an all-star game \(Senior Bowl, Shrine Bowl, Hula Bowl, American Bowl, HBCU Legacy Bowl and the like\)/);
    expect(text).toMatch(/The all-star games don't time a 40: leave it blank on an all-star line\./);
    expect(text).toMatch(/If his height and weight come from one event and his 40 from another, give two lines\./);
    expect(text).toMatch(/Source is one of: combine, pro day, Senior Bowl, Shrine Bowl, Hula Bowl, or the name of the all-star game\./);
    expect(text).toContain("Needs Forty, RB, Florida: 40");
    expect(text).toContain("Needs Size, WR, Ole Miss: height, weight");
    expect(text).toContain("Zed Tight, TE, Florida: height, weight, 40");
    expect(text).not.toContain("All Done");
    // Two classes: each line says which.
    const both = missingOfficialText(missingOfficial(pool));
    expect(both).toMatch(/these 2026 to 2027 NFL draft prospects/);
    expect(both).toContain("Next Year, QB, Florida (2027 class): height, weight, 40");
  });

  it("reads its own answer back as official", () => {
    const answer = "Zed Tight, TE, Florida, 6'4 1/8\", 251, 4.71, pro day, 2026-03-12, https://example.com/a";
    const m = matchPastedList(answer, pool, "senior_bowl", "2026-12-23");
    const size = sizeChanges(pool, m.matches).changes[0], forty = pastedFortyChanges(pool, m.matches).changes[0];
    expect(size).toMatchObject({ on: true, to: `6'4 1/8" 251`, patch: { size_source: "pro_day", size_measured_on: "2026-03-12" } });
    expect(forty).toMatchObject({ on: true, patch: { forty_time: 4.71, forty_source: "pro_day", forty_weight: 251 } });
  });
});
