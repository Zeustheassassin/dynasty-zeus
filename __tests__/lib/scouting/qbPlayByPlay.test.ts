import { describe, expect, it } from "vitest";
import {
  buildQbPlayByPlay, depthRow, qbMarks, qbMarksLabel, qbPbpQueue, qbPlayLabel, qbReceiverRefs, targetPosFor, throwLine,
  throwLinePayload, throwSpot, type QbPbpPlay,
} from "../../../lib/scouting/qbPlayByPlay";

// ESPN's shapes, cut down to what the reader takes. Texts are real ones (USC–Oregon 2026, Ohio State–Wisconsin 2025,
// USC–Illinois 2025).
const USC = "30", ORE = "2483";
const team = (id: string) => ({ $ref: `http://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons/2026/teams/${id}?lang=en` });
const athlete = (id: string) => ({ $ref: `http://sports.core.api.espn.pvt/v2/sports/football/leagues/college-football/seasons/2026/athletes/${id}?lang=en` });
let seq = 0;
interface Opts { down?: number; distance?: number; toGoal: number; endToGoal?: number; parts?: [string, string][]; offense?: string; filedUnder?: string; stat?: number }
const play = (type: string, text: string, o: Opts) => ({
  id: `p${++seq}`,
  type: { text: type },
  text,
  team: team(o.filedUnder ?? o.offense ?? USC),
  period: { number: 1 },
  clock: { displayValue: "14:29" },
  statYardage: o.stat ?? 0,
  start: { team: team(o.offense ?? USC), down: o.down ?? 1, distance: o.distance ?? 10, yardsToEndzone: o.toGoal, downDistanceText: "2nd & 6 at USC 39", shortDownDistanceText: "2nd & 6", possessionText: "USC 39" },
  end: { yardsToEndzone: o.endToGoal ?? o.toGoal },
  participants: (o.parts ?? []).map(([type, id]) => ({ type, athlete: athlete(id) })),
});

const summary = {
  header: { competitions: [{ competitors: [{ homeAway: "home", team: { abbreviation: "ORE" } }, { homeAway: "away", team: { abbreviation: "USC" } }] }] },
  boxscore: {
    players: [
      {
        team: { abbreviation: "USC" },
        statistics: [
          { name: "passing", keys: ["completions/passingAttempts", "passingYards"], athletes: [{ athlete: { id: "14", displayName: "Jayden Maiava", firstName: "Jayden", lastName: "Maiava", jersey: "14" }, stats: ["23/42", "326"] }] },
          { name: "rushing", keys: ["rushingAttempts"], athletes: [{ athlete: { id: "8", displayName: "King Miller", firstName: "King", lastName: "Miller", jersey: "8" }, stats: ["12"] }] },
        ],
      },
      {
        team: { abbreviation: "ORE" },
        statistics: [{ name: "passing", keys: ["completions/passingAttempts"], athletes: [{ athlete: { id: "5", displayName: "Dante Moore", firstName: "Dante", lastName: "Moore", jersey: "5" }, stats: ["8/10"] }] }],
      },
    ],
  },
};

const receivers = {
  "17": { name: "Kayden Dixon-Wyatt", position: "WR" },
  "19": { name: "Mark Bowman", position: "TE" },
  "2": { name: "Waymond Jordan", position: "RB" },
};

// The plays that teach the reader whose half "UO" and "USC" name: USC runs to its own 39 (61 from the goal) and to
// Oregon's 39 (39 from it), and an Oregon run to its own 30.
const TEACH = [
  play("Rush", "(15:00) Shotgun #8 K.Miller rush middle for 4 yards gain to the USC39 (#10 M.Uiagalelei)", { toGoal: 65, endToGoal: 61, parts: [["rusher", "8"]] }),
  play("Rush", "(13:48) No Huddle-Shotgun #8 K.Miller rush middle for 2 yards gain to the UO39 (#9 D.Jackson)", { toGoal: 41, endToGoal: 39, parts: [["rusher", "8"]] }),
  play("Rush", "(09:30) Shotgun #0 J.Whittington rush left for 5 yards gain to the UO30", { toGoal: 75, endToGoal: 70, offense: ORE, parts: [["rusher", "0"]] }),
];
const read = (...plays: object[]) => buildQbPlayByPlay("401858469", summary, { items: [...TEACH, ...plays] }, receivers).plays;
const one = (p: object) => read(p)[0];

