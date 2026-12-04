import { describe, it, expect } from "vitest";
import { GAME_STATUS_WINDOW_MS, noteGameStatus, notePractice, readGameStatuses } from "@/lib/projections/liveReport";
import { withLiveStatuses } from "@/lib/server/projectionLiveRun";
import type { EspnInjuryFeed } from "@/lib/projections/inactives";

describe("noteGameStatus", () => {
  it("reads a status stated for the game", () => {
    expect(noteGameStatus("Higgins (hamstring) is listed as questionable for Sunday's game against the Browns after upgrading to full practice participation Friday.")).toBe("Questionable");
    expect(noteGameStatus("Goedert (shoulder) has been ruled out for Sunday's contest in Arizona.")).toBe("Out");
    expect(noteGameStatus("Harrison (hamstring) is listed as questionable for Sunday night's game against the Steelers.")).toBe("Questionable");
    expect(noteGameStatus("Head coach Kevin Stefanski said Friday that Penix is questionable for Sunday's game against the Lions due to a back injury.")).toBe("Questionable");
    expect(noteGameStatus("Smith (knee) is doubtful for Monday night's matchup with the Jets.")).toBe("Doubtful");
    expect(noteGameStatus("Jones (calf) won't play Sunday against the Rams.")).toBe("Out");
  });

  it("doesn't take a practice note, an in-game note or a blank for one", () => {
    expect(noteGameStatus("Kupp (hip) was a limited participant at practice Thursday, John Boyle of the Seahawks' official site reports.")).toBeNull();
    expect(noteGameStatus("Thomas (ankle) is questionable to return to Sunday's game against Cleveland.")).toBeNull();
    expect(noteGameStatus("Ferguson (knee/ankle) didn't take part in Friday's practice.")).toBeNull();
    expect(noteGameStatus("out")).toBeNull();
    expect(noteGameStatus(null)).toBeNull();
  });
});

describe("notePractice", () => {
  it("reads the practice level a note names", () => {
    expect(notePractice("Herbert (concussion) was a full participant in Friday's practice and is listed as questionable for Sunday's game.")).toBe("FP");
    expect(notePractice("Pittman (foot) practiced fully Friday, but he is listed as questionable for Sunday night's game against the Texans.")).toBe("FP");
    expect(notePractice("Tate (shoulder/neck) is listed as questionable for Sunday's game after returning to a full practice Friday.")).toBe("FP");
    expect(notePractice("Jones (ankle) was a limited participant in Thursday's practice.")).toBe("LP");
    expect(notePractice("Mingo (ankle) did not participate at the Cowboys' practice Thursday.")).toBe("DNP");
    expect(notePractice("Ferguson (knee/ankle) didn't take part in Friday's practice.")).toBe("DNP");
  });

  it("leaves it unknown when the note names none, or more than one", () => {
    expect(notePractice("Burrow (ankle) is listed as questionable for Sunday's game against the Browns.")).toBeNull();
    expect(notePractice("Adams (hip) was limited Thursday before returning to a full practice Friday.")).toBeNull();
  });
});

describe("readGameStatuses", () => {
  const kickoff = Date.parse("2026-12-06T18:00:00Z");
  const now = Date.parse("2026-12-04T22:00:00Z");
  const item = (id: string, team: string, status: string, date: string, shortComment: string) => ({
    status, date, shortComment, details: { type: "Hamstring" }, athlete: { links: [{ href: `https://www.espn.com/nfl/player/_/id/${id}/x` }], team: { abbreviation: team } },
  });
  const feed: EspnInjuryFeed = { injuries: [{ injuries: [
    item("1", "CIN", "Questionable", "2026-12-04T20:10Z", "Higgins (hamstring) is listed as questionable for Sunday's game against the Browns after upgrading to full practice participation Friday."),
    item("2", "CIN", "Questionable", "2026-12-04T00:31Z", "Chase (hip) was a limited participant at practice Thursday."),
    item("3", "PHI", "Out", "2026-12-04T21:37Z", "Goedert (shoulder) has been ruled out for Sunday's contest in Arizona."),
    // The tag and the note disagree: not read.
    item("4", "PHI", "Out", "2026-12-04T21:00Z", "Smith (glute) is listed as questionable for Sunday's contest at Arizona."),
    // A note from last week's report.
    item("5", "CIN", "Questionable", "2026-11-27T20:00Z", "Brown (ribs) is listed as questionable for Sunday's game against the Steelers."),
    // No game ahead for his team; an id the crosswalk doesn't know.
    item("6", "KC", "Out", "2026-12-04T20:00Z", "Rice (knee) has been ruled out for Sunday's game."),
    item("7", "CIN", "Doubtful", "2026-12-04T20:00Z", "Gesicki (calf) is doubtful for Sunday's game against the Browns."),
  ] }] };
  const kickoffs = new Map([["CIN", kickoff], ["PHI", kickoff]]);
  const ids = new Map(["1", "2", "3", "4", "5", "6"].map((id) => [id, `g${id}`]));

  it("keeps the statuses stated for the game ahead, posted inside its window", () => {
    const got = readGameStatuses(feed, kickoffs, ids, now);
    expect([...got.keys()].sort()).toEqual(["g1", "g3"]);
    expect(got.get("g1")).toMatchObject({ status: "Questionable", practice: "FP", team: "CIN", injury: "Hamstring" });
    expect(got.get("g3")).toMatchObject({ status: "Out", practice: null });
    expect(kickoff - Date.parse("2026-11-27T20:00Z")).toBeGreaterThan(GAME_STATUS_WINDOW_MS);
  });

  it("reads nothing from a missing feed", () => {
    expect(readGameStatuses(null, kickoffs, ids, now).size).toBe(0);
  });
});

describe("withLiveStatuses", () => {
  const live = new Map([
    ["g1", { status: "Questionable" as const, practice: "FP" as const, at: 1, team: "CIN", injury: "Hamstring", note: "" }],
    ["g2", { status: "Out" as const, practice: null, at: 1, team: "CIN", injury: "Knee", note: "" }],
  ]);
  it("gives a player with no game status on the saved report the one just posted, without marking his team's report posted", () => {
    const saved = new Map([
      ["g1", { report_status: null, practice_status: "Did Not Participate In Practice", report_primary: null, practice_primary: "Hamstring", team: "CIN" }],
      ["g9", { report_status: null, practice_status: "Limited Participation in Practice", team: "CIN" }],
    ]);
    const { report, applied } = withLiveStatuses(saved, live);
    expect(applied.sort()).toEqual(["g1", "g2"]);
    // Friday's level from the note replaces Thursday's saved line; the injury carries over; no team on the row.
    expect(report.get("g1")).toEqual({ report_status: "Questionable", practice_status: "Full", report_primary: "Hamstring", practice_primary: "Hamstring", team: null });
    expect(report.get("g2")).toMatchObject({ report_status: "Out", practice_status: null, report_primary: "Knee", team: null });
    expect(report.get("g9")).toBe(saved.get("g9"));
  });

  it("leaves a status the saved report already has", () => {
    const saved = new Map([["g1", { report_status: "Doubtful", practice_status: "Did Not Participate In Practice", team: "CIN" }]]);
    const { report, applied } = withLiveStatuses(saved, live);
    expect(applied).toEqual(["g2"]);
    expect(report.get("g1")).toBe(saved.get("g1"));
  });
});
