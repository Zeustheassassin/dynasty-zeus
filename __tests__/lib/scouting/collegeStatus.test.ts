import { describe, it, expect } from "vitest";
import {
  applyStatusWrite,
  classMovePatch,
  clearStatusWrite,
  collegeStatusItems,
  currentStatus,
  cycleOfDay,
  dayOf,
  matchPastedNames,
  notHimWrite,
  passesStatusFilter,
  pastedName,
  pickRowWrite,
  planPortal,
  portalStatus,
  readCollegeStatus,
  sameSchool,
  schoolMovePatch,
  setStatusWrite,
  shownOrSenior,
  shownStatus,
  statusChecks,
  statusChipText,
  statusCycle,
  statusLine,
  toPortalRows,
  type CollegeStatus,
  type CollegeStatusSaved,
  type PortalRow,
  type StatusDueInputs,
  type StatusProspect,
} from "../../../lib/scouting/collegeStatus";

// Stage W2 of the 2026-12-12 plan: Declared / Returning / Transferred. The silent risk is a transfer saved onto
// the wrong prospect, so most of this file is who the portal list may fill by itself and who it may not.

const CYCLE = 2027;
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

let n = 0;
const prospect = (name: string, position: string, school: string | null, over: Partial<StatusProspect> = {}): StatusProspect =>
  ({ id: `p${++n}`, name, position, school, draft_class_year: 2027, eligible_thru_year: 2028, draft_round: null, overall_rank: null, college_status: null, ...over });

/** CFD's /player/portal row. */
const cfd = (firstName: string, lastName: string, position: string, origin: string | null, destination: string | null = null, over: Record<string, unknown> = {}) =>
  ({ season: CYCLE, firstName, lastName, position, origin, destination, transferDate: "2026-12-08T17:00:00.000Z", rating: null, stars: 3, eligibility: "Immediate", ...over });
const rows = (...raw: ReturnType<typeof cfd>[]): PortalRow[] => toPortalRows(raw, CYCLE);

const byUser = (status: CollegeStatus["status"], over: Partial<CollegeStatus> = {}): CollegeStatusSaved =>
  ({ status: { status, cycle: CYCLE, on: "2026-12-10", by: "user", ...over } });

describe("the cycle", () => {
  it("September on is next year's offseason", () => {
    expect(statusCycle(day(2026, 8, 31))).toBe(2026);
    expect(statusCycle(day(2026, 9, 1))).toBe(2027);
    expect(statusCycle(day(2026, 12, 12))).toBe(2027);
    expect(statusCycle(day(2027, 1, 15))).toBe(2027);
    expect(statusCycle(day(2027, 5, 1))).toBe(2027);
  });

  it("a day's cycle follows the same line", () => {
    expect(cycleOfDay("2026-12-20")).toBe(2027);
    expect(cycleOfDay("2027-01-10")).toBe(2027);
    expect(cycleOfDay("2027-09-02")).toBe(2028);
    expect(cycleOfDay("Dec 20")).toBeNull();
    expect(cycleOfDay(null)).toBeNull();
    expect(dayOf(day(2027, 1, 5))).toBe("2027-01-05");
  });
});

