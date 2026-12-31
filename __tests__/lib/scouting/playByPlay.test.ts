import { describe, expect, it } from "vitest";
import {
  buildPlayByPlay, carryLine, catchYardsFromText, chartedCounts, eventIdFromLink, inGameOrder, matchAthlete, pbpQueue, playLabel, runMarks,
  runMarksLabel, runTagValues, runYardsFromText, type PbpPlay,
} from "../../../lib/scouting/playByPlay";

// ESPN's shapes, cut down to what the reader takes. Texts are real ones (WMU–EMU 2026, LSU–Baylor 2024, Ohio State–Texas 2025).
const athlete = (id: string) => ({ $ref: `http://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons/2026/athletes/${id}?lang=en` });
let seq = 0;
const play = (type: string, text: string, down: number, distance: number, statYardage: number, parts: [string, string][] = [], extra: object = {}) => ({
  id: `p${++seq}`,
  type: { text: type },
  text,
  period: { number: 1 },
  clock: { displayValue: "9:37" },
  statYardage,
  start: { down, distance, downDistanceText: `${down} & ${distance} at WMU 38`, shortDownDistanceText: `${down} & ${distance}`, possessionText: "WMU 38" },
  participants: parts.map(([type, id]) => ({ type, athlete: athlete(id) })),
  ...extra,
});

const summary = {
  header: { competitions: [{ competitors: [{ homeAway: "home", team: { abbreviation: "WMU" } }, { homeAway: "away", team: { abbreviation: "EMU" } }] }] },
  boxscore: {
    players: [{
      team: { abbreviation: "WMU" },
      statistics: [
        {
          name: "rushing", keys: ["rushingAttempts", "rushingYards"],
          athletes: [
            { athlete: { id: "6", displayName: "Jalen Buckley", firstName: "Jalen", lastName: "Buckley", jersey: "6" }, stats: ["20", "140"] },
            { athlete: { id: "12", displayName: "Broc Lowry", firstName: "Broc", lastName: "Lowry", jersey: "12" }, stats: ["10", "57"] },
            { athlete: { id: "28", displayName: "James Peoples", firstName: "James", lastName: "Peoples", jersey: "20" }, stats: ["3", "9"] },
            { athlete: { id: "4", displayName: "CJ Donaldson Jr.", firstName: "CJ", lastName: "Donaldson Jr.", jersey: "4" }, stats: ["2", "5"] },
          ],
        },
        { name: "receiving", keys: ["receptions"], athletes: [{ athlete: { id: "6", displayName: "Jalen Buckley", jersey: "6" }, stats: ["1"] }] },
        { name: "passing", keys: ["completions"], athletes: [{ athlete: { id: "99", displayName: "Nobody Here" }, stats: ["1"] }] },
      ],
    }],
  },
};

describe("runYardsFromText", () => {
  it.each([
    ["(09:44) Shotgun #6 J.Buckley rush left for 5 yards gain to the WMU43 (#33 C.Evans; #29 D.Rogers)", 5],
    ["(04:09) Shotgun #6 J.Buckley rush middle for 2 yards loss to the EMU18", -2],
    ["(13:27) Shotgun #6 J.Buckley rush middle for 0 yards to the EMU09", 0],
    ["(06:15) Shotgun #6 J.Buckley rush middle for 1 yard gain to the EMU00 TOUCHDOWN, clock 06:11", 1],
    ["Josh Williams run for 5 yds to the LSU 37", 5],
    ["Arch Manning run for 1 yd to the TEX 35 for a 1ST down", 1],
    ["Caden Durham run for no gain to the BAY 30", 0],
    ["Dawson Pendergrass run for a loss of 4 yards to the LSU 44", -4],
    ["CJ Donaldson Jr 1 Yd Run (Jayden Fielding Kick)", 1],
    ["Jackson Arnold run for 24 yds for a TD (Alex McPherson KICK)", 24],
  ])("%s", (text, yards) => {
    expect(runYardsFromText(text)).toBe(yards);
  });

  it("reads the run, not the penalty that moved the ball", () => {
    // The scorer books this one as 9 (holding at the spot); the run went 23.
    expect(runYardsFromText("(01:40) No Huddle-Shotgun #3 E.Wilson III rush left for 23 yards gain (9) to the LSU39 (#5 R.Hanafin), out of bounds PENALTY LSU Holding (#88 M.Elzy) 10 yards from LSU25 to LSU15")).toBe(23);
    expect(runYardsFromText("Jackson Arnold run for 13 yds to the BAY 47 Auburn Penalty, Offensive Holding (Perry Thompson) to the AUB 43")).toBe(13);
    expect(runYardsFromText("(06:49) No Huddle-Shotgun #13 J.Baugh rush right for 0 yards to the FAU25 (#2 W.Denaud) PENALTY FAU UNS: Unsportsmanlike Conduct (#2 W.Denaud) 13 yards from FAU25 to FAU12, 1ST DOWN")).toBe(0);
  });

  it("is null when the text has no run in it", () => {
    expect(runYardsFromText("PENALTY WMU False Start (#73 B.Roebuck) 5 yards from WMU39 to WMU34. NO PLAY")).toBeNull();
  });
});

