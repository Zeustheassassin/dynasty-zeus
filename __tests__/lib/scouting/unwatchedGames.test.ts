import { describe, it, expect } from "vitest";
import {
  chartedGamesByProspect,
  alreadyLoggedWarning,
  countUnwatched,
  foldName,
  sameGamesLogged,
  matchesNameSearch,
  newGameFields,
  nextGameSlot,
  normalizeTapeSource,
  tapeLink,
  tapeSourceSuggestions,
  unwatchedByProspect,
  unwatchedDynasty,
} from "../../../lib/scouting/unwatchedGames";
import type { Prospect, ScoutingGame } from "../../../lib/types";

// 2026-11-16, the user: a list of "all the logged games that do not have any
// charted plays associated with them … right now it might show '8 charted games'
// but really i only charted 6 and 2 havent been completed yet."

type P = Pick<Prospect, "id" | "name" | "position" | "draft_class_year" | "personal_rank" | "board_scores">;
const prospect = (id: string, extra: Partial<P> = {}): P =>
  ({ id, name: id, position: "WR", draft_class_year: 2027, personal_rank: null, ...extra });
const scored = (dynasty: number | null) =>
  ({ board_scores: { dynasty, plus: null, sample: { n: null, share: 0, tier: "low" }, weights: { age: 1, size: 1, draft: 1 }, saved_at: "2026-11-18T00:00:00Z" } }) as Partial<P>;
const game = (id: string, prospect_id: string, season_year = 2026, game_slot = 1) =>
  ({ id, prospect_id, season_year, game_slot, opponent: `Opp ${id}`, game_type: "regular" }) as ScoutingGame;

// 2026-11-19, the user: on the Prospects lists, "mark how many games i have
// logged vs how many i have charted" ("6/8G").
describe("chartedGamesByProspect", () => {
  it("counts each prospect's games with at least one play; logged minus charted is his Unwatched count", () => {
    const games = [game("g1", "a"), game("g2", "a"), game("g3", "a"), game("g4", "b")];
    const snaps = [
      { game_id: "g1", snaps_charted: 41 },
      { game_id: "g2", snaps_charted: 0 },
      { game_id: "g4", snaps_charted: 12 },
    ];
    const charted = chartedGamesByProspect(games, snaps);
    expect(charted.get("a")).toBe(1); // g3 has no snap row: unwatched, as on the Unwatched tab
    expect(charted.get("b")).toBe(1);
    const [group] = unwatchedByProspect(games, snaps, [prospect("a")]);
    expect(group.logged - group.games.length).toBe(charted.get("a"));
  });

  it("leaves out prospects with nothing charted, and snap rows for games not loaded", () => {
    const charted = chartedGamesByProspect([game("g1", "a")], [{ game_id: "g1", snaps_charted: 0 }, { game_id: "gone", snaps_charted: 9 }]);
    expect(charted.size).toBe(0);
  });
});