describe("reading what is saved", () => {
  it("drops anything malformed and keeps the rest", () => {
    expect(readCollegeStatus(null)).toEqual({});
    expect(readCollegeStatus([1])).toEqual({});
    expect(readCollegeStatus({ status: { status: "redshirt", cycle: 2027 } })).toEqual({});
    expect(readCollegeStatus({ status: { status: "declared", cycle: "2027" } })).toEqual({});
    expect(readCollegeStatus({ status: { status: "declared", cycle: 2027, on: "soon", by: "x" }, not: ["a", "a", 3, ""] }))
      .toEqual({ status: { status: "declared", cycle: 2027, on: null, by: "user" }, not: ["a"] });
    expect(readCollegeStatus({ status: { status: "transferred", cycle: 2027, on: "2026-12-08", to: " Utah ", from: "Texas A&M", by: "portal", key: "k" } }).status)
      .toEqual({ status: "transferred", cycle: 2027, on: "2026-12-08", to: "Utah", from: "Texas A&M", by: "portal", key: "k" });
  });

  it("only this cycle's status counts, and none once he has a draft result", () => {
    const p = prospect("A Back", "RB", "Texas", { college_status: byUser("returning", { cycle: 2026 }) });
    expect(currentStatus(p, 2027)).toBeNull();
    expect(currentStatus(p, 2026)?.status).toBe("returning");
    const drafted = prospect("B Back", "RB", "Texas", { college_status: byUser("declared"), draft_round: 2 });
    expect(currentStatus(drafted, CYCLE)?.status).toBe("declared");
    expect(shownStatus(drafted, CYCLE)).toBeNull();
  });

  it("the chip and the line", () => {
    expect(statusChipText({ status: "declared", cycle: 2027, on: null, by: "user" })).toBe("Declared");
    expect(statusChipText({ status: "returning", cycle: 2027, on: null, by: "user" })).toBe("Returning");
    expect(statusChipText({ status: "transferred", cycle: 2027, on: null, by: "portal", to: "Utah" })).toBe("→ Utah");
    expect(statusChipText({ status: "transferred", cycle: 2027, on: null, by: "portal", to: null })).toBe("Portal");
    expect(statusLine({ status: "declared", cycle: 2027, on: "2027-01-10", by: "user" })).toBe("Declared for the 2027 draft · Jan 10, 2027 · set by you");
    expect(statusLine({ status: "transferred", cycle: 2027, on: "2026-12-08", by: "portal", to: null, from: "Baylor" }))
      .toBe("In the transfer portal from Baylor for the 2027 season, no new school yet · entered Dec 8, 2026 · from the portal list");
  });

  it("the lists' filter", () => {
    const declared = prospect("A", "WR", "Texas", { college_status: byUser("declared") });
    const none = prospect("B", "WR", "Texas");
    const old = prospect("C", "WR", "Texas", { college_status: byUser("declared", { cycle: 2026 }) });
    expect(passesStatusFilter(declared, "all", CYCLE)).toBe(true);
    expect(passesStatusFilter(declared, "declared", CYCLE)).toBe(true);
    expect(passesStatusFilter(declared, "returning", CYCLE)).toBe(false);
    expect(passesStatusFilter(declared, "none", CYCLE)).toBe(false);
    expect(passesStatusFilter(none, "none", CYCLE)).toBe(true);
    expect(passesStatusFilter(old, "none", CYCLE)).toBe(true);
    expect(passesStatusFilter(old, "declared", CYCLE)).toBe(false);
  });
});

describe("toPortalRows", () => {
  it("keeps QB / RB / WR / TE / ATH of the season, one a player", () => {
    const out = toPortalRows([
      cfd("DJ", "Lagway", "QB", "Baylor"),
      cfd("Big", "Tackle", "OT", "Baylor"),
      cfd("Old", "Season", "WR", "Texas", null, { season: 2026 }),
      cfd("", "Nameless", "WR", "Texas"),
      cfd("Two", "Entries", "wr", "Texas", null, { transferDate: "2026-12-01T17:00:00.000Z" }),
      cfd("Two", "Entries", "WR", "Texas", "Utah", { transferDate: "2026-12-09T17:00:00.000Z" }),
      "junk", null,
    ], CYCLE);
    expect(out.map((r) => `${r.first_name} ${r.last_name}`)).toEqual(["DJ Lagway", "Two Entries"]);
    expect(out[0]).toMatchObject({ season: 2027, key: "djlagway|baylor|qb", position: "QB", origin: "Baylor", destination: null, transfer_date: "2026-12-08T17:00:00.000Z", eligibility: "Immediate" });
    expect(out[1].destination).toBe("Utah");
    expect(toPortalRows({ error: "nope" }, CYCLE)).toEqual([]);
  });

  it("a key reads the same with or without accents and suffixes", () => {
    const [a] = rows(cfd("José", "Peña Jr.", "RB", "San José State"));
    const [b] = rows(cfd("Jose", "Pena", "RB", "San Jose State"));
    expect(a.key).toBe(b.key);
  });
});