describe("catchYardsFromText", () => {
  it("reads both wordings", () => {
    expect(catchYardsFromText("(01:26) Shotgun #12 B.Lowry pass complete short left to #6 J.Buckley caught at WMU43, for 15 yards to the EMU48 PENALTY EMU Face Mask 15 yards from EMU48 to EMU33")).toBe(15);
    expect(catchYardsFromText("Sawyer Robertson pass complete to Bryson Washington for a loss of 1 yard to the BAY 24")).toBe(-1);
    expect(catchYardsFromText("Garrett Nussmeier pass complete to Trey'Dez Green for 10 yds for a TD (Damian Ramos KICK)")).toBe(10);
    expect(catchYardsFromText("(10:48) Shotgun #12 B.Lowry pass incomplete short left to #7 B.Brooks thrown to WMU20")).toBeNull();
  });
});

describe("buildPlayByPlay", () => {
  const plays = {
    items: [
      play("Kickoff", "(15:00) #37 N.Dibert kickoff 65 yards", 0, 0, 28),
      play("Rushing Touchdown", "(14:49) Shotgun #6 J.Buckley rush middle for 72 yards gain to the EMU00 TOUCHDOWN, clock 14:42, 1ST DOWN", 1, 10, 72, [["rusher", "6"], ["scorer", "6"]]),
      play("Rush", "(09:44) #6 J.Buckley rush left for 5 yards gain to the WMU43", 2, 11, 5, [["rusher", "6"], ["tackler", "33"]]),
      play("Pass Incompletion", "(10:48) Shotgun #12 B.Lowry pass incomplete short left to #6 J.Buckley thrown to WMU20", 2, 5, 0, [["passer", "12"], ["receiver", "6"]]),
      play("Pass Reception", "(01:26) Shotgun #12 B.Lowry pass complete short left to #6 J.Buckley caught at WMU43, for 15 yards to the EMU48", 2, 16, 15, [["passer", "12"], ["receiver", "6"]]),
      play("Rush", "(12:15) No Huddle-Shotgun WMU rush middle for 20 yards loss to the WMU28", 1, 10, -20),
      play("Penalty", "PENALTY WMU False Start (#73 B.Roebuck) 5 yards from WMU39 to WMU34. NO PLAY", 1, 10, 5, [["penalized", "73"]]),
      play("Penalty", "(08:41) Shotgun #6 J.Buckley rush left for 8 yards gain to the EMU43 (#4 K.Thomas) PENALTY WMU Holding (#70 D.Bobby) 10 yards from EMU43 to WMU47. NO PLAY", 3, 3, -10, [["penalized", "70"]]),
      play("Penalty", "Shotgun Peoples,James rush middle for 3 yards gain to the OSU23 (Smith,Ty'Anthony) PENALTY OSU Holding (Montgomery,Luke) 10 yards from OSU20 to OSU10. NO PLAY.", 1, 10, -10),
      play("Penalty", "Donaldson Jr,CJ rush right for 5 yards gain to the TEX38 (Hill Jr.,Anthony) PENALTY OSU Illegal Formation 5 yards from TEX43 to TEX48. NO PLAY.", 1, 10, -5),
      play("Penalty", "(10:39) Shotgun #12 B.Lowry pass incomplete short right to #8 E.Nelson thrown to WMU29 PENALTY EMU Pass Interference 15 yards from WMU12 to WMU27, 1ST DOWN. NO PLAY", 3, 5, 15, [["passer", "12"], ["receiver", "8"]]),
      play("Rush", "(01:40) Shotgun #6 J.Buckley rush left for 23 yards gain (9) to the EMU39, out of bounds PENALTY WMU Holding (#88 M.Elzy) 10 yards from EMU25 to EMU15", 1, 10, 9, [["rusher", "6"]]),
      play("Two Point Rush", "#6 J.Buckley rush attempt good", 0, 0, 2, [["rusher", "6"]]),
    ],
  };
  const pbp = buildPlayByPlay("401866465", summary, plays);
  const his = pbp.plays.filter((p) => p.athleteId === "6");

  it("names the game and the ball carriers of the box score", () => {
    expect(pbp.title).toBe("EMU at WMU");
    expect(pbp.athletes.map((a) => a.name)).toEqual(["Jalen Buckley", "Broc Lowry", "James Peoples", "CJ Donaldson Jr."]);
    expect(pbp.athletes[0]).toMatchObject({ id: "6", jersey: "6", team: "WMU", boxCarries: 20 });
  });

  it("keeps his carries and catches in game order, and nothing else", () => {
    expect(his.map((p) => [p.kind, p.yards])).toEqual([["run", 72], ["run", 5], ["catch", 15], ["run", 8], ["run", 23]]);
  });

  it("reads the situation, the touchdown and Shotgun off each play", () => {
    expect(his[0]).toMatchObject({ down: 1, distance: 10, touchdown: true, shotgun: true, penalty: false, noPlay: false, period: 1, clock: "14:49" });
    expect(his[1]).toMatchObject({ down: 2, distance: 11, touchdown: false, shotgun: false, spot: "2 & 11 at WMU 38" });
  });

  it("finds the runner of a run a penalty wiped out, in each way ESPN writes his name", () => {
    expect(his[3]).toMatchObject({ kind: "run", yards: 8, down: 3, distance: 3, penalty: true, noPlay: true });
    expect(pbp.plays.find((p) => p.athleteId === "28")).toMatchObject({ kind: "run", yards: 3, noPlay: true });
    expect(pbp.plays.find((p) => p.athleteId === "4")).toMatchObject({ kind: "run", yards: 5, noPlay: true });
  });

  it("takes the run as it was run when a penalty moved the ball", () => {
    expect(his[4]).toMatchObject({ yards: 23, penalty: true, noPlay: false });
  });

  it("doesn't give a wiped-out run to a back of the same name who wears another number", () => {
    const twin = { ...summary, boxscore: { players: [{ team: { abbreviation: "WMU" }, statistics: [{ name: "rushing", keys: ["rushingAttempts"], athletes: [{ athlete: { id: "60", displayName: "Jaden Buckley", firstName: "Jaden", lastName: "Buckley", jersey: "22" }, stats: ["1"] }] }] }] } };
    const out = buildPlayByPlay("1", twin, { items: [plays.items[7]] });
    expect(out.plays).toEqual([]);
  });

  it("shows the clock at the snap, ESPN's own only where it is one play's, and none where it is the drive's", () => {
    expect(his[1].clock).toBe("9:44");
    const worded = (text: string, down: number, clock: string) => play("Rush", text, down, 10, 5, [["rusher", "6"]], { clock: { displayValue: clock } });
    const out = buildPlayByPlay("1", summary, { items: [
      worded("Jalen Buckley run for 5 yds to the WMU 43", 1, "6:40"), worded("Jalen Buckley run for 2 yds to the WMU 45", 2, "6:40"),
      worded("Jalen Buckley run for 4 yds to the WMU 49", 3, "5:12"),
    ] });
    expect(out.plays.map((p) => p.clock)).toEqual(["", "", "5:12"]);
  });

  it("drops a play ESPN repeats, next to itself or with one play between", () => {
    const run = (text: string, down: number) => play("Rush", text, down, 6, -4, [["rusher", "6"]]);
    const flag = () => play("Penalty", "PENALTY WMU Delay Of Game 5 yards from LSU44 to LSU49. NO PLAY.", 3, 6, 5);
    const out = buildPlayByPlay("1", summary, { items: [
      run("Jalen Buckley run for a loss of 4 yards to the LSU 44", 3), flag(), run("Jalen Buckley run for a loss of 4 yards to the LSU 44", 3), flag(),
      run("Jalen Buckley run for 1 yd to the LSU 40", 3), run("Jalen Buckley run for 1 yd to the LSU 40", 3),
      // The same words on the next down are a second carry.
      run("Jalen Buckley run for no gain to the LSU 40", 1), run("Jalen Buckley run for no gain to the LSU 40", 2),
    ] });
    expect(out.plays.map((p) => [p.down, p.yards])).toEqual([[3, -4], [3, 1], [1, 0], [2, 0]]);
  });

  // Found 2026-12-24 reading every charted RB game against its box score.
  const drive = (n: number) => ({ drive: { $ref: `http://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/1/competitions/1/drives/${n}?lang=en` } });

  it("drops a play ESPN repeats anywhere earlier in the same drive, with the clock in front or without", () => {
    // Oregon at Penn State 2025 (a series later, the second copy with no tackler) and Minnesota at Oregon 2025
    // (the copy with the clock comes second, on a distance one yard off).
    const run = (text: string, down: number, distance: number, d: number) => play("Rush", text, down, distance, 1, [["rusher", "6"]], drive(d));
    const other = (d: number) => play("Pass Incompletion", "Broc Lowry pass incomplete", 2, 4, 0, [["passer", "12"]], drive(d));
    const out = buildPlayByPlay("1", summary, { items: [
      run("Jalen Buckley run for 6 yds to the PSU 31", 1, 10, 10), other(10), run("Jalen Buckley run for 1 yd to the PSU 35 for a 1ST down", 3, 1, 10), other(10), other(10),
      run("Jalen Buckley run for 6 yds to the PSU 31", 1, 10, 10), run("Jalen Buckley run for 1 yd to the PSU 35 for a 1ST down", 3, 1, 10),
      run("No Huddle-Shotgun #6 J.Buckley rush right for 1 yard loss to the ORE34 (#48 M.Carrier)", 1, 10, 30),
      run("(02:00) No Huddle-Shotgun #6 J.Buckley rush right for 1 yard loss to the ORE34 (#48 M.Carrier)", 1, 9, 30),
    ] });
    expect(out.plays.map((p) => [p.down, p.yards])).toEqual([[1, 6], [3, 1], [1, -1]]);
  });

  it("keeps two real carries that read the same in two drives", () => {
    // NC State at Notre Dame 2025: two drives, both 1st & 10, both "run for 2 yds to the NCSU 24".
    const run = (d: number) => play("Rush", "Jalen Buckley run for 2 yds to the NCSU 24", 1, 10, 2, [["rusher", "6"]], drive(d));
    const out = buildPlayByPlay("1", summary, { items: [run(2), play("Punt", "punt for 40 yds", 4, 8, 0, [], drive(3)), run(4)] });
    expect(out.plays.map((p) => p.yards)).toEqual([2, 2]);
  });

  it("goes by the scorer's line when ESPN links the play to another player", () => {
    // Colorado at Georgia Tech 2026: Justice Haynes's first five carries and a catch are linked to someone else.
    const out = buildPlayByPlay("1", summary, { items: [
      play("Rush", "(11:29) Shotgun #6 J.Buckley rush right for 2 yards gain to the GT 42 (#53 T.Anene)", 1, 10, 2, [["rusher", "5218912"]]),
      play("Pass Reception", "(11:05) No Huddle-Shotgun #12 B.Lowry pass complete short left to #6 J.Buckley caught at GT 38, for 4 yards to the GT 46", 2, 8, 4, [["passer", "12"], ["receiver", "5218912"]]),
      play("Rush", "Jalen Buckley run for 3 yds to the GT 49", 3, 4, 3, [["rusher", "12"]]),
      play("Pass Reception", "Broc Lowry pass complete to Jalen Buckley for 7 yds to the CU 44", 1, 10, 7, [["passer", "12"], ["receiver", "28"]]),
      // A line that names nobody the box score has leaves ESPN's link alone.
      play("Rush", "(09:00) #99 X.Nobody rush left for 1 yard gain to the CU 43", 2, 3, 1, [["rusher", "12"]]),
    ] });
    expect(out.plays.map((p) => [p.kind, p.athleteId, p.yards])).toEqual([["run", "6", 2], ["catch", "6", 4], ["run", "6", 3], ["catch", "6", 7], ["run", "12", 1]]);
  });

  it("keeps ESPN's link when the line fits two ball carriers", () => {
    const twins = { ...summary, boxscore: { players: [{ team: { abbreviation: "WMU" }, statistics: [{ name: "rushing", keys: ["rushingAttempts"], athletes: [
      { athlete: { id: "6", displayName: "Jalen Buckley", firstName: "Jalen", lastName: "Buckley" }, stats: ["1"] },
      { athlete: { id: "60", displayName: "Jaden Buckley", firstName: "Jaden", lastName: "Buckley" }, stats: ["1"] },
    ] }] }] } };
    const out = buildPlayByPlay("1", twins, { items: [play("Rush", "(09:44) J.Buckley rush left for 5 yards gain to the WMU43", 1, 10, 5, [["rusher", "77"]])] });
    expect(out.plays.map((p) => p.athleteId)).toEqual(["77"]);
  });

  it("counts a carry ESPN links to nobody when the line names one ball carrier", () => {
    // Oregon at Penn State 2025: an overtime carry typed "Timeout". A team rush (a kneel-down) names nobody.
    const out = buildPlayByPlay("1", summary, { items: [
      play("Timeout", "Jalen Buckley run for 3 yds to the PSU 22", 1, 10, 3),
      play("Rush", "(00:20) WMU rush middle for 2 yards loss to the WMU28", 1, 10, -2),
      play("Timeout", "Timeout WMU, clock 00:12", 2, 12, 0),
    ] });
    expect(out.plays.map((p) => [p.kind, p.athleteId, p.yards])).toEqual([["run", "6", 3]]);
  });

  it("reads a Jr. written after a comma, and an initial with a space", () => {
    const jr = { ...summary, boxscore: { players: [{ team: { abbreviation: "VT" }, statistics: [{ name: "rushing", keys: ["rushingAttempts"], athletes: [
      { athlete: { id: "27", displayName: "Marcellous Hawkins Jr.", firstName: "Marcellous", lastName: "Hawkins Jr.", jersey: "27" }, stats: ["12"] },
      { athlete: { id: "4", displayName: "Mike Washington Jr.", firstName: "Mike", lastName: "Washington Jr.", jersey: "4" }, stats: ["17"] },
    ] }] }] } };
    const out = buildPlayByPlay("1", jr, { items: [
      play("Penalty", "(02:53) Shotgun #27 M.Hawkins, Jr. rush middle for 6 yards gain to the CAL37 PENALTY VT Holding 10 yards from CAL43 to VT 47. NO PLAY", 3, 8, -10),
      play("Rush", "M. Washington Jr. run for 0 yds", 2, 1, 0, [["rusher", "999"]]),
    ] });
    expect(out.plays.map((p) => [p.athleteId, p.yards, p.noPlay])).toEqual([["27", 6, true], ["4", 0, false]]);
  });

  it("throws when ESPN has no plays", () => {
    expect(() => buildPlayByPlay("1", summary, { items: [] })).toThrow(/no play-by-play/);
    expect(() => buildPlayByPlay("1", summary, null)).toThrow(/no play-by-play/);
  });
});

