// ============================================================
// Who calls each offense's plays (stage 8 of the 2026-11-29 prediction-model
// plan: the play-caller table the plan has me seed and the user check,
// ~32 rows a year). Pure.
// ============================================================
// nflverse gives each game's HEAD coach; a play-caller is someone else on
// about half the teams. PLAY_CALLER_SEED lists every caller who wasn't the
// head coach, 2018 on (from_week = his first game calling them), from what
// I know; `sure: false` rows are the ones I wasn't certain of (mid-season
// hand-offs especially). Everything else defaults to nflverse's head coach.
// The 2026 rows were checked on 2026-11-30 against ESPN's "Who calls plays
// for every NFL team in 2026" (Sept 3, 2026) and team reports (Denver: Sean
// Payton took the calls back from Davis Webb before week 5).
// The user's corrections and confirmations live in nfl_play_callers
// (migration 115) and win over the seed for the same season / team /
// from_week; the hub's Play-callers tab shows the current season's 32 rows.
//
// Caller "?" = a play-caller I don't know (a defensive head coach's OC in a
// season past my knowledge): the model treats him as one person for that
// team-season (`${team} OC ${season}`), first-time caller, until the user
// names him.
// `mentor` = the play-caller he worked under, whose tendencies stand in for
// a first-time caller's (the coaching tree: "map coaches' paths", D11).
// ============================================================

export type CallerRole = "HC" | "OC" | "other";

export interface PlayCallerRow {
  season: number;
  team: string;
  fromWeek: number;
  /** "?" = unknown. */
  caller: string;
  role: CallerRole;
  /** Was I (or the user, for a saved row) sure of it? */
  sure: boolean;
  mentor?: string | null;
  note?: string | null;
}

type Seed = [season: number, team: string, fromWeek: number, caller: string, role: CallerRole, sure: boolean, mentor?: string];