describe("sameSchool", () => {
  it("goes by CollegeFootballData's own name when both are known to it", () => {
    expect(sameSchool("Miami", "Miami (OH)")).toBe(false);
    expect(sameSchool("San Jose State", "San José State")).toBe(true);
    expect(sameSchool("Texas A&M", "Texas A&M")).toBe(true);
    expect(sameSchool("Texas", null)).toBe(false);
    expect(sameSchool(null, null)).toBe(false);
  });
});

describe("planPortal: who fills by itself", () => {
  it("his name, his position, the school the row left", () => {
    const p = prospect("DJ Lagway", "QB", "Baylor");
    const list = rows(cfd("DJ", "Lagway", "QB", "Baylor"));
    const plan = planPortal([p], list, CYCLE);
    expect(plan.counts).toEqual({ filled: 1, pick: 0, differs: 0 });
    expect(plan.listed).toBe(1);
    expect(plan.writes).toEqual([{ id: p.id, college_status: { status: { status: "transferred", cycle: 2027, on: "2026-12-08", to: null, from: "Baylor", by: "portal", key: list[0].key } } }]);
  });

  it("or the school it went to, when his school on file is already the new one", () => {
    const p = prospect("Jerome Myles", "WR", "Utah");
    const plan = planPortal([p], rows(cfd("Jerome", "Myles", "WR", "Texas A&M", "Utah")), CYCLE);
    expect(plan.counts.filled).toBe(1);
    expect(plan.writes[0].college_status?.status).toMatchObject({ to: "Utah", from: "Texas A&M" });
  });

  it("a suffix or an accent on either side doesn't stop it", () => {
    const p = prospect("Jason Brown", "RB", "San Jose State");
    const plan = planPortal([p], rows(cfd("Jason", "Brown Jr.", "RB", "San José State")), CYCLE);
    expect(plan.counts.filled).toBe(1);
  });

  it("saves nothing when the stored status already matches the row", () => {
    const list = rows(cfd("DJ", "Lagway", "QB", "Baylor"));
    const p = prospect("DJ Lagway", "QB", "Baylor", { college_status: { status: portalStatus(list[0]) } });
    const plan = planPortal([p], list, CYCLE);
    expect(plan.counts.filled).toBe(1);
    expect(plan.writes).toEqual([]);
  });

  it("follows the row once he picks a school", () => {
    const before = rows(cfd("DJ", "Lagway", "QB", "Baylor"));
    const p = prospect("DJ Lagway", "QB", "Baylor", { college_status: { status: portalStatus(before[0]), not: ["x|y|qb"] } });
    const plan = planPortal([p], rows(cfd("DJ", "Lagway", "QB", "Baylor", "Florida State")), CYCLE);
    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0].college_status).toMatchObject({ status: { to: "Florida State", by: "portal" }, not: ["x|y|qb"] });
  });

  it("never touches a drafted prospect, another position group, or another season's list", () => {
    const drafted = prospect("DJ Lagway", "QB", "Baylor", { draft_round: 1 });
    const corner = prospect("Some Corner", "CB", "Baylor");
    expect(planPortal([drafted, corner], rows(cfd("DJ", "Lagway", "QB", "Baylor"), cfd("Some", "Corner", "ATH", "Baylor")), CYCLE).rows).toEqual([]);
    const p = prospect("DJ Lagway", "QB", "Baylor");
    const lastYear = toPortalRows([cfd("DJ", "Lagway", "QB", "Baylor", null, { season: 2026 })], 2026);
    expect(planPortal([p], lastYear, CYCLE)).toMatchObject({ rows: [], writes: [], listed: 0 });
  });
});