describe("eventIdFromLink", () => {
  it("takes the game's link or its number", () => {
    expect(eventIdFromLink("https://www.espn.com/college-football/playbyplay/_/gameId/401866465")).toBe("401866465");
    expect(eventIdFromLink("https://www.espn.com/college-football/game/_/gameId/401866465/eastern-michigan-western-michigan")).toBe("401866465");
    expect(eventIdFromLink("https://www.espn.com/college-football/boxscore?gameId=401866465")).toBe("401866465");
    expect(eventIdFromLink(" 401866465 ")).toBe("401866465");
    expect(eventIdFromLink("https://www.espn.com/college-football/")).toBeNull();
    expect(eventIdFromLink("buckley")).toBeNull();
  });
});

describe("matchAthlete", () => {
  const list = [
    { id: "6", name: "Jalen Buckley", jersey: "6", team: "WMU", boxCarries: 20 },
    { id: "4", name: "CJ Donaldson Jr.", jersey: "4", team: "OSU", boxCarries: 2 },
    { id: "9", name: "Josh Williams", jersey: "18", team: "LSU", boxCarries: 9 },
    { id: "10", name: "Jaylen Williams", jersey: "2", team: "BAY", boxCarries: 1 },
  ];
  it("matches the full name, whatever the dots and the Jr.", () => {
    expect(matchAthlete("Jalen Buckley", list)?.id).toBe("6");
    expect(matchAthlete("C.J. Donaldson", list)?.id).toBe("4");
  });
  it("falls back to the last name and first initial when one athlete fits", () => {
    expect(matchAthlete("Jay Buckley", list)?.id).toBe("6");
  });
  it("leaves two who fit to the user", () => {
    expect(matchAthlete("Jim Williams", list)).toBeNull();
    expect(matchAthlete("Nobody Here", list)).toBeNull();
  });
});