const SEED: Seed[] = [
  // ARI
  [2018, "ARI", 1, "Mike McCoy", "OC", true], [2018, "ARI", 8, "Byron Leftwich", "OC", true, "Bruce Arians"],
  [2023, "ARI", 1, "Drew Petzing", "OC", true, "Kevin Stefanski"], [2024, "ARI", 1, "Drew Petzing", "OC", true], [2025, "ARI", 1, "Drew Petzing", "OC", true],
  [2026, "ARI", 1, "Mike LaFleur", "HC", true, "Kyle Shanahan"],
  // ATL
  [2018, "ATL", 1, "Steve Sarkisian", "OC", true], [2019, "ATL", 1, "Dirk Koetter", "OC", true], [2020, "ATL", 1, "Dirk Koetter", "OC", true],
  [2024, "ATL", 1, "Zac Robinson", "OC", true, "Sean McVay"], [2025, "ATL", 1, "Zac Robinson", "OC", true],
  [2026, "ATL", 1, "Tommy Rees", "OC", true, "Kevin Stefanski"],
  // BAL
  [2018, "BAL", 1, "Marty Mornhinweg", "OC", false],
  [2019, "BAL", 1, "Greg Roman", "OC", true], [2020, "BAL", 1, "Greg Roman", "OC", true], [2021, "BAL", 1, "Greg Roman", "OC", true], [2022, "BAL", 1, "Greg Roman", "OC", true],
  [2023, "BAL", 1, "Todd Monken", "OC", true], [2024, "BAL", 1, "Todd Monken", "OC", true], [2025, "BAL", 1, "Todd Monken", "OC", true],
  [2026, "BAL", 1, "Declan Doyle", "OC", true, "Ben Johnson"],
  // BUF
  [2018, "BUF", 1, "Brian Daboll", "OC", true], [2019, "BUF", 1, "Brian Daboll", "OC", true], [2020, "BUF", 1, "Brian Daboll", "OC", true], [2021, "BUF", 1, "Brian Daboll", "OC", true],
  [2022, "BUF", 1, "Ken Dorsey", "OC", true], [2023, "BUF", 1, "Ken Dorsey", "OC", true], [2023, "BUF", 11, "Joe Brady", "OC", true],
  [2024, "BUF", 1, "Joe Brady", "OC", true], [2025, "BUF", 1, "Joe Brady", "OC", true],
  [2026, "BUF", 1, "Joe Brady", "HC", true],
  // CAR
  [2018, "CAR", 1, "Norv Turner", "OC", true], [2019, "CAR", 1, "Norv Turner", "OC", true], [2019, "CAR", 14, "Scott Turner", "OC", false, "Norv Turner"],
  [2020, "CAR", 1, "Joe Brady", "OC", true, "Sean Payton"], [2021, "CAR", 1, "Joe Brady", "OC", true], [2021, "CAR", 14, "Jeff Nixon", "OC", false],
  [2022, "CAR", 1, "Ben McAdoo", "OC", true], [2023, "CAR", 8, "Thomas Brown", "OC", false, "Sean McVay"],
  [2026, "CAR", 1, "Brad Idzik", "OC", true, "Dave Canales"],
  // CHI
  [2020, "CHI", 10, "Bill Lazor", "OC", false], [2021, "CHI", 4, "Bill Lazor", "OC", false],
  [2022, "CHI", 1, "Luke Getsy", "OC", true, "Matt LaFleur"], [2023, "CHI", 1, "Luke Getsy", "OC", true],
  [2024, "CHI", 1, "Shane Waldron", "OC", true, "Sean McVay"], [2024, "CHI", 11, "Thomas Brown", "OC", true],
  // CIN
  [2018, "CIN", 1, "Bill Lazor", "OC", true],
  // CLE
  [2018, "CLE", 1, "Todd Haley", "OC", true], [2018, "CLE", 9, "Freddie Kitchens", "OC", true],
  [2024, "CLE", 8, "Ken Dorsey", "OC", false], [2025, "CLE", 10, "Tommy Rees", "OC", true, "Kevin Stefanski"],
  [2026, "CLE", 1, "Todd Monken", "HC", true],
  // DAL
  [2018, "DAL", 1, "Scott Linehan", "OC", true],
  [2019, "DAL", 1, "Kellen Moore", "OC", true, "Scott Linehan"], [2020, "DAL", 1, "Kellen Moore", "OC", true], [2021, "DAL", 1, "Kellen Moore", "OC", true], [2022, "DAL", 1, "Kellen Moore", "OC", true],
  [2025, "DAL", 1, "Brian Schottenheimer", "HC", false],
  // DEN
  [2018, "DEN", 1, "Bill Musgrave", "OC", true], [2019, "DEN", 1, "Rich Scangarello", "OC", true, "Kyle Shanahan"],
  [2020, "DEN", 1, "Pat Shurmur", "OC", true], [2021, "DEN", 1, "Pat Shurmur", "OC", true],
  [2022, "DEN", 7, "Klint Kubiak", "OC", false, "Gary Kubiak"],
  [2026, "DEN", 1, "Davis Webb", "OC", true, "Sean Payton"], [2026, "DEN", 5, "Sean Payton", "HC", true],
  // DET
  [2018, "DET", 1, "Jim Bob Cooter", "OC", true], [2019, "DET", 1, "Darrell Bevell", "OC", true], [2020, "DET", 1, "Darrell Bevell", "OC", true],
  [2021, "DET", 1, "Anthony Lynn", "OC", true], [2021, "DET", 10, "Dan Campbell", "HC", true],
  [2022, "DET", 1, "Ben Johnson", "OC", true], [2023, "DET", 1, "Ben Johnson", "OC", true], [2024, "DET", 1, "Ben Johnson", "OC", true],
  [2025, "DET", 1, "John Morton", "OC", true, "Ben Johnson"], [2025, "DET", 10, "Dan Campbell", "HC", true],
  [2026, "DET", 1, "Drew Petzing", "OC", true],
  // HOU
  [2020, "HOU", 1, "Tim Kelly", "OC", false, "Bill O'Brien"], [2021, "HOU", 1, "Tim Kelly", "OC", true],
  [2022, "HOU", 1, "Pep Hamilton", "OC", true],
  [2023, "HOU", 1, "Bobby Slowik", "OC", true, "Kyle Shanahan"], [2024, "HOU", 1, "Bobby Slowik", "OC", true],
  [2025, "HOU", 1, "Nick Caley", "OC", true, "Sean McVay"], [2026, "HOU", 1, "Nick Caley", "OC", true],
  // IND
  [2022, "IND", 10, "Parks Frazier", "other", true],
  // JAX
  [2018, "JAX", 1, "Nathaniel Hackett", "OC", true], [2018, "JAX", 13, "Scott Milanovich", "OC", true],
  [2019, "JAX", 1, "John DeFilippo", "OC", true], [2020, "JAX", 1, "Jay Gruden", "OC", true], [2021, "JAX", 1, "Darrell Bevell", "OC", true],
  [2023, "JAX", 1, "Press Taylor", "OC", true, "Doug Pederson"], [2024, "JAX", 1, "Press Taylor", "OC", false],
  // LAC
  [2018, "LAC", 1, "Ken Whisenhunt", "OC", true], [2019, "LAC", 1, "Ken Whisenhunt", "OC", true], [2019, "LAC", 9, "Shane Steichen", "OC", true],
  [2020, "LAC", 1, "Shane Steichen", "OC", true], [2021, "LAC", 1, "Joe Lombardi", "OC", true, "Sean Payton"], [2022, "LAC", 1, "Joe Lombardi", "OC", true],
  [2023, "LAC", 1, "Kellen Moore", "OC", true], [2024, "LAC", 1, "Greg Roman", "OC", true], [2025, "LAC", 1, "Greg Roman", "OC", true],
  [2026, "LAC", 1, "Mike McDaniel", "OC", true],
  // LV
  [2021, "LV", 6, "Greg Olson", "OC", true], [2023, "LV", 9, "Bo Hardegree", "OC", true, "Josh McDaniels"],
  [2024, "LV", 1, "Luke Getsy", "OC", true], [2024, "LV", 9, "Scott Turner", "OC", true],
  [2025, "LV", 1, "Chip Kelly", "OC", true], [2025, "LV", 11, "Greg Olson", "OC", false],
  [2026, "LV", 1, "Klint Kubiak", "HC", true],
  // MIA
  [2019, "MIA", 1, "Chad O'Shea", "OC", true, "Josh McDaniels"], [2020, "MIA", 1, "Chan Gailey", "OC", true], [2021, "MIA", 1, "George Godsey", "OC", false],
  [2026, "MIA", 1, "Bobby Slowik", "OC", true],
  // MIN
  [2018, "MIN", 1, "John DeFilippo", "OC", true], [2018, "MIN", 15, "Kevin Stefanski", "OC", true],
  [2019, "MIN", 1, "Kevin Stefanski", "OC", true], [2020, "MIN", 1, "Gary Kubiak", "OC", true], [2021, "MIN", 1, "Klint Kubiak", "OC", true, "Gary Kubiak"],
  // NE
  [2018, "NE", 1, "Josh McDaniels", "OC", true], [2019, "NE", 1, "Josh McDaniels", "OC", true], [2020, "NE", 1, "Josh McDaniels", "OC", true], [2021, "NE", 1, "Josh McDaniels", "OC", true],
  [2022, "NE", 1, "Matt Patricia", "other", true], [2023, "NE", 1, "Bill O'Brien", "OC", true], [2024, "NE", 1, "Alex Van Pelt", "OC", true],
  [2025, "NE", 1, "Josh McDaniels", "OC", true], [2026, "NE", 1, "Josh McDaniels", "OC", true],
  // NO
  [2022, "NO", 1, "Pete Carmichael", "OC", true, "Sean Payton"], [2023, "NO", 1, "Pete Carmichael", "OC", true],
  [2024, "NO", 1, "Klint Kubiak", "OC", true],
  // NYG
  [2020, "NYG", 1, "Jason Garrett", "OC", true], [2021, "NYG", 1, "Jason Garrett", "OC", true], [2021, "NYG", 12, "Freddie Kitchens", "OC", true],
  [2022, "NYG", 1, "Brian Daboll", "HC", false], [2023, "NYG", 1, "Mike Kafka", "OC", false, "Andy Reid"], [2024, "NYG", 1, "Brian Daboll", "HC", false],
  [2025, "NYG", 11, "Mike Kafka", "HC", false],
  [2026, "NYG", 1, "Matt Nagy", "OC", true],
  // NYJ
  [2018, "NYJ", 1, "Jeremy Bates", "OC", true],
  [2021, "NYJ", 1, "Mike LaFleur", "OC", true, "Kyle Shanahan"], [2022, "NYJ", 1, "Mike LaFleur", "OC", true],
  [2023, "NYJ", 1, "Nathaniel Hackett", "OC", true], [2024, "NYJ", 1, "Nathaniel Hackett", "OC", true], [2024, "NYJ", 6, "Todd Downing", "OC", false],
  [2025, "NYJ", 1, "Tanner Engstrand", "OC", true, "Ben Johnson"],
  [2026, "NYJ", 1, "Frank Reich", "OC", true],
  // PHI
  [2021, "PHI", 9, "Shane Steichen", "OC", false], [2022, "PHI", 1, "Shane Steichen", "OC", true],
  [2023, "PHI", 1, "Brian Johnson", "OC", true, "Shane Steichen"], [2024, "PHI", 1, "Kellen Moore", "OC", true], [2025, "PHI", 1, "Kevin Patullo", "OC", true, "Nick Sirianni"],
  [2026, "PHI", 1, "Sean Mannion", "OC", true, "Matt LaFleur"],
  // PIT
  [2018, "PIT", 1, "Randy Fichtner", "OC", true], [2019, "PIT", 1, "Randy Fichtner", "OC", true], [2020, "PIT", 1, "Randy Fichtner", "OC", true],
  [2021, "PIT", 1, "Matt Canada", "OC", true], [2022, "PIT", 1, "Matt Canada", "OC", true], [2023, "PIT", 1, "Matt Canada", "OC", true], [2023, "PIT", 12, "Mike Sullivan", "other", false],
  [2024, "PIT", 1, "Arthur Smith", "OC", true], [2025, "PIT", 1, "Arthur Smith", "OC", true],
  [2026, "PIT", 1, "Mike McCarthy", "HC", true],
  // SEA
  [2018, "SEA", 1, "Brian Schottenheimer", "OC", true], [2019, "SEA", 1, "Brian Schottenheimer", "OC", true], [2020, "SEA", 1, "Brian Schottenheimer", "OC", true],
  [2021, "SEA", 1, "Shane Waldron", "OC", true, "Sean McVay"], [2022, "SEA", 1, "Shane Waldron", "OC", true], [2023, "SEA", 1, "Shane Waldron", "OC", true],
  [2024, "SEA", 1, "Ryan Grubb", "OC", true], [2025, "SEA", 1, "Klint Kubiak", "OC", true],
  [2026, "SEA", 1, "Brian Fleury", "OC", true, "Kyle Shanahan"],
  // TB
  [2018, "TB", 1, "Todd Monken", "OC", false],
  [2019, "TB", 1, "Byron Leftwich", "OC", true, "Bruce Arians"], [2020, "TB", 1, "Byron Leftwich", "OC", true], [2021, "TB", 1, "Byron Leftwich", "OC", true], [2022, "TB", 1, "Byron Leftwich", "OC", true],
  [2023, "TB", 1, "Dave Canales", "OC", true, "Shane Waldron"], [2024, "TB", 1, "Liam Coen", "OC", true, "Sean McVay"], [2025, "TB", 1, "Josh Grizzard", "OC", true],
  [2026, "TB", 1, "Zac Robinson", "OC", true],
  // TEN
  [2018, "TEN", 1, "Matt LaFleur", "OC", true, "Sean McVay"], [2019, "TEN", 1, "Arthur Smith", "OC", true], [2020, "TEN", 1, "Arthur Smith", "OC", true],
  [2021, "TEN", 1, "Todd Downing", "OC", true], [2022, "TEN", 1, "Todd Downing", "OC", true], [2023, "TEN", 1, "Tim Kelly", "OC", true],
  [2025, "TEN", 3, "Bo Hardegree", "OC", false],
  [2026, "TEN", 1, "Brian Daboll", "OC", true],
  // WAS
  [2019, "WAS", 6, "Kevin O'Connell", "OC", false],
  [2020, "WAS", 1, "Scott Turner", "OC", true, "Norv Turner"], [2021, "WAS", 1, "Scott Turner", "OC", true], [2022, "WAS", 1, "Scott Turner", "OC", true],
  [2023, "WAS", 1, "Eric Bieniemy", "OC", true, "Andy Reid"], [2024, "WAS", 1, "Kliff Kingsbury", "OC", true], [2025, "WAS", 1, "Kliff Kingsbury", "OC", true],
  [2026, "WAS", 1, "David Blough", "OC", true, "Kliff Kingsbury"],
];