describe("planPortal: who waits for the user", () => {
  it("the same name at another school is a pick, never a fill", () => {
    const p = prospect("Chris Johnson", "WR", "Texas");
    const plan = planPortal([p], rows(cfd("Chris", "Johnson", "WR", "Toledo", "Akron")), CYCLE);
    expect(plan.writes).toEqual([]);
    expect(plan.counts).toEqual({ filled: 0, pick: 1, differs: 0 });
    expect(plan.rows[0].candidates[0]).toMatchObject({ why: "same_name", school: null, samePosition: true, sure: false });
  });

  it("the same name at his school in another position is a pick (ATH included)", () => {
    const p = prospect("Chris Johnson", "WR", "Texas");
    const plan = planPortal([p], rows(cfd("Chris", "Johnson", "ATH", "Texas")), CYCLE);
    expect(plan.writes).toEqual([]);
    expect(plan.rows[0]).toMatchObject({ state: "pick" });
    expect(plan.rows[0].candidates[0]).toMatchObject({ school: "origin", samePosition: false, sure: false });
  });

  it("the same name at another school and another position is somebody else", () => {
    const p = prospect("Chris Johnson", "WR", "Texas");
    expect(planPortal([p], rows(cfd("Chris", "Johnson", "QB", "Toledo")), CYCLE).rows).toEqual([]);
  });

  it("a short first name at his school and position is a pick", () => {
    const rod = prospect("Roderick Robinson II", "RB", "UAB");
    const plan = planPortal([rod], rows(cfd("Rod", "Robinson II", "RB", "UAB")), CYCLE);
    expect(plan.writes).toEqual([]);
    expect(plan.rows[0].candidates[0]).toMatchObject({ why: "nickname", school: "origin", sure: false });
  });

  it("a teammate who only shares a last name, or a near name at another school, isn't offered", () => {
    const p = prospect("Marcus Robinson", "RB", "UAB");
    expect(planPortal([p], rows(cfd("Rod", "Robinson", "RB", "UAB")), CYCLE).rows).toEqual([]);
    const q = prospect("Roderick Robinson", "RB", "Texas");
    expect(planPortal([q], rows(cfd("Rod", "Robinson", "RB", "UAB")), CYCLE).rows).toEqual([]);
  });

  it("two prospects of one name at one school: neither is filled", () => {
    const a = prospect("Chris Johnson", "WR", "Texas");
    const b = prospect("Chris Johnson", "WR", "Texas", { draft_class_year: 2028 });
    const plan = planPortal([a, b], rows(cfd("Chris", "Johnson", "WR", "Texas")), CYCLE);
    expect(plan.writes).toEqual([]);
    expect(plan.counts).toEqual({ filled: 0, pick: 2, differs: 0 });
  });

  it("two rows that both fit him: neither fills", () => {
    const p = prospect("Chris Johnson", "WR", "Texas");
    const plan = planPortal([p], rows(cfd("Chris", "Johnson", "WR", "Texas"), cfd("Chris", "Johnson", "WR", "Toledo", "Texas")), CYCLE);
    expect(plan.writes).toEqual([]);
    expect(plan.rows[0].state).toBe("pick");
    expect(plan.rows[0].candidates).toHaveLength(2);
  });

  it("a row he ruled out is never offered again, and never fills", () => {
    const list = rows(cfd("DJ", "Lagway", "QB", "Baylor"));
    const p = prospect("DJ Lagway", "QB", "Baylor", { college_status: { not: [list[0].key] } });
    expect(planPortal([p], list, CYCLE)).toMatchObject({ rows: [], writes: [] });
  });

  it("a row the user picked by hand is kept in step by its key", () => {
    const first = rows(cfd("Rod", "Robinson II", "RB", "UAB"));
    const rod = prospect("Roderick Robinson II", "RB", "UAB");
    const picked = applyStatusWrite(rod, pickRowWrite(rod, first[0]));
    expect(planPortal([picked], first, CYCLE)).toMatchObject({ counts: { filled: 1, pick: 0, differs: 0 }, writes: [] });
    const later = planPortal([picked], rows(cfd("Rod", "Robinson II", "RB", "UAB", "Memphis")), CYCLE);
    expect(later.writes[0].college_status?.status).toMatchObject({ to: "Memphis", by: "portal" });
  });
});