describe("unwatchedByProspect", () => {
  it("lists only games with no charted plays, and counts every logged game", () => {
    const games = [game("g1", "a", 2026, 1), game("g2", "a", 2026, 2), game("g3", "a", 2026, 3)];
    const groups = unwatchedByProspect(games, [
      { game_id: "g1", snaps_charted: 41 },
      { game_id: "g2", snaps_charted: 0 },
      { game_id: "g3", snaps_charted: 0 },
    ], [prospect("a")]);
    expect(groups).toHaveLength(1);
    expect(groups[0].games.map((g) => g.id)).toEqual(["g2", "g3"]);
    expect(groups[0].logged).toBe(3);
  });

  it("leaves out prospects whose every game is charted", () => {
    const groups = unwatchedByProspect([game("g1", "a")], [{ game_id: "g1", snaps_charted: 1 }], [prospect("a")]);
    expect(groups).toEqual([]);
  });

  it("calls a game with no play count unwatched (logged between the two reads)", () => {
    const groups = unwatchedByProspect([game("g1", "a")], [], [prospect("a")]);
    expect(groups[0].games.map((g) => g.id)).toEqual(["g1"]);
  });

  it("skips games whose prospect isn't on the board", () => {
    expect(unwatchedByProspect([game("g1", "gone")], [], [prospect("a")])).toEqual([]);
  });

  it("orders his games oldest season first, then by slot", () => {
    const games = [game("late", "a", 2026, 2), game("old", "a", 2025, 4), game("early", "a", 2026, 1)];
    const [group] = unwatchedByProspect(games, [], [prospect("a")]);
    expect(group.games.map((g) => g.id)).toEqual(["old", "early", "late"]);
  });

  // 2026-11-18, the user: order them by "dynasty score order from the big
  // board"; "Players with no Dynasty Score are the exception and get listed
  // above all others since i will want to watch guys i havent gotten eyes on
  // first and foremost".
  it("orders prospects by class, then no Dynasty Score first, then Dynasty highest first (positions mixed), then rank, then name", () => {
    const prospects = [
      prospect("te27", { position: "TE", ...scored(1.9) }),
      prospect("wr28", { draft_class_year: 2028 }),
      prospect("qbLow", { position: "QB", personal_rank: 1, ...scored(-0.4) }),
      prospect("rbHigh", { position: "RB", ...scored(2.3) }),
      prospect("wrTie5", { personal_rank: 5, ...scored(0.8) }),
      prospect("wrTie2", { personal_rank: 2, ...scored(0.8) }),
      prospect("noScoreB", { name: "B", ...scored(null) }),
      prospect("noScoreA", { name: "A" }),
      prospect("noScoreRanked", { position: "QB", personal_rank: 9 }),
    ];
    const games = prospects.map((p, i) => game(`g${i}`, p.id));
    expect(unwatchedByProspect(games, [], prospects).map((g) => g.prospect.id))
      .toEqual(["noScoreRanked", "noScoreA", "noScoreB", "rbHigh", "te27", "wrTie2", "wrTie5", "qbLow", "wr28"]);
  });

  it("reads the Dynasty Score the Big Board saved, null without one", () => {
    expect(unwatchedDynasty(prospect("a", scored(1.25)))).toBe(1.25);
    expect(unwatchedDynasty(prospect("a", scored(null)))).toBeNull();
    expect(unwatchedDynasty(prospect("a"))).toBeNull();
  });

  it("counts the games across groups", () => {
    const games = [game("g1", "a"), game("g2", "a", 2026, 2), game("g3", "b")];
    expect(countUnwatched(unwatchedByProspect(games, [], [prospect("a"), prospect("b")]))).toBe(3);
  });
});

// 2026-11-16, the user: "somewhere to mark where the tape is from for all the
// games i havent watched … Justin Bowick Colorado hasnt been watched yet and the
// tape is located on Dynasty Nerds", "Would be nice to mark it on that tab".
describe("tape source", () => {
  it("saves trimmed with single spaces, and blank as null", () => {
    expect(normalizeTapeSource("  Dynasty   Nerds ")).toBe("Dynasty Nerds");
    expect(normalizeTapeSource("   ")).toBeNull();
    expect(normalizeTapeSource("")).toBeNull();
    expect(normalizeTapeSource(null)).toBeNull();
    expect(normalizeTapeSource("x".repeat(400))).toHaveLength(300);
  });

  it("suggests the sources used, most-used first, one spelling per source, no links", () => {
    expect(tapeSourceSuggestions([
      "YouTube", "Dynasty Nerds", "dynasty nerds", "Dynasty Nerds", null, "", "https://youtu.be/abc", "ESPN+", "YouTube",
    ])).toEqual(["Dynasty Nerds", "YouTube", "ESPN+"]);
  });

  it("opens only http(s) links", () => {
    expect(tapeLink("https://youtu.be/abc")).toBe("https://youtu.be/abc");
    expect(tapeLink(" http://example.com/x ")).toBe("http://example.com/x");
    expect(tapeLink("Dynasty Nerds")).toBeNull();
    expect(tapeLink("javascript:alert(1)")).toBeNull();
    expect(tapeLink("https://")).toBeNull();
    expect(tapeLink(null)).toBeNull();
  });
});