describe("depthRow", () => {
  it("is the user's rows: under 10 Short, 10 to 19 Mid, 20 and over Deep", () => {
    expect([-5, 0, 1, 9].map(depthRow)).toEqual(["short", "short", "short", "short"]);
    expect([10, 19].map(depthRow)).toEqual(["mid", "mid"]);
    expect([20, 35].map(depthRow)).toEqual(["deep", "deep"]);
  });
});

describe("targetPosFor", () => {
  it("keeps the board's three positions and leaves the rest unmarked", () => {
    expect(["WR", "TE", "RB", "FB", "QB", "ATH", "", null].map(targetPosFor)).toEqual(["wr", "te", "rb", "rb", null, null, null, null]);
  });
});

describe("buildQbPlayByPlay", () => {
  it("reads a completion's air yards from the catch spot across midfield", () => {
    const p = one(play("Pass Reception", "(14:40) No Huddle-Shotgun #14 J.Maiava pass complete short middle to #17 K.Dixon-Wyatt caught at UO45, for 20 yards to the UO41 (#21 A.Flowers), 1ST DOWN",
      { down: 2, distance: 6, toGoal: 61, endToGoal: 41, parts: [["passer", "14"], ["receiver", "17"]], stat: 20 }));
    expect(p).toMatchObject({
      kind: "throw", athleteId: "14", completion: "caught", airYards: 16, endZone: false, depthWord: "short", side: "center",
      targetName: "Kayden Dixon-Wyatt", targetPos: "wr", yards: 20, shotgun: true, clock: "14:40", noTarget: false,
    });
    // The scorer's "short" is under 20; the spot says Mid.
    expect(qbMarks(p)).toEqual({ playType: "pass", timing: null, completion: "caught", targetPos: "wr", depthZone: "mid_center", gun: true });
    expect(qbMarksLabel(p)).toBe("WR · Mid Center · Caught · 16 air yards");
    expect(qbPlayLabel(p)).toBe("Q1 14:40 · 2nd & 6 at USC 39 · complete to Kayden Dixon-Wyatt, 20 yards");
  });

  it("reads a spot on the offense's own side, and a catch behind the line as Short", () => {
    const own = one(play("Pass Reception", "(03:09) No Huddle-Shotgun #14 J.Maiava pass complete short right to #85 T.Baker caught at USC33, for 12 yards to the USC33, End Of Play, 1ST DOWN",
      { toGoal: 79, endToGoal: 67, parts: [["passer", "14"], ["receiver", "85"]] }));
    expect(own).toMatchObject({ airYards: 12, side: "right", targetName: "T.Baker", targetPos: null });
    expect(qbMarks(own).depthZone).toBe("mid_right");
    const screen = one(play("Pass Reception", "(04:39) No Huddle-Shotgun #14 J.Maiava pass complete short left to #19 M.Bowman caught at USC48, for 15 yards to the UO32 (#3 K.Perich)",
      { toGoal: 47, endToGoal: 32, parts: [["passer", "14"], ["receiver", "19"]] }));
    expect(screen).toMatchObject({ airYards: -5, targetPos: "te" });
    expect(qbMarks(screen).depthZone).toBe("short_left");
    expect(qbMarksLabel(screen)).toBe("TE · Short Left · Caught · caught 5 behind the line");
  });

  it("reads an incompletion's spot, and the goal line as the least an end-zone throw travelled", () => {
    const inc = one(play("Pass Incompletion", "(00:43) No Huddle-Shotgun #14 J.Maiava pass incomplete short left to #2 W.Jordan thrown to UO45 broken up by #2 N.Offord",
      { toGoal: 55, parts: [["passer", "14"], ["receiver", "2"], ["receiver", "2"]] }));
    expect(inc).toMatchObject({ completion: "incomplete", airYards: 10, side: "left", targetPos: "rb", brokenUp: true, yards: 0 });
    expect(qbMarks(inc).depthZone).toBe("mid_left");
    const goal = one(play("Pass Incompletion", "(09:52) No Huddle-Shotgun #14 J.Maiava pass incomplete short middle to #19 M.Bowman thrown to UO00 broken up by #9 D.Jackson",
      { toGoal: 11, parts: [["passer", "14"], ["receiver", "19"]] }));
    expect(goal).toMatchObject({ airYards: 11, endZone: true });
    expect(qbMarksLabel(goal)).toBe("TE · Mid Center · Incomplete · 11+ air yards (end zone)");
  });

  it("marks an incompletion that names no receiver as a likely throw-away, with the throw kept under it", () => {
    const p = one(play("Pass Incompletion", "(00:28) Shotgun #14 J.Maiava pass incomplete short left thrown to UO35 QB hurried by #9 D.Jackson", { toGoal: 48, parts: [["passer", "14"]] }));
    expect(p).toMatchObject({ noTarget: true, targetName: null, hurried: true, airYards: 13 });
    expect(qbMarks(p)).toMatchObject({ timing: "throw_away", completion: "incomplete", depthZone: "mid_left" });
    expect(qbMarksLabel(p)).toBe("Throw Away (no receiver named) · Mid Left · Incomplete · 13 air yards");
    expect(qbPlayLabel(p)).toContain("incomplete · QB hurried");
  });

  it("reads an interception's depth from where it was picked (ESPN files the play under the defense), with no side or target", () => {
    const p = one(play("Interception", "(00:12) No Huddle-Shotgun #14 J.Maiava pass intercepted by #3 K.Perich at UO00, Touchback", { toGoal: 32, filedUnder: ORE, parts: [["passer", "14"]] }));
    expect(p).toMatchObject({ completion: "interception", airYards: 32, endZone: true, side: null, targetName: null, noTarget: false });
    expect(qbMarks(p)).toMatchObject({ timing: null, completion: "interception", depthZone: "deep_center", targetPos: null });
    expect(qbMarksLabel(p)).toBe("Deep, side not given · Interception · 32+ air yards (end zone)");
  });

  it("reads a sack and his own runs, and leaves a back's run and a kneel-down out", () => {
    const plays = read(
      play("Sack", "(11:36) No Huddle-Shotgun #14 J.Maiava sacked for loss of 6 yards to the UO32 (#10 M.Uiagalelei)", { toGoal: 26, parts: [["passer", "14"]] }),
      play("Rush", "(10:21) No Huddle-Shotgun #14 J.Maiava rush left for 3 yards gain to the UO11 (#9 D.Jackson), out of bounds", { toGoal: 14, endToGoal: 11, parts: [["rusher", "14"]], stat: 3 }),
      play("Rushing Touchdown", "(08:37) No Huddle-Shotgun #14 J.Maiava rush left for 1 yard gain to the UO00 TOUCHDOWN, clock 08:33", { toGoal: 1, parts: [["rusher", "14"]] }),
      play("Rush", "(00:01) Kneel down by USC at USC24 for loss of 1 yard", { toGoal: 75 }),
    );
    expect(plays.map((p) => [p.kind, p.yards, p.touchdown])).toEqual([["sack", -6, false], ["run", 3, false], ["run", 1, true]]);
    expect(qbMarks(plays[0])).toEqual({ playType: "pass", timing: "sack", completion: null, targetPos: null, depthZone: null, gun: true });
    expect(qbMarks(plays[1])).toMatchObject({ playType: "run", timing: null });
    expect(qbPlayLabel(plays[0])).toContain("sacked, loss of 6");
    expect(qbMarksLabel(plays[1])).toBe("Run (or a scramble)");
  });

  it("puts a sack the scorer entered late back in its place (SMU at Louisville 2026: filed inside the other team's drive)", () => {
    // ESPN's numbers and downs for the game; the passer is the fixture's.
    const filed = (n: string, type: string, text: string, s: [number, number, number], e: [number, number, number], o: Partial<Opts> = {}) => ({
      ...play(type, text, { down: s[0], distance: s[1], toGoal: s[2], ...o }),
      sequenceNumber: n,
      end: { down: e[0], distance: e[1], yardsToEndzone: e[2] },
    });
    const plays = buildQbPlayByPlay("401858230", summary, { items: [
      filed("3", "Pass Incompletion", "(14:25) Shotgun #14 J.Maiava pass incomplete short right to #17 K.Dixon-Wyatt thrown to UO33", [1, 10, 35], [2, 10, 35], { parts: [["passer", "14"], ["receiver", "17"]] }),
      filed("5", "Pass Reception", "Shotgun #14 J.Maiava pass complete short middle to #17 K.Dixon-Wyatt caught at UO34, for 18 yards to the UO22", [3, 15, 40], [1, 10, 11], { parts: [["passer", "14"], ["receiver", "17"]] }),
      filed("7", "Rush", "Shotgun #8 K.Miller rush middle for 8 yards gain to the UO06", [2, 13, 14], [3, 5, 6], { parts: [["rusher", "8"]] }),
      filed("8", "Pass Reception", "(12:16) Shotgun #14 J.Maiava pass complete short left to #17 K.Dixon-Wyatt caught at UO07, for 4 yards to the UO02", [3, 5, 6], [4, 1, 2], { parts: [["passer", "14"], ["receiver", "17"]] }),
      filed("25", "Rush", "(05:37) Shotgun #5 D.Moore rush left for 2 yards gain to the USC01", [2, 3, 3], [3, 1, 1], { offense: ORE, parts: [["rusher", "5"]] }),
      filed("6", "Sack", "Shotgun #14 J.Maiava sacked for loss of 3 yards to the UO14 (#50 C.Lubin)", [1, 10, 11], [2, 13, 14], { parts: [["passer", "14"]] }),
      filed("26", "Rushing Touchdown", "#5 D.Moore rush middle for 1 yard gain to the USC00 TOUCHDOWN, clock 05:19", [3, 1, 1], [-1, 0, 0], { offense: ORE, parts: [["rusher", "5"]] }),
    ] }, receivers).plays.filter((p) => p.athleteId === "14");
    expect(plays.map((p) => [p.kind, p.yards])).toEqual([["throw", 0], ["throw", 18], ["sack", -3], ["throw", 4]]);
  });

  it("reads a throw called back by a penalty that ESPN links to nobody, named the older way", () => {
    const p = one(play("Penalty", "(02:05) No Huddle-Shotgun Maiava,Jayden pass incomplete short right to Hines,Tanook thrown to UO00 PENALTY UO Pass Interference (Cox Jr.,Torrie) 9 yards from UO11 to UO02, 1ST DOWN. NO PLAY.",
      { toGoal: 11, parts: [["penalized", "77"]] }));
    expect(p).toMatchObject({ kind: "throw", athleteId: "14", noPlay: true, penalty: true, targetName: "Hines,Tanook", airYards: 11, side: "right" });
    expect(qbPlayLabel(p)).toContain("called back by a penalty");
  });

  it("marks only the outcome and the target in ESPN's own wording, which gives no spot or side", () => {
    const plays = read(
      play("Pass Reception", "Jayden Maiava pass complete to Kayden Dixon-Wyatt for 15 yds to the OSU 32 for a 1ST down", { toGoal: 83, parts: [["passer", "14"], ["receiver", "17"]] }),
      play("Pass Incompletion", "Jayden Maiava pass incomplete", { toGoal: 68, parts: [["passer", "14"]] }),
    );
    expect(plays[0]).toMatchObject({ airYards: null, side: null, depthWord: null, targetPos: "wr", yards: 15 });
    expect(qbMarks(plays[0])).toEqual({ playType: "pass", timing: null, completion: "caught", targetPos: "wr", depthZone: null, gun: false });
    expect(qbMarksLabel(plays[0])).toBe("WR · Caught");
    // No receiver in this wording says nothing about a throw-away.
    expect(plays[1]).toMatchObject({ noTarget: false, completion: "incomplete" });
    expect(qbMarks(plays[1]).timing).toBeNull();
  });

  it("takes the scorer's deep as the Deep row when he gives no spot, and his short as no row at all", () => {
    const plays = read(
      play("Pass Incompletion", "(07:25) Shotgun #14 J.Maiava pass incomplete deep right to #17 K.Dixon-Wyatt", { toGoal: 51, parts: [["passer", "14"], ["receiver", "17"]] }),
      play("Pass Reception", "(07:19) Shotgun #14 J.Maiava pass complete short left to #17 K.Dixon-Wyatt for 12 yards to the UO39", { toGoal: 51, parts: [["passer", "14"], ["receiver", "17"]] }),
    );
    expect(throwSpot(plays[0])).toEqual({ row: "deep", side: "right" });
    expect(qbMarks(plays[0]).depthZone).toBe("deep_right");
    expect(throwSpot(plays[1])).toEqual({ row: null, side: "left" });
    expect(qbMarks(plays[1]).depthZone).toBe("short_left");
    expect(qbMarksLabel(plays[1])).toBe("WR · Left, depth not given · Caught");
  });

  it("leaves the other team's quarterback to his own id, a two-point try out, and a repeated line counted once", () => {
    const twice = play("Pass Incompletion", "(13:05) No Huddle-Shotgun #14 J.Maiava pass incomplete short left to #2 W.Jordan thrown to UO27", { toGoal: 31, parts: [["passer", "14"], ["receiver", "2"]] });
    const plays = read(
      twice, { ...twice, id: "again" },
      play("Pass Reception", "(09:00) Shotgun #5 D.Moore pass complete short right to #3 J.McClellan caught at UO30, for 8 yards to the UO33", { toGoal: 75, endToGoal: 67, offense: ORE, parts: [["passer", "5"], ["receiver", "3"]] }),
      play("Two Point Pass", "#14 J.Maiava pass complete to #17 K.Dixon-Wyatt", { down: 0, distance: 0, toGoal: 3, parts: [["passer", "14"]] }),
    );
    expect(plays.map((p) => p.athleteId)).toEqual(["14", "5"]);
    // Oregon's own 30 from its own 25: five air yards, not forty-five.
    expect(plays[1].airYards).toBe(5);
  });

  it("names the passers with their box-score attempts, and throws on an empty play list", () => {
    const pbp = buildQbPlayByPlay("401858469", summary, { items: TEACH });
    expect(pbp.title).toBe("USC at ORE");
    expect(pbp.athletes).toEqual([
      { id: "14", name: "Jayden Maiava", jersey: "14", team: "USC", boxAttempts: 42 },
      { id: "5", name: "Dante Moore", jersey: "5", team: "ORE", boxAttempts: 10 },
    ]);
    expect(() => buildQbPlayByPlay("1", summary, { items: [] })).toThrow("no play-by-play");
  });
});