describe("planPortal: a status set by hand", () => {
  const list = rows(cfd("DJ", "Lagway", "QB", "Baylor", "Florida State"));

  it("is never overwritten; the portal's row shows as differing", () => {
    const p = prospect("DJ Lagway", "QB", "Baylor", { college_status: byUser("returning") });
    const plan = planPortal([p], list, CYCLE);
    expect(plan.writes).toEqual([]);
    expect(plan.counts).toEqual({ filled: 0, pick: 0, differs: 1 });
    expect(plan.rows[0].row?.destination).toBe("Florida State");
  });

  it("a hand-set transfer to the same school, or to one the row doesn't name yet, doesn't differ", () => {
    const same = prospect("DJ Lagway", "QB", "Baylor", { college_status: byUser("transferred", { to: "Florida State", from: "Baylor" }) });
    expect(planPortal([same], list, CYCLE).rows).toEqual([]);
    const open = prospect("DJ Lagway", "QB", "Baylor", { college_status: byUser("transferred", { to: "Miami", from: "Baylor" }) });
    expect(planPortal([open], rows(cfd("DJ", "Lagway", "QB", "Baylor")), CYCLE).rows).toEqual([]);
    const other = prospect("DJ Lagway", "QB", "Baylor", { college_status: byUser("transferred", { to: "Miami", from: "Baylor" }) });
    expect(planPortal([other], list, CYCLE).counts.differs).toBe(1);
  });

  it("last cycle's hand-set status doesn't block this cycle's fill", () => {
    const p = prospect("DJ Lagway", "QB", "Baylor", { college_status: byUser("returning", { cycle: 2026 }) });
    const plan = planPortal([p], list, CYCLE);
    expect(plan.counts.filled).toBe(1);
    expect(plan.writes[0].college_status?.status).toMatchObject({ status: "transferred", cycle: 2027, by: "portal" });
  });
});

describe("planPortal: withdrawals and short reads", () => {
  const entered = rows(cfd("DJ", "Lagway", "QB", "Baylor"));
  const filled = () => prospect("DJ Lagway", "QB", "Baylor", { college_status: { status: portalStatus(entered[0]) } });

  it("a withdrawn row never fills", () => {
    const p = prospect("DJ Lagway", "QB", "Baylor");
    const plan = planPortal([p], rows(cfd("DJ", "Lagway", "QB", "Baylor", null, { eligibility: "Withdrawn" })), CYCLE);
    expect(plan).toMatchObject({ rows: [], writes: [], listed: 0 });
  });

  it("a row that withdrew takes its status back off", () => {
    const p = filled();
    const plan = planPortal([p], rows(cfd("DJ", "Lagway", "QB", "Baylor", null, { eligibility: "Withdrawn" })), CYCLE);
    expect(plan.writes).toEqual([{ id: p.id, college_status: null }]);
    expect(plan.rows).toEqual([]);
  });

  it("a row merely missing from the read leaves the status alone", () => {
    const p = filled();
    const plan = planPortal([p], [], CYCLE);
    expect(plan.writes).toEqual([]);
    expect(plan.rows).toEqual([{ prospect: p, state: "filled", row: null, candidates: [] }]);
  });
});