describe("runMarks", () => {
  const run = (down: number, distance: number, yards: number, extra: Partial<PbpPlay> = {}) =>
    runMarks({ down, distance, yards, touchdown: false, shotgun: false, ...extra });

  it("a success is 4 yards, a first down on less, or a touchdown", () => {
    expect(run(1, 10, 4).success).toBe(true);
    expect(run(2, 4, 3).success).toBe(false);
    expect(run(3, 1, 1).success).toBe(true);
    expect(run(2, 3, 3).success).toBe(true);
    expect(run(1, 10, 3).success).toBe(false);
    expect(run(1, 3, 3, { touchdown: true }).success).toBe(true);
    expect(run(1, 10, 2, { touchdown: true }).success).toBe(true);
  });

  it("the user's example: 3rd & 2 for a loss of 2", () => {
    const m = run(3, 2, -2);
    expect(m).toEqual({ success: false, thirdFourthDown: true, shortYardage: true, runStuff: true, hitBehindLine: true, gun: false });
    expect(runMarksLabel(m)).toBe("3rd/4th down · Short yardage · Fail · Run Stuff · Hit behind the line");
  });

  it("short yardage is 3 or fewer to go, on any down", () => {
    expect(run(3, 3, 0).shortYardage).toBe(true);
    expect(run(2, 1, 1).shortYardage).toBe(true);
    expect(run(3, 4, 5).shortYardage).toBe(false);
    expect(run(2, 1, 1).thirdFourthDown).toBe(false);
    expect(run(4, 1, 2).thirdFourthDown).toBe(true);
  });

  it("a short-yardage run that beats the 4-yard bar loses the Short yardage tag, never the down (2026-12-30)", () => {
    // His examples: failed ones keep it, a 3-yard gain on 3rd & 2 keeps it, a 5-yard gain on 3rd & 2 loses it.
    expect(run(3, 2, 1)).toMatchObject({ success: false, shortYardage: true, thirdFourthDown: true });
    expect(run(3, 2, 3)).toMatchObject({ success: true, shortYardage: true, thirdFourthDown: true });
    expect(run(3, 2, 5)).toMatchObject({ success: true, shortYardage: false, thirdFourthDown: true });
    expect(run(4, 1, 30)).toMatchObject({ success: true, shortYardage: false, thirdFourthDown: true });
    expect(run(2, 3, 4).shortYardage).toBe(false);
    expect(runMarksLabel(run(3, 2, 5))).toBe("3rd/4th down · Success");
    // A goal-line plunge is still short yardage: it scored, but it didn't gain 4.
    expect(runMarks({ down: 1, distance: 1, yards: 1, touchdown: true, shotgun: false })).toMatchObject({ success: true, shortYardage: true });
  });

  it("gives the board a carry's line to save with it", () => {
    expect(carryLine({ down: 3, distance: 2, yards: -2 })).toEqual({ down: 3, distance: 2, yards: -2 });
  });

  it("a run for no gain is stuffed and hit behind the line, like a loss; a 1-yard run is neither", () => {
    expect(run(2, 7, 0)).toMatchObject({ success: false, runStuff: true, hitBehindLine: true });
    expect(run(2, 7, 1)).toMatchObject({ success: false, runStuff: false, hitBehindLine: false });
  });

  it("Gun follows the scorer's Shotgun", () => {
    expect(run(1, 10, 5, { shotgun: true }).gun).toBe(true);
    expect(runMarksLabel(run(1, 10, 5))).toBe("Success");
  });
});