describe("throwLine", () => {
  const p = (over: Partial<QbPbpPlay>) => ({ kind: "throw", airYards: 16, endZone: false, completion: "caught", yards: 20, ...over }) as QbPbpPlay;

  it("gives a completion its air yards and the yards gained past the catch", () => {
    expect(throwLine(p({}))).toEqual({ airYards: 16, endZone: false, yardsAfterCatch: 4 });
    // Caught five behind the line and taken for fifteen: twenty after the catch.
    expect(throwLine(p({ airYards: -5, yards: 15 }))).toEqual({ airYards: -5, endZone: false, yardsAfterCatch: 20 });
  });

  it("gives an incompletion and an interception air yards only, and nothing without a spot or a throw", () => {
    expect(throwLine(p({ completion: "incomplete", yards: 0 }))).toEqual({ airYards: 16, endZone: false, yardsAfterCatch: null });
    expect(throwLine(p({ completion: "interception", airYards: 32, endZone: true, yards: 0 }))).toEqual({ airYards: 32, endZone: true, yardsAfterCatch: null });
    expect(throwLine(p({ airYards: null }))).toBeNull();
    expect(throwLine(p({ kind: "sack", airYards: null }))).toBeNull();
  });

  it("is saved while the logged depth row agrees with the spot, and dropped when it is set against it", () => {
    const line = throwLine(p({}));
    expect(throwLinePayload(line, "mid_left", "caught")).toEqual({ air_yards: 16, yards_after_catch: 4 });
    expect(throwLinePayload(line, "deep_left", "caught")).toEqual({ air_yards: null, yards_after_catch: null });
    expect(throwLinePayload(line, "short_center", "caught")).toEqual({ air_yards: null, yards_after_catch: null });
    // Logged as not caught: the air yards stay, the yards after the catch don't.
    expect(throwLinePayload(line, "mid_center", "incomplete")).toEqual({ air_yards: 16, yards_after_catch: null });
    expect(throwLinePayload(null, "mid_center", "caught")).toEqual({ air_yards: null, yards_after_catch: null });
    expect(throwLinePayload(line, null, null)).toEqual({ air_yards: null, yards_after_catch: null });
  });

  it("keeps an end-zone throw's yards under a deeper row than the goal line gives, never a shallower one", () => {
    const goal = throwLine(p({ airYards: 11, endZone: true, completion: "incomplete", yards: 0 }));
    expect(throwLinePayload(goal, "mid_center", "incomplete").air_yards).toBe(11);
    expect(throwLinePayload(goal, "deep_center", "incomplete").air_yards).toBe(11);
    expect(throwLinePayload(goal, "short_center", "incomplete").air_yards).toBeNull();
  });
});