describe("the user's calls", () => {
  it("a status by hand takes its cycle from the day, else the cycle in view", () => {
    const p = prospect("A Back", "RB", "Texas", { college_status: { not: ["k1"] } });
    expect(setStatusWrite(p, "declared", "2027-01-10", CYCLE).college_status)
      .toEqual({ status: { status: "declared", cycle: 2027, on: "2027-01-10", by: "user" }, not: ["k1"] });
    expect(setStatusWrite(p, "returning", null, CYCLE).college_status?.status).toEqual({ status: "returning", cycle: 2027, on: null, by: "user" });
    expect(setStatusWrite(p, "returning", "2026-01-09", CYCLE).college_status?.status?.cycle).toBe(2026);
    expect(setStatusWrite(p, "transferred", "2026-12-09", CYCLE, " Utah ").college_status?.status)
      .toEqual({ status: "transferred", cycle: 2027, on: "2026-12-09", by: "user", to: "Utah", from: "Texas" });
    expect(setStatusWrite(p, "declared", "2026-12-09", CYCLE, "Utah").college_status?.status).not.toHaveProperty("to");
  });

  it("clearing keeps the rows ruled out; with none, the column goes null", () => {
    const p = prospect("A Back", "RB", "Texas", { college_status: { ...byUser("declared"), not: ["k1"] } });
    expect(clearStatusWrite(p).college_status).toEqual({ not: ["k1"] });
    expect(clearStatusWrite(prospect("B Back", "RB", "Texas", { college_status: byUser("declared") })).college_status).toBeNull();
  });

  it("Not him rules the row out and takes off a status that came from it, but not one set by hand", () => {
    const [row] = rows(cfd("DJ", "Lagway", "QB", "Baylor"));
    const fromPortal = prospect("DJ Lagway", "QB", "Baylor", { college_status: { status: portalStatus(row) } });
    expect(notHimWrite(fromPortal, row.key).college_status).toEqual({ not: [row.key] });
    const byHand = prospect("DJ Lagway", "QB", "Baylor", { college_status: byUser("returning") });
    expect(notHimWrite(byHand, row.key).college_status).toEqual({ ...byUser("returning"), not: [row.key] });
    // And the plan then leaves him alone.
    expect(planPortal([applyStatusWrite(fromPortal, notHimWrite(fromPortal, row.key))], [row], CYCLE)).toMatchObject({ rows: [], writes: [] });
  });

  it("This is him un-rules the row", () => {
    const [row] = rows(cfd("Rod", "Robinson", "RB", "UAB"));
    const p = prospect("Roderick Robinson", "RB", "UAB", { college_status: { not: [row.key, "other"] } });
    expect(pickRowWrite(p, row).college_status).toEqual({ status: portalStatus(row), not: ["other"] });
  });
});

describe("a pasted list", () => {
  it("reads the name off a line", () => {
    expect(pastedName("1. Jeremiah Smith, WR, Ohio State")).toBe("Jeremiah Smith");
    expect(pastedName("WR Jeremiah Smith - Ohio State")).toBe("Jeremiah Smith");
    expect(pastedName("Jeremiah Smith\tOhio State\tWR")).toBe("Jeremiah Smith");
    expect(pastedName("• Jeremiah Smith (Ohio State)")).toBe("Jeremiah Smith");
    expect(pastedName("Jeremiah Smith WR")).toBe("Jeremiah Smith");
  });

  it("matches by name, and tells two of one name apart by the line's school or position", () => {
    const smith = prospect("Jeremiah Smith", "WR", "Ohio State");
    const cj1 = prospect("Chris Johnson", "WR", "Texas");
    const cj2 = prospect("Chris Johnson", "RB", "Toledo");
    const gone = prospect("Drafted Guy", "QB", "Texas", { draft_round: 1 });
    const out = matchPastedNames([
      "1. Jeremiah Smith Jr., WR, Ohio State",
      "Jeremiah Smith",
      "Chris Johnson, RB, Toledo",
      "Chris Johnson",
      "Drafted Guy, QB",
      "Nobody Here, WR",
      "",
      "QBs",
    ].join("\n"), [smith, cj1, cj2, gone]);
    expect(out.matched.map((m) => m.prospect.id)).toEqual([smith.id, cj2.id]);
    expect(out.ambiguous).toEqual([{ line: "Chris Johnson", prospects: [cj1, cj2] }]);
    expect(out.unmatched).toEqual(["Drafted Guy, QB", "Nobody Here, WR"]);
  });
});