describe("playLabel", () => {
  const p: PbpPlay = { id: "a", kind: "run", athleteId: "6", period: 1, clock: "9:37", down: 2, distance: 11, spot: "2nd & 11 at WMU 38", yards: 5, touchdown: false, penalty: false, noPlay: false, shotgun: true };
  it("names the play", () => {
    expect(playLabel(p)).toBe("Q1 9:37 · 2nd & 11 at WMU 38 · 5 yards");
    expect(playLabel({ ...p, yards: -1 })).toBe("Q1 9:37 · 2nd & 11 at WMU 38 · loss of 1 yard");
    expect(playLabel({ ...p, yards: 0 })).toBe("Q1 9:37 · 2nd & 11 at WMU 38 · no gain");
    expect(playLabel({ ...p, yards: 72, touchdown: true })).toBe("Q1 9:37 · 2nd & 11 at WMU 38 · 72 yards, touchdown");
    expect(playLabel({ ...p, yards: 8, penalty: true, noPlay: true, period: 5 })).toBe("OT 9:37 · 2nd & 11 at WMU 38 · 8 yards · called back by a penalty");
    expect(playLabel({ ...p, penalty: true })).toBe("Q1 9:37 · 2nd & 11 at WMU 38 · 5 yards · flag on the play");
  });
});