export const PLAY_CALLER_SEED: readonly PlayCallerRow[] = SEED.map(([season, team, fromWeek, caller, role, sure, mentor]) => ({
  season, team, fromWeek, caller, role, sure, mentor: mentor ?? null, note: null,
}));

export const UNKNOWN_CALLER = "?";

/** An nfl_play_callers row (migration 115): the user's, so it counts as sure. */
export interface PlayCallerDbRow { season: number; team: string; from_week: number; caller: string; role: string; mentor: string | null; note: string | null; updated_at: string | null }

export const callerRowFromDb = (r: PlayCallerDbRow): PlayCallerRow => ({
  season: r.season, team: r.team, fromWeek: r.from_week, caller: r.caller,
  role: (["HC", "OC", "other"].includes(r.role) ? r.role : "OC") as CallerRole, sure: true, mentor: r.mentor, note: r.note,
});

/** The seed with the user's saved rows on top (same season / team / from_week: theirs wins). */
export function mergeCallerRows(seed: readonly PlayCallerRow[], saved: readonly PlayCallerRow[]): PlayCallerRow[] {
  const out = new Map<string, PlayCallerRow>();
  for (const r of [...seed, ...saved]) out.set(`${r.season}|${r.team}|${r.fromWeek}`, r);
  return [...out.values()].sort((a, b) => a.season - b.season || a.team.localeCompare(b.team) || a.fromWeek - b.fromWeek);
}