describe("statusChecks", () => {
  it("a Returning or Transferred prospect still in the draft's class moves up one; a Declared one outside it moves in", () => {
    const back = prospect("Back Again", "WR", "Texas", { draft_class_year: 2027, eligible_thru_year: 2029, overall_rank: 5, college_status: byUser("returning") });
    const senior = prospect("Sixth Year", "QB", "Syracuse", { draft_class_year: 2027, eligible_thru_year: 2027, overall_rank: 9, college_status: byUser("transferred", { to: null, from: "Syracuse" }) });
    const early = prospect("Early Entry", "RB", "Texas", { draft_class_year: 2028, eligible_thru_year: 2029, overall_rank: 1, college_status: byUser("declared") });
    const fine = prospect("In Class", "RB", "Texas", { draft_class_year: 2027, college_status: byUser("declared") });
    const next = prospect("Next Class", "RB", "Texas", { draft_class_year: 2028, college_status: byUser("returning") });
    const checks = statusChecks([back, senior, early, fine, next], CYCLE);
    expect(checks.classMoves.map((m) => [m.prospect.name, m.toClass, m.raisesEligible])).toEqual([
      ["Early Entry", 2027, false], ["Back Again", 2028, false], ["Sixth Year", 2028, true],
    ]);
    expect(classMovePatch(checks.classMoves[1])).toEqual({ draft_class_year: 2028 });
    expect(classMovePatch(checks.classMoves[2])).toEqual({ draft_class_year: 2028, eligible_thru_year: 2028 });
    expect(checks.withStatus).toHaveLength(5);
  });

  it("a transfer with a new school whose school on file is another", () => {
    const moved = prospect("New School", "WR", "Texas A&M", { draft_class_year: 2028, college_status: byUser("transferred", { to: "Utah", from: "Texas A&M" }) });
    const done = prospect("Already There", "WR", "Utah", { draft_class_year: 2028, college_status: byUser("transferred", { to: "Utah", from: "Texas A&M" }) });
    const open = prospect("No School Yet", "WR", "Texas", { draft_class_year: 2028, college_status: byUser("transferred", { to: null, from: "Texas" }) });
    const checks = statusChecks([moved, done, open], CYCLE);
    expect(checks.schoolMoves.map((m) => m.prospect.name)).toEqual(["New School"]);
    const patch = schoolMovePatch(checks.schoolMoves[0]);
    expect(patch.school).toBe("Utah");
    expect(schoolMovePatch({ ...checks.schoolMoves[0], conference: null })).toEqual({ school: "Utah" });
    expect(schoolMovePatch({ ...checks.schoolMoves[0], conference: "Big 12" })).toEqual({ school: "Utah", conference: "Big 12" });
  });

  it("undecided = the draft class's underclassmen with no status, in rank order", () => {
    const junior = prospect("Junior", "WR", "Texas", { eligible_thru_year: 2028, overall_rank: 12 });
    const unknown = prospect("Unknown Eligibility", "WR", "Texas", { eligible_thru_year: null, overall_rank: 3 });
    const senior = prospect("Senior", "WR", "Texas", { eligible_thru_year: 2027 });
    const nextClass = prospect("Sophomore", "WR", "Texas", { draft_class_year: 2028, eligible_thru_year: 2029 });
    const decided = prospect("Decided", "WR", "Texas", { college_status: byUser("declared") });
    const drafted = prospect("Drafted", "WR", "Texas", { draft_round: 3 });
    const lastYear = prospect("Old Status", "WR", "Texas", { overall_rank: 20, college_status: byUser("returning", { cycle: 2026 }) });
    const checks = statusChecks([junior, unknown, senior, nextClass, decided, drafted, lastYear], CYCLE);
    expect(checks.undecided.map((p) => p.name)).toEqual(["Unknown Eligibility", "Junior", "Old Status"]);
  });
});