describe("pbpQueue", () => {
  const mk = (id: string, kind: "run" | "catch"): PbpPlay =>
    ({ id, kind, athleteId: "6", period: 1, clock: "", down: 1, distance: 10, spot: "", yards: 5, touchdown: false, penalty: false, noPlay: false, shotgun: false });
  // R1 R2 C1 R3 C2 R4
  const his = [mk("r1", "run"), mk("r2", "run"), mk("c1", "catch"), mk("r3", "run"), mk("c2", "catch"), mk("r4", "run")];
  const at = (runs: number, catches = 0, skip = 0) => pbpQueue(his, { runs, catches }, skip);

  it("starts on his first carry", () => {
    expect(at(0)).toMatchObject({ runNumber: 1, runTotal: 4, catchTotal: 2, prevRun: null, dueCatch: null, extraRuns: 0 });
    expect(at(0).nextRun?.id).toBe("r1");
  });

  it("moves only when a carry is charted: blocks, routes and decoys in between leave it", () => {
    expect(at(1).nextRun?.id).toBe("r2");
    expect(at(1).prevRun?.id).toBe("r1");
  });

  it("a catch is due between the carries around it", () => {
    expect(at(1).dueCatch).toBeNull();
    expect(at(2).nextRun?.id).toBe("r3");
    expect(at(2).dueCatch?.id).toBe("c1");
    expect(at(2, 1).dueCatch).toBeNull();
  });

  it("a catch he didn't chart as caught is passed once the next carry is charted", () => {
    expect(at(3, 0).dueCatch?.id).toBe("c2");
    expect(at(3, 1).dueCatch?.id).toBe("c2");
    expect(at(3, 2).dueCatch).toBeNull();
  });

  it("Skip and Back move the carry by one", () => {
    expect(at(1, 0, 1).nextRun?.id).toBe("r3");
    expect(at(1, 0, 1).dueCatch?.id).toBe("c1");
    expect(at(2, 0, -1).nextRun?.id).toBe("r2");
    expect(at(0, 0, -3).nextRun?.id).toBe("r1");
  });

  it("ends when every carry is charted, with a catch after the last carry still due", () => {
    const tail = [...his, mk("c3", "catch")];
    const done = pbpQueue(tail, { runs: 4, catches: 2 });
    expect(done.nextRun).toBeNull();
    expect(done.runNumber).toBe(4);
    expect(done.dueCatch?.id).toBe("c3");
    expect(at(4, 2)).toMatchObject({ nextRun: null, dueCatch: null, extraRuns: 0 });
  });

  it("says when more carries are charted than the play-by-play lists", () => {
    expect(at(6).extraRuns).toBe(2);
    expect(at(6).nextRun).toBeNull();
  });

  it("is empty for a back the play-by-play doesn't name", () => {
    expect(pbpQueue([], { runs: 3, catches: 0 })).toMatchObject({ nextRun: null, runTotal: 0, runNumber: 0, extraRuns: 3 });
  });
});