describe("qbReceiverRefs", () => {
  it("lists each receiver of a pass once, with the season ESPN files him under", () => {
    const items = [
      play("Pass Reception", "#14 J.Maiava pass complete short middle to #17 K.Dixon-Wyatt caught at UO45", { toGoal: 61, parts: [["passer", "14"], ["receiver", "17"], ["tackler", "21"]] }),
      play("Pass Incompletion", "#14 J.Maiava pass incomplete short left to #17 K.Dixon-Wyatt thrown to UO45", { toGoal: 55, parts: [["passer", "14"], ["receiver", "17"], ["receiver", "17"]] }),
      play("Rush", "#8 K.Miller rush middle for 4 yards gain to the USC39", { toGoal: 65, parts: [["rusher", "8"]] }),
    ];
    expect(qbReceiverRefs({ items })).toEqual([{ id: "17", season: "2026" }]);
  });
});

describe("qbPbpQueue", () => {
  const his = ["a", "b", "c"].map((id) => ({ id }) as QbPbpPlay);
  it("puts the next play at the count charted, moved by Skip and Back", () => {
    expect(qbPbpQueue(his, 0)).toMatchObject({ next: { id: "a" }, prev: null, number: 1, total: 3, extra: 0 });
    expect(qbPbpQueue(his, 1, 1)).toMatchObject({ next: { id: "c" }, prev: { id: "b" }, number: 3 });
    expect(qbPbpQueue(his, 2, -1)).toMatchObject({ next: { id: "b" }, prev: { id: "a" } });
    expect(qbPbpQueue(his, 0, -3).next?.id).toBe("a");
  });
  it("ends when all are charted and counts what is charted beyond them", () => {
    expect(qbPbpQueue(his, 5)).toMatchObject({ next: null, prev: { id: "c" }, number: 3, extra: 2 });
  });
});