describe("collegeStatusItems (Due now)", () => {
  const inp = (over: Partial<StatusDueInputs> = {}): StatusDueInputs => ({
    cycle: 2027, toPick: 0, differs: 0, classMoves: 0, schoolMoves: 0, undecided: 0, withStatus: 0,
    portal: { fetchedAt: "2026-12-12T15:00:00Z", listed: 414 }, missing: false, ...over,
  });
  const unmarked = () => null;

  it("asks for migration 140 and nothing else while it is missing", () => {
    const items = collegeStatusItems(day(2026, 12, 12), inp({ missing: true, toPick: 3 }), unmarked);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: "college_status", cycle: "migration", state: "due", title: "College status: apply migration 140" });
  });

  it("comes due with something to settle and clears itself", () => {
    const [due] = collegeStatusItems(day(2026, 12, 12), inp({ toPick: 2, differs: 1, classMoves: 9, schoolMoves: 1, withStatus: 27 }), unmarked);
    expect(due).toMatchObject({
      key: "college_status", cycle: "2027", state: "due", mark: null,
      title: "College status: 2 portal matches to pick, 1 status the portal disagrees with, 9 prospects in the wrong class for their status",
    });
    expect(due.note).toContain("27 prospects have a status this cycle.");
    expect(due.note).toContain("1 transfer's school on file is still the old one.");
    expect(due.note).toContain("414 QBs / RBs / WRs / TEs in it for 2027.");
    const [one] = collegeStatusItems(day(2026, 12, 12), inp({ classMoves: 1 }), unmarked);
    expect(one.title).toBe("College status: 1 prospect in the wrong class for his status");
    // A school on file to update is said, but never makes it due.
    const [quiet] = collegeStatusItems(day(2026, 12, 12), inp({ schoolMoves: 4, withStatus: 4 }), unmarked);
    expect(quiet).toMatchObject({ state: "waiting", title: "College status (2027)" });
  });

  it("the declarations check: later, soon inside 30 days, due at the deadline, done when marked", () => {
    const state = (now: Date, marked: Parameters<typeof collegeStatusItems>[2] = unmarked) =>
      collegeStatusItems(now, inp({ undecided: 281 }), marked).find((i) => i.key === "declarations")!;
    expect(state(day(2026, 12, 12))).toMatchObject({ state: "later", cycle: "2027", when: "Jan 15, 2027", mark: "done" });
    expect(state(day(2026, 12, 12)).note).toBe("281 underclassmen in your 2027 class have no status yet.");
    expect(state(day(2026, 12, 20)).state).toBe("soon");
    expect(state(day(2027, 1, 15)).state).toBe("due");
    const mark = { at: "2027-01-16T00:00:00Z" } as unknown as ReturnType<Parameters<typeof collegeStatusItems>[2]>;
    expect(state(day(2027, 1, 20), (key, cycle) => (key === "declarations" && cycle === "2027" ? mark : null)).state).toBe("done");
    const none = collegeStatusItems(day(2026, 12, 12), inp(), unmarked).find((i) => i.key === "declarations")!;
    expect(none.note).toBe("Every underclassman in your 2027 class has a status.");
  });
});

describe("a senior out of eligibility reads as Declared (12/14)", () => {
  const senior = (over: Partial<StatusProspect> = {}) => prospect("Umari Hatcher", "WR", "Indiana", { eligible_thru_year: 2027, ...over });

  it("Declared with no status saved, Eligible Thru this cycle or before", () => {
    const s = shownOrSenior(senior(), CYCLE);
    expect(s).toEqual({ status: "declared", cycle: CYCLE, on: null, by: "senior" });
    expect(statusChipText(s!)).toBe("Declared");
    expect(statusLine(s!)).toContain("last year of eligibility");
    expect(shownOrSenior(senior({ eligible_thru_year: 2026 }), CYCLE)?.status).toBe("declared");
    // Never saved: what is stored stays empty.
    expect(shownStatus(senior(), CYCLE)).toBeNull();
  });

  it("not for an underclassman, an unknown Eligible Thru, or once he is drafted", () => {
    expect(shownOrSenior(senior({ eligible_thru_year: 2028 }), CYCLE)).toBeNull();
    expect(shownOrSenior(senior({ eligible_thru_year: null }), CYCLE)).toBeNull();
    expect(shownOrSenior(senior({ draft_round: 3 }), CYCLE)).toBeNull();
  });

  it("a saved status wins: Returning by hand, a list's, last cycle's doesn't count", () => {
    expect(shownOrSenior(senior({ college_status: byUser("returning") }), CYCLE)?.status).toBe("returning");
    expect(shownOrSenior(senior({ college_status: byUser("declared", { by: "list" }) }), CYCLE)?.by).toBe("list");
    expect(shownOrSenior(senior({ college_status: byUser("returning", { cycle: 2026 }) }), CYCLE)?.by).toBe("senior");
  });

  it("the Declared filter takes him; No status doesn't", () => {
    expect(passesStatusFilter(senior(), "declared", CYCLE)).toBe(true);
    expect(passesStatusFilter(senior(), "none", CYCLE)).toBe(false);
    expect(passesStatusFilter(senior({ eligible_thru_year: 2028 }), "none", CYCLE)).toBe(true);
    expect(passesStatusFilter(senior({ college_status: byUser("returning") }), "declared", CYCLE)).toBe(false);
  });
});