// 2026-12-04, the user: on the Unwatched page, "add the ability to delete a game
// that is logged and unwatched and also add the ability to add a game for a
// prospect on this page? and add a search bar so i can quick search a prospect".
describe("name search", () => {
  it("folds case, accents, apostrophes and spacing", () => {
    expect(foldName("Trey’Dez  Green")).toBe("treydez green");
    expect(foldName("Theo Melin Öhrström")).toBe("theo melin ohrstrom");
    expect(foldName("Terrance Carter Jr.")).toBe("terrance carter jr");
  });

  it("matches every typed word, in any order; blank matches all", () => {
    expect(matchesNameSearch("Trey’Dez Green", "treydez")).toBe(true);
    expect(matchesNameSearch("Trey’Dez Green", "trey'dez")).toBe(true);
    expect(matchesNameSearch("Patrick Overmyer", "over pat")).toBe(true);
    expect(matchesNameSearch("Patrick Overmyer", "overmeyer")).toBe(false);
    expect(matchesNameSearch("Anyone", "   ")).toBe(true);
  });
});

describe("adding a game", () => {
  const games = [game("a", "p1", 2026, 1), game("b", "p1", 2026, 2), game("c", "p1", 2025, 1), game("d", "p2", 2026, 1)];

  it("takes the next slot in that season, his games only", () => {
    expect(nextGameSlot(games, "p1", 2026)).toBe(3);
    expect(nextGameSlot(games, "p1", 2025)).toBe(2);
    expect(nextGameSlot(games, "p1", 2024)).toBe(1);
    expect(nextGameSlot(games, "p3", 2026)).toBe(1);
  });

  it("saves a trimmed opponent and refuses a blank one", () => {
    expect(newGameFields("p1", { year: 2026, opponent: "  Penn   State ", type: "bowl" }, games))
      .toEqual({ prospect_id: "p1", season_year: 2026, opponent: "Penn State", game_slot: 3, game_type: "bowl" });
    expect(newGameFields("p1", { year: 2026, opponent: "   ", type: "regular" }, games)).toBeNull();
  });
});

// 2026-12-04, the user: "If i log a game i already watched ... will it flag it?"
describe("already logged", () => {
  const his = [
    game("a", "p1", 2026, 1),
    { ...game("b", "p1", 2026, 2), opponent: "Penn State" },
    { ...game("c", "p1", 2025, 1), opponent: "Penn State" },
    { ...game("d", "p1", 2026, 3), opponent: "Penn State", game_type: "playoff" },
  ] as ScoutingGame[];

  it("matches the same season and opponent, ignoring case and spacing", () => {
    expect(sameGamesLogged(his, 2026, "  penn  STATE ").map((g) => g.id)).toEqual(["b", "d"]);
    expect(sameGamesLogged(his, 2024, "Penn State")).toEqual([]);
    expect(sameGamesLogged(his, 2026, "Penn")).toEqual([]);
    expect(sameGamesLogged(his, 2026, "  ")).toEqual([]);
  });

  it("says how many times and whether each is charted", () => {
    const plays = (id: string) => ({ b: 54, d: 0 } as Record<string, number>)[id] ?? 0;
    expect(alreadyLoggedWarning(sameGamesLogged(his, 2026, "Penn State"), plays)).toBe(
      "Already logged 2 times: 2026 Penn State, charted, 54 plays; 2026 Penn State (playoff), not charted yet. Add it again only if it's a second meeting (a rematch).",
    );
    expect(alreadyLoggedWarning(sameGamesLogged(his, 2025, "Penn State"), () => null)).toBe(
      "Already logged: 2025 Penn State. Add it again only if it's a second meeting (a rematch).",
    );
    expect(alreadyLoggedWarning([], plays)).toBeNull();
  });
});