describe("chartedCounts", () => {
  it("counts carries, and routes charted as caught", () => {
    expect(chartedCounts([
      { run_type: "outside_zone", success: true }, { run_type: "inside_man_gap", success: false },
      { run_type: "pass_block", success: true }, { run_type: "run_block", success: false }, { run_type: "decoy", success: null },
      { run_type: "route", targeted: false, success: null }, { run_type: "route", targeted: true, success: null },
      { run_type: "route", targeted: true, success: false }, { run_type: "route", targeted: true, success: true },
    ])).toEqual({ runs: 2, catches: 1 });
  });
});

describe("runTagValues", () => {
  it("names the board's tag columns", () => {
    expect(runTagValues(runMarks({ down: 3, distance: 2, yards: -2, touchdown: false, shotgun: true })))
      .toEqual({ third_fourth_down: true, short_yardage: true, hit_behind_line: true });
    expect(runTagValues(runMarks({ down: 1, distance: 10, yards: 5, touchdown: false, shotgun: true })))
      .toEqual({ third_fourth_down: false, short_yardage: false, hit_behind_line: false });
  });
});

describe("inGameOrder", () => {
  // ESPN's own numbers for SMU at Louisville 2026: [sequence number, type, start, end] as down / to go / yards to the goal.
  type Line = [id: string, n: string | undefined, type: string, start: [number, number, number], end: [number, number, number]];
  const item = ([id, n, type, s, e]: Line) => ({
    id, sequenceNumber: n, type: { text: type },
    start: { down: s[0], distance: s[1], yardsToEndzone: s[2] }, end: { down: e[0], distance: e[1], yardsToEndzone: e[2] },
  });
  const order = (lines: Line[]) => (inGameOrder(lines.map(item)) as { id: string }[]).map((p) => p.id);

  it("puts a play the scorer entered late back where its number and the downs both place it", () => {
    expect(order([
      ["catch", "5", "Pass Reception", [3, 15, 40], [1, 10, 11]],
      ["timeout", "6", "Timeout", [1, 10, 11], [0, 10, 11]],
      ["run", "7", "Rush", [2, 13, 14], [3, 5, 6]],
      ["throw", "8", "Pass Reception", [3, 5, 6], [4, 1, 2]],
      ["theirRun", "24", "Rush", [1, 1, 1], [2, 3, 3]],
      ["theirKeep", "25", "Rush", [2, 3, 3], [3, 1, 1]],
      ["sack", "6", "Sack", [1, 10, 11], [2, 13, 14]],
      ["theirScore", "26", "Rushing Touchdown", [3, 1, 1], [-1, 0, 0]],
    ])).toEqual(["catch", "timeout", "sack", "run", "throw", "theirRun", "theirKeep", "theirScore"]);
  });

  it("leaves a play whose number is behind when the downs don't place it there (a repeated series, Minnesota at Oregon 2025)", () => {
    const lines: Line[] = [
      ["a", "152", "Rush", [1, 10, 65], [2, 11, 66]],
      ["b", "153", "Rush", [2, 11, 66], [3, 11, 66]],
      ["c", "154", "Rush", [3, 11, 66], [4, 3, 58]],
      ["a2", "152", "Rush", [1, 9, 65], [2, 10, 66]],
      ["b2", "153", "Rush", [2, 10, 66], [3, 10, 66]],
    ];
    expect(order(lines)).toEqual(["a", "b", "c", "a2", "b2"]);
  });

  it("isn't pulled around by one number that is too high, or by a list with no numbers", () => {
    expect(order([
      ["incomplete", "125", "Pass Incompletion", [2, 10, 90], [3, 10, 90]],
      ["safety", "170", "Safety", [3, 10, 90], [-1, 10, 100]],
      ["kick", "127", "Kickoff", [1, 10, 80], [1, 10, 63]],
      ["run", "128", "Rush", [1, 10, 63], [2, 12, 65]],
    ])).toEqual(["incomplete", "safety", "kick", "run"]);
    expect(order([
      ["x", undefined, "Rush", [1, 10, 75], [2, 6, 71]],
      ["y", undefined, "Rush", [2, 6, 71], [3, 1, 66]],
    ])).toEqual(["x", "y"]);
  });
});