export interface ResolvedCaller {
  /** The caller's name (a stand-in `${team} OC ${season}` when unknown). */
  name: string;
  role: CallerRole;
  /** Where it came from: a table row (seed or the user's), or nflverse's head coach. */
  from: "table" | "head coach";
  mentor: string | null;
  sure: boolean;
}

/** `(season, week, team, head coach)` → who called that game's plays. */
export function callerResolver(rows: readonly PlayCallerRow[]): (season: number, week: number, team: string, headCoach: string | null) => ResolvedCaller | null {
  const by = new Map<string, PlayCallerRow[]>();
  for (const r of rows) {
    const key = `${r.season}|${r.team}`;
    const list = by.get(key);
    if (list) list.push(r);
    else by.set(key, [r]);
  }
  for (const list of by.values()) list.sort((a, b) => a.fromWeek - b.fromWeek);
  return (season, week, team, headCoach) => {
    let row: PlayCallerRow | null = null;
    for (const r of by.get(`${season}|${team}`) ?? []) if (r.fromWeek <= week) row = r;
    if (row) {
      return {
        name: row.caller === UNKNOWN_CALLER ? `${team} OC ${season}` : row.caller, role: row.role, from: "table",
        mentor: row.mentor ?? null, sure: row.sure,
      };
    }
    return headCoach ? { name: headCoach, role: "HC", from: "head coach", mentor: null, sure: true } : null;
  };
}
