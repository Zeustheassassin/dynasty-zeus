import { describe, it, expect } from "vitest";
import {
  allStarGameOf, draftFocus, draftFocusSortValue, inDraftWhy, jsonObjectsAt, keepMineListWrite, listPlayerKey, mergeListRows, newProspectFields, nextPayload,
  parseAllStarPage, parseDraftanomics, parseHbcu, parsePfn, parseSeniorBowl, parseShrineBowl, pickListWrite, planLists, rosterPageOf, saysCycleRoster,
  sitemapPages, skipMarkCycle, takeListWrite, titleCaseName,
  allStarGamesIn, invitePick, parsePastedInvites, pastedRemovalWrites, pastedRows, withoutPastedPlayer,
  type ListRow,
} from "../../../lib/scouting/declarationLists";
import { addPastedInvites, normalizePastedInvites, type PastedInvite } from "../../../lib/scouting/allStarGames";
import {
  allStarLine, clearStatusWrite, collegeStatusItems, passesStatusFilter, planPortal, readCollegeStatus, statusChecks, statusLine, toPortalRows,
  type CollegeStatusSaved, type StatusDueInputs, type StatusProspect,
} from "../../../lib/scouting/collegeStatus";
import { buildChartNext, type ChartNextInputs } from "../../../lib/scouting/chartNext";
import type { ProspectWithStats, ScoutingGame } from "../../../lib/types";

// The 2026-12-12 follow-up to W2: Declared / Returning and senior all-star invites from the public trackers, the
// players not on the user's lists, and "in the draft" leading the Draft sort and Chart Next. The silent risks: a
// status saved onto the wrong prospect, a hand-set status or a transfer overwritten, an invite lost by another
// write, and someone added to the lists by himself.

const CYCLE = 2027;

let n = 0;
const prospect = (name: string, position: string, school: string | null, over: Partial<StatusProspect> = {}): StatusProspect =>
  ({ id: `p${++n}`, name, position, school, draft_class_year: 2027, eligible_thru_year: 2028, draft_round: null, overall_rank: null, college_status: null, ...over });

const row = (name: string, position: string, school: string | null, over: Partial<ListRow> = {}): ListRow =>
  ({ source: "pfn", name, position, school, status: "declared", allStar: null, on: "2026-12-10", link: "https://x.com/a/status/1", note: null, ...over });

const plan = (ps: StatusProspect[], rs: ListRow[], skipped?: Set<string>) => planLists(ps, mergeListRows(rs), CYCLE, skipped);
const saveOf = (p: ReturnType<typeof plan>, id: string) => p.writes.find((w) => w.id === id)?.college_status ?? undefined;

// ── The pages ───────────────────────────────────────────────

/** A Next.js page carrying `objects` in its flight payload, split over two pushes like the real ones. */
function nextPage(title: string, objects: unknown[]): string {
  const payload = `1:["$","div",null,{"rows":${JSON.stringify(objects)}}]`;
  const half = Math.floor(payload.length / 2);
  const push = (s: string) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;
  return `<html><head><title>${title}</title></head><body>${push(payload.slice(0, half))}${push(payload.slice(half))}</body></html>`;
}

describe("reading the pages", () => {
  it("joins a Next.js payload and finds the records in it, strings with braces and quotes and all", () => {
    const html = nextPage("t", [{ id: "a", name: "A {b} \"c\"", status: "declared" }, { id: "b", name: "B" }]);
    expect(nextPayload(html)).toContain("\"rows\":");
    expect(jsonObjectsAt(nextPayload(html), "{\"id\":\"").map((o) => o.name)).toEqual(["A {b} \"c\"", "B"]);
  });

  it("PFN: Declared, Returning and all-star invites at the skill positions, for the page's draft only", () => {
    const html = nextPage("2027 NFL Draft Declarations Tracker", [
      { id: "drew-mestemaker", name: "Drew Mestemaker", position: "QB", school: "Oklahoma State", status: "declared", date: "2026-12-12", reason: "Declaring after redshirt sophomore season", link: "https://x.com/p/status/1", underclassman: true },
      { id: "koby-howard", name: "Koby Howard", position: "WR", school: "Penn State", status: "returning", date: "2026-12-11", reason: "Returning", link: null },
      { id: "beau-brungard", name: "Beau Brungard", position: "QB", school: "Youngstown State", status: "allstar", date: "2026-12-01", reason: "Accepted Shrine Bowl Invite", link: "https://x.com/y/status/2" },
      { id: "greg-johnson", name: "Greg Johnson", position: "OG", school: "Minnesota", status: "declared", date: "2026-12-12" },
      { id: "nav", name: "Menu", position: "QB" },
    ]);
    const rs = parsePfn(html, 2027);
    expect(rs.map((r) => [r.name, r.status, r.allStar, r.on])).toEqual([
      ["Drew Mestemaker", "declared", null, "2026-12-12"],
      ["Koby Howard", "returning", null, "2026-12-11"],
      ["Beau Brungard", null, "shrine", "2026-12-01"],
    ]);
    expect(rs[0].link).toBe("https://x.com/p/status/1");
    expect(parsePfn(html, 2028)).toEqual([]);
    expect(parsePfn("<html>2027 NFL Draft Declarations</html>", 2027)).toEqual([]);
  });

  it("Draftanomics: a player's latest Declared or Returning; a bowl opt-out and another class's player are not read", () => {
    const html = nextPage("2027 NFL Draft Declarations Tracker", [
      { player_id: "UPCOMING_2027_andrew_rappleyea_penn_state", name: "Andrew Rappleyea", position: "TE", school: "Penn State", statuses: [
        { status: "declared", announced_at: "2026-12-07", sources: [{ url: "https://espn.com/a" }] },
        { status: "opt_out", announced_at: "2026-12-07", game: "Music City Bowl" },
      ] },
      { player_id: "UPCOMING_2027_nico_iamaleava_ucla", name: "Nico Iamaleava", position: "QB", school: "UCLA", statuses: [{ status: "returning", announced_at: "2026-10-29", sources: [] }] },
      { player_id: "UPCOMING_2028_some_one", name: "Some One", position: "WR", school: "X", statuses: [{ status: "declared", announced_at: "2026-12-01" }] },
    ]);
    expect(parseDraftanomics(html, 2027).map((r) => [r.name, r.status, r.on, r.link])).toEqual([
      ["Andrew Rappleyea", "declared", "2026-12-07", "https://espn.com/a"],
      ["Nico Iamaleava", "returning", "2026-10-29", null],
    ]);
  });

  it("the Senior Bowl's table: names in their own case, skill positions, the year's page only", () => {
    const tr = (school: string, first: string, last: string, pos: string) =>
      `<tr><th scope="row"><img src="x.jpg"></th><td><small>${school}</small></td><td><span>${first}</span></td><td><span>${last}</span></td><td class="d-none"></td><td class="d-none"></td><td></td><td class="text-center">${pos}</td></tr>`;
    const html = `<h2>2027 Accepted Invites</h2><table class="table" id="playersTable"><thead><tr><th>Logo</th></tr></thead><tbody>${
      tr("Oklahoma", "ISAIAH", "SATEGNA III", "WR") + tr("Texas A&amp;M", "JOHN", "O'NEIL-SMITH", "TE") + tr("Alabama", "KEON", "SABB", "S")}</tbody></table>`;
    const rs = parseSeniorBowl(html, 2027);
    expect(rs.map((r) => [r.name, r.school, r.position, r.allStar, r.status])).toEqual([
      ["Isaiah Sategna III", "Oklahoma", "WR", "senior", null],
      ["John O'Neil-Smith", "Texas A&M", "TE", "senior", null],
    ]);
    expect(parseSeniorBowl(html, 2028)).toEqual([]);
    expect(titleCaseName("JUNIOR SHERRILL JR")).toBe("Junior Sherrill Jr.");
    expect(allStarGameOf("Accepted Sr. Bowl Invite")).toBe("senior");
    expect(allStarGameOf("Accepted East-West Shrine Bowl invite")).toBe("shrine");
    expect(allStarGameOf("Accepted Hula Bowl invite")).toBe("hula");
    expect(allStarGameOf("Accepted American Bowl Invite")).toBe("american");
    expect(allStarGameOf("Navy All-American Bowl")).toBe("other");
    expect(allStarGameOf("Selected for the HBCU Legacy Bowl")).toBe("hbcu");
    expect(allStarGameOf("Tropical Bowl")).toBe("other");
  });
});

// ── The all-star games' own sites ───────────────────────────
// The user, 12/16: "some of it still might be the 2026 roster etc if they have not updated yet". Every one of
// these must read nothing from a page that doesn't say it is this draft's.

describe("the all-star games' own rosters, this year's only", () => {
  /** The Shrine Bowl's page as it is: a logo cell before College / First Name / Last Name / Position. */
  const shrinePage = (heading: string, rows: [string, string, string, string][]) =>
    `<h1 class="elementor-heading-title">${heading}</h1><h4>2027</h4><table id="tablepress-54"><thead><tr class="row-1"><td class="column-1"></td><th>College</th><th>First Name</th><th>Last Name</th><th>Position</th></tr></thead><tbody>${
      rows.map(([c, f, l, p]) => `<tr class="row-2"><td class="column-1"><img src="x.png"style="width: 20px"></td><td>${c}</td><td>${f}</td><td>${l}</td><td>${p}</td></tr>`).join("")}</tbody></table>`;
  const shrineRows: [string, string, string, string][] = [
    ["SMU", "Kevin", "Jennings", "QB"], ["UAB", "Marlin", "Dean", "EDGE"], ["Northwestern", "Alex", "Honig", "TE"],
    ["Youngstown State", "Beau", "Brungard", "OW"], ["New Mexico State", "James", "Jones", "RB"],
  ];

  it("Shrine Bowl: the acceptances table at the skill positions, while the heading says the year", () => {
    const read = parseShrineBowl(shrinePage("2027 Team Rosters", shrineRows), 2027);
    expect(read.rows.map((r) => [r.name, r.school, r.position, r.allStar, r.status])).toEqual([
      ["Kevin Jennings", "SMU", "QB", "shrine", null], ["Alex Honig", "Northwestern", "TE", "shrine", null], ["James Jones", "New Mexico State", "RB", "shrine", null],
    ]);
    expect(read.players).toBe(5);
    expect(read.pending).toBeNull();
  });

  it("Shrine Bowl: last year's roster still up is pending, never read; so is a heading with only the game's date", () => {
    expect(parseShrineBowl(shrinePage("2026 Team Rosters", shrineRows), 2027)).toEqual({ rows: [], players: 0, pending: "the roster page doesn't show 2027 yet" });
    expect(parseShrineBowl(shrinePage("2027 Team Rosters", shrineRows), 2028).rows).toEqual([]);
    expect(saysCycleRoster("<h4>February 4, 2027</h4><h2>Rosters</h2>", 2027)).toBe(false);
    expect(saysCycleRoster("<h2>The <span>2027</span> Accepted Invites</h2>", 2027)).toBe(true);
    expect(parseShrineBowl(shrinePage("2027 Team Rosters", []), 2027)).toMatchObject({ rows: [], pending: "no 2027 acceptances posted yet" });
  });

  it("a site's roster page: the year's by its address; another year's is skipped; one without a year waits on its heading", () => {
    const hula = ["https://www.hulabowl.com/athlete-selection", "https://www.hulabowl.com/2026-athletes", "https://www.hulabowl.com/udfa", "https://www.hulabowl.com/nfl-draft"];
    expect(rosterPageOf(hula, 2027)).toBeNull();
    expect(rosterPageOf([...hula, "https://www.hulabowl.com/2027-athletes"], 2027)).toEqual({ url: "https://www.hulabowl.com/2027-athletes", yearInPath: true });
    const american = ["https://theamericanbowl.com/top-1000-watchlist", "https://theamericanbowl.com/historical", "https://theamericanbowl.com/coaches"];
    expect(rosterPageOf(american, 2027)).toBeNull();
    expect(rosterPageOf([...american, "https://theamericanbowl.com/roster"], 2027)).toEqual({ url: "https://theamericanbowl.com/roster", yearInPath: false });
    expect(sitemapPages("<urlset><url><loc>https://a.com/x?a=1&amp;b=2</loc></url><url><loc> https://a.com/y </loc></url></urlset>")).toEqual(["https://a.com/x?a=1&b=2", "https://a.com/y"]);
  });

  it("a found roster page: read when its address or heading says the year; a page of pictures is an error, not empty", () => {
    const table = `<table><tr><th>Name</th><th>Pos</th><th>School</th></tr><tr><td>JAYLON TOLBERT</td><td>QB</td><td>Alcorn State</td></tr><tr><td>Big Man</td><td>OL</td><td>Ohio</td></tr></table>`;
    const url = "https://theamericanbowl.com/roster";
    expect(parseAllStarPage(`<h1>Roster</h1>${table}`, 2027, "american", "american", url, false)?.rows).toEqual([]);
    expect(parseAllStarPage(`<h1>Roster</h1>${table}`, 2027, "american", "american", url, false)?.pending).toContain("may be last year's");
    const read = parseAllStarPage(`<h1>2027 American Bowl Roster</h1>${table}`, 2027, "american", "american", url, false)!;
    expect(read.rows.map((r) => [r.name, r.position, r.school, r.allStar, r.link])).toEqual([["Jaylon Tolbert", "QB", "Alcorn State", "american", url]]);
    expect(read.players).toBe(2);
    expect(parseAllStarPage(table, 2027, "hula", "hula", "https://www.hulabowl.com/2027-athletes", true)?.rows[0]).toMatchObject({ name: "Jaylon Tolbert", allStar: "hula" });
    expect(parseAllStarPage(`<h1>2027 Athletes</h1><img src="roster.png">`, 2027, "hula", "hula", "https://www.hulabowl.com/2027-athletes", true)).toBeNull();
  });

  it("HBCU Legacy Bowl: the year's players only, his first and last name joined, the day he was added", () => {
    const json = { result: [
      { first_name: "Jaylon", name: "Tolbert", position: "QB", school_name: "Alcorn State University", year: "2027", _createdAt: "2026-10-13T15:00:00Z" },
      { first_name: "Justin ", name: "Smith-Brown", position: "WR", school_name: "South Carolina State University", year: "2025", _createdAt: "2024-11-13T20:09:39Z" },
      { first_name: "Michael", name: "Akins", position: "DE", school_name: "Texas Southern University", year: "2027" },
    ] };
    const read = parseHbcu(json, 2027);
    expect(read.rows.map((r) => [r.name, r.position, r.school, r.allStar, r.on])).toEqual([["Jaylon Tolbert", "QB", "Alcorn State University", "hbcu", "2026-10-13"]]);
    expect(read.players).toBe(2);
    expect(parseHbcu({ result: [json.result[1]] }, 2027)).toEqual({ rows: [], players: 0, pending: "no 2027 players named on the site yet" });
    expect(parseHbcu({ nope: 1 }, 2027).rows).toEqual([]);
  });

  it("an HBCU or American Bowl invite reads with its own article; an old saved 'other' still reads", () => {
    expect(allStarLine({ game: "hbcu", cycle: 2027, key: "k", on: null })).toBe("Accepted an HBCU Legacy Bowl invite (2027 draft)");
    expect(allStarLine({ game: "american", cycle: 2027, key: "k", on: null })).toBe("Accepted an American Bowl invite (2027 draft)");
    expect(allStarLine({ game: "hula", cycle: 2027, key: "k", on: null })).toBe("Accepted a Hula Bowl invite (2027 draft)");
    expect(readCollegeStatus({ allstar: { game: "other", cycle: 2027, key: "k", on: null } }).allstar?.game).toBe("other");
    expect(readCollegeStatus({ allstar: { game: "hula", cycle: 2027, key: "k", on: null, src: ["hula", "nope"] } }).allstar).toMatchObject({ game: "hula", src: ["hula"] });
  });

  it("a Shrine Bowl player on PFN and on the Shrine Bowl's own list is one player, both sources kept", () => {
    const [pl, ...rest] = mergeListRows([
      row("Alex Honig", "TE", "Northwestern", { status: "declared", allStar: null }),
      row("Alex Honig", "TE", "Northwestern", { source: "shrine", status: null, allStar: "shrine", on: null }),
    ]);
    expect(rest).toEqual([]);
    expect(pl).toMatchObject({ status: "declared", allStar: "shrine", allStarSrc: ["shrine"] });
  });
});

// ── One player across the lists ─────────────────────────────

describe("merging the lists", () => {
  it("one player on two lists is one, with the earliest day, every list, PFN's link, and his invite", () => {
    const [pl, ...rest] = mergeListRows([
      row("Brendan Sorsby", "QB", "Texas Tech", { source: "draftanomics", on: "2026-06-30", link: "https://da/1" }),
      row("Brendan Sorsby", "QB", "Texas Tech", { source: "pfn", status: null, allStar: "senior", on: "2026-12-01" }),
      row("BRENDAN SORSBY", "QB", "Texas Tech", { source: "seniorbowl", status: null, allStar: "senior", on: null, link: null }),
    ]);
    expect(rest).toEqual([]);
    expect(pl).toMatchObject({ status: "declared", conflict: false, statusOn: "2026-06-30", statusSrc: ["draftanomics"], link: "https://da/1", allStar: "senior", allStarOn: "2026-12-01", allStarSrc: ["pfn", "seniorbowl"] });
  });

  it("two lists that disagree are a conflict with no status; the same name at two schools is two players", () => {
    const [pl] = mergeListRows([row("Collin Dixon", "WR", "Illinois"), row("Collin Dixon", "WR", "Illinois", { source: "draftanomics", status: "returning" })]);
    expect(pl).toMatchObject({ status: null, conflict: true });
    expect(mergeListRows([row("Chris Smith", "RB", "Iowa"), row("Chris Smith", "RB", "Utah")])).toHaveLength(2);
  });
});

// ── Matching ────────────────────────────────────────────────

describe("planLists: who the lists fill by themselves", () => {
  it("his name, his position and his school: Declared saved by itself, with its day, lists and link", () => {
    const p = prospect("Trey'Dez Green", "TE", "LSU");
    const out = plan([p], [row("TreyDez Green", "TE", "LSU", { on: "2026-12-11" })]);
    expect(out.counts.filled).toBe(1);
    expect(saveOf(out, p.id)).toEqual({ status: { status: "declared", cycle: 2027, on: "2026-12-11", by: "list", key: listPlayerKey("TreyDez Green", "LSU", "TE"), src: ["pfn"], link: "https://x.com/a/status/1" } });
    expect(statusLine(readCollegeStatus(saveOf(out, p.id)).status!)).toBe("Declared for the 2027 draft · Dec 11, 2026 · from PFN");
  });

  it("nothing is saved again when what is saved already matches", () => {
    const p = prospect("Cam Cook", "RB", "West Virginia");
    const first = plan([p], [row("Cam Cook", "RB", "West Virginia")]);
    const again = plan([{ ...p, college_status: saveOf(first, p.id) }], [row("Cam Cook", "RB", "West Virginia")]);
    expect(again.writes).toEqual([]);
    expect(again.counts.filled).toBe(1);
  });

  it("an invite alone: saved beside no status, and kept when a status comes later", () => {
    const p = prospect("Eli Gillman", "RB", "Montana", { eligible_thru_year: 2027 });
    const out = plan([p], [row("Eli Gillman", "RB", "Montana", { status: null, allStar: "senior", on: "2026-12-01" })]);
    const saved = saveOf(out, p.id)!;
    expect(saved.status).toBeUndefined();
    expect(saved.allstar).toMatchObject({ game: "senior", cycle: 2027, on: "2026-12-01" });
    const later = plan([{ ...p, college_status: saved }], [
      row("Eli Gillman", "RB", "Montana", { status: null, allStar: "senior", on: "2026-12-01" }),
      row("Eli Gillman", "RB", "Montana", { source: "draftanomics", on: "2026-12-20" }),
    ]);
    expect(saveOf(later, p.id)).toMatchObject({ status: { status: "declared", by: "list" }, allstar: { game: "senior" } });
  });

  it("another school, another position, a near name, or two of his answering to one entry: never by itself", () => {
    const moved = prospect("Jordan Dwyer", "WR", "SMU");
    const near = prospect("Rod Robinson", "RB", "UAB");
    const twinA = prospect("Chris Smith", "WR", "Iowa"), twinB = prospect("Chris Smith", "WR", "Iowa");
    const out = plan([moved, near, twinA, twinB], [
      row("Jordan Dwyer", "WR", "TCU"), row("Roderick Robinson", "RB", "UAB"), row("Chris Smith", "WR", "Iowa"),
    ]);
    expect(out.writes).toEqual([]);
    expect(out.counts.pick).toBe(4);
    expect(out.rows.find((r) => r.prospect.id === moved.id)!.candidates[0]).toMatchObject({ why: "same_name", sameSchool: false, sure: false });
  });

  it("a transfer's new school counts as his", () => {
    const p = prospect("Ray Coney", "WR", "Ole Miss", { college_status: { status: { status: "transferred", cycle: 2027, on: null, to: "Texas A&M", from: "Ole Miss", by: "portal", key: "k" } } });
    const out = plan([p], [row("Ray Coney", "WR", "Texas A&M", { status: "returning" })]);
    expect(out.rows[0].state).toBe("filled");
    expect(out.writes).toEqual([]); // a transfer is returning: no disagreement, and the portal's status stays
  });

  it("a status set by hand is never changed; the disagreement shows until Keep mine, and Take the lists' replaces it", () => {
    const p = prospect("Collin Dixon", "WR", "Illinois", { college_status: { status: { status: "returning", cycle: 2027, on: "2026-11-01", by: "user" } } });
    const rs = [row("Collin Dixon", "WR", "Illinois")];
    const out = plan([p], rs);
    expect(out.writes).toEqual([]);
    expect(out.rows[0].state).toBe("differs");
    const pl = out.rows[0].player!;
    const kept = { ...p, college_status: keepMineListWrite(p, pl).college_status };
    expect(readCollegeStatus(kept.college_status).status?.by).toBe("user");
    expect(plan([kept], rs).rows).toEqual([]);
    expect(readCollegeStatus(takeListWrite(p, pl, CYCLE).college_status).status).toMatchObject({ status: "declared", by: "list" });
  });

  it("a portal transfer is never changed: a list's Declared against it is shown", () => {
    const p = prospect("Makai Cope", "WR", "Missouri State", { college_status: { status: { status: "transferred", cycle: 2027, on: null, to: null, from: "Missouri State", by: "portal", key: "k" } } });
    const out = plan([p], [row("Makai Cope", "WR", "Missouri State")]);
    expect(out.writes).toEqual([]);
    expect(out.rows[0].state).toBe("differs");
  });

  it("the lists disagreeing about him fills nothing and asks", () => {
    const p = prospect("Collin Dixon", "WR", "Illinois");
    const out = plan([p], [row("Collin Dixon", "WR", "Illinois"), row("Collin Dixon", "WR", "Illinois", { source: "draftanomics", status: "returning" })]);
    expect(out.writes).toEqual([]);
    expect(out.rows[0].state).toBe("conflict");
  });

  it("This is him saves the entry's status and invite; Not him (or clearing) never offers it again and takes an invite from it off", () => {
    const p = prospect("Rod Robinson", "RB", "UAB");
    const rs = [row("Roderick Robinson", "RB", "UAB", { allStar: "shrine" })];
    const pl = plan([p], rs).rows[0].candidates[0].player;
    const picked = { ...p, college_status: pickListWrite(p, pl, CYCLE).college_status };
    expect(readCollegeStatus(picked.college_status)).toMatchObject({ status: { status: "declared", by: "list", key: pl.key }, allstar: { game: "shrine", key: pl.key } });
    // Followed from then on, though it was never a sure match.
    expect(plan([picked], rs).writes).toEqual([]);
    const out = plan([picked], rs).rows[0];
    expect(out.state).toBe("filled");
  });

  it("a hand-set status's write keeps the invite; so does the portal's", () => {
    const withStar: CollegeStatusSaved = { allstar: { game: "senior", cycle: 2027, key: "list:x", on: null } };
    const p = prospect("Jalen Buckley", "RB", "Western Michigan", { college_status: withStar });
    expect(clearStatusWrite(p).college_status).toEqual(withStar);
    const portal = planPortal([p], toPortalRows([{ season: 2027, firstName: "Jalen", lastName: "Buckley", position: "RB", origin: "Western Michigan", destination: null, transferDate: "2026-12-08T17:00:00Z", eligibility: "Immediate" }], 2027), CYCLE);
    expect(portal.writes[0].college_status?.allstar).toEqual(withStar.allstar);
  });

  it("a sure transfer replaces a list's Returning; a list's Declared stays", () => {
    const returning = prospect("Fluff Bothwell", "RB", "Mississippi State", { college_status: { status: { status: "returning", cycle: 2027, on: null, by: "list", key: "list:a" } } });
    const declared = prospect("Cam Cook", "RB", "West Virginia", { college_status: { status: { status: "declared", cycle: 2027, on: null, by: "list", key: "list:b" } } });
    const entry = (first: string, last: string, origin: string) => ({ season: 2027, firstName: first, lastName: last, position: "RB", origin, destination: null, transferDate: "2026-12-08T17:00:00Z", eligibility: "Immediate" });
    const out = planPortal([returning, declared], toPortalRows([entry("Fluff", "Bothwell", "Mississippi State"), entry("Cam", "Cook", "West Virginia")], 2027), CYCLE);
    expect(out.writes.map((w) => [w.id, w.college_status?.status?.status])).toEqual([[returning.id, "transferred"]]);
  });
});

// ── Not on his lists ────────────────────────────────────────

describe("planLists: the ones not on his lists", () => {
  it("offers a declared or invited QB / RB / WR / TE nobody answers to; never a Returning, an ATH, a near name or a skipped one", () => {
    const mine = [prospect("AK Dear", "RB", "Ole Miss"), prospect("Rod Robinson", "RB", "UAB")];
    const rs = [
      row("Brand New", "WR", "Iowa"),
      row("Invite Only", "TE", "Memphis", { status: null, allStar: "senior" }),
      row("Back Again", "QB", "UCLA", { status: "returning" }),
      row("Two Way", "ATH", "Texas"),
      row("Akylin Dear", "RB", "Kansas"),        // a near name of his at another school
      row("Roderick Robinson", "RB", "UAB"),     // a candidate of his
      row("Skip Me", "WR", "Oregon"),
    ];
    const out = plan(mine, rs, new Set([skipMarkCycle(CYCLE, listPlayerKey("Skip Me", "Oregon", "WR"))]));
    expect(out.newPlayers.map((p) => p.name)).toEqual(["Brand New", "Invite Only"]);
  });

  it("a new prospect: his position, school, conference, this draft's class; a senior's last year with an invite", () => {
    const [declared, invited] = mergeListRows([row("Brand New", "WR", "LSU"), row("Invite Only", "TE", "Memphis", { status: null, allStar: "senior" })]);
    expect(newProspectFields(declared, CYCLE)).toMatchObject({ name: "Brand New", position: "WR", school: "LSU", draft_class_year: 2027, eligible_thru_year: null });
    expect(newProspectFields(invited, CYCLE).eligible_thru_year).toBe(2027);
    expect(newProspectFields(declared, CYCLE).conference).not.toBe("");
  });

  it("the skip mark fits the Due now marks' 64 characters", () => {
    expect(skipMarkCycle(CYCLE, "list:" + "a".repeat(100)).length).toBe(64);
  });
});

// ── In the draft ────────────────────────────────────────────

describe("in the draft: the Draft column and Chart Next", () => {
  const st = (status: "declared" | "returning" | "transferred"): CollegeStatusSaved => ({ status: { status, cycle: 2027, on: null, by: "user" } });

  it("Declared, an invite, or a senior out of eligibility is in; Returning or Transferred is back, even for a senior", () => {
    expect(inDraftWhy(prospect("a", "WR", "X", { college_status: st("declared") }), CYCLE)).toBe("declared");
    expect(inDraftWhy(prospect("b", "WR", "X", { college_status: { allstar: { game: "shrine", cycle: 2027, key: "k", on: null } } }), CYCLE)).toBe("allstar");
    expect(inDraftWhy(prospect("c", "WR", "X", { eligible_thru_year: 2027 }), CYCLE)).toBe("senior");
    expect(inDraftWhy(prospect("d", "WR", "X", { eligible_thru_year: 2027, college_status: st("returning") }), CYCLE)).toBeNull();
    expect(draftFocus(prospect("d2", "WR", "X", { eligible_thru_year: 2027, college_status: st("returning") }), CYCLE)).toBe("back");
    expect(draftFocus(prospect("e", "WR", "X", { college_status: st("transferred") }), CYCLE)).toBe("back");
    expect(draftFocus(prospect("f", "WR", "X"), CYCLE)).toBeNull();
    expect(draftFocus(prospect("g", "WR", "X", { eligible_thru_year: 2027, draft_round: 3 }), CYCLE)).toBeNull();
  });

  it("the Draft sort: in the draft first, then the rest, and back in college last, each by position rank", () => {
    const v = (focus: "in_draft" | "back" | null, rank: number | null) => draftFocusSortValue({ personal_rank: rank }, focus);
    const order = [v("back", 1), v(null, null), v(null, 9), v(null, 1), v("in_draft", null), v("in_draft", 50), v("in_draft", 3)].sort((a, b) => a - b);
    expect(order).toEqual([v("in_draft", 3), v("in_draft", 50), v("in_draft", null), v(null, 1), v(null, 9), v(null, null), v("back", 1)]);
    // The sheet's Focus Tag no longer moves anyone (taken out 2027-01-01): a stored tag is not read.
    expect(draftFocusSortValue({ personal_rank: 4, focus_tag: "focus_now" } as { personal_rank: number }, null)).toBe(v(null, 4));
  });

  it("the status filter: All-star invite, and No status meaning neither", () => {
    const star = prospect("s", "WR", "X", { college_status: { allstar: { game: "senior", cycle: 2027, key: "k", on: null } } });
    expect(passesStatusFilter(star, "allstar", CYCLE)).toBe(true);
    expect(passesStatusFilter(star, "none", CYCLE)).toBe(false);
  });

  it("an invitee is no undecided underclassman, and one outside the draft's class is moved into it", () => {
    const star = prospect("s", "WR", "X", { draft_class_year: 2028, eligible_thru_year: null, college_status: { allstar: { game: "senior", cycle: 2027, key: "k", on: null } } });
    const c = statusChecks([star], CYCLE);
    expect(c.undecided).toEqual([]);
    expect(c.classMoves).toMatchObject([{ toClass: 2027, status: null, allStar: { game: "senior" } }]);
  });

  it("Chart Next lists the class's in-draft prospects with nothing charted, first, by OVR then PFF grade", () => {
    const p = (id: string, extra: Partial<ProspectWithStats>) =>
      ({ id, name: id, position: "WR", school: "Georgia", conference: null, draft_class_year: 2027, overall_rank: null, personal_rank: null, eligible_thru_year: 2028, total_routes: 0, sae_sample: null, college_status: null, draft_round: null, ...extra }) as unknown as ProspectWithStats;
    const declared: CollegeStatusSaved = { status: { status: "declared", cycle: 2027, on: null, by: "list", key: "k" } };
    const prospects = [
      p("ranked", { overall_rank: 40, college_status: declared }),
      p("senior", { eligible_thru_year: 2027 }),
      p("charted", { overall_rank: 5, college_status: declared }),
      p("undecided", { overall_rank: 1 }),
      p("back", { eligible_thru_year: 2027, college_status: { status: { status: "returning", cycle: 2027, on: null, by: "user" } } }),
    ];
    const g = (id: string, pid: string) => ({ id, prospect_id: pid, season_year: 2026, game_slot: 1, opponent: "O", game_type: "regular", created_at: "2026-11-01T12:00:00Z" }) as ScoutingGame;
    const inputs: ChartNextInputs = {
      prospects, games: [g("g1", "charted"), g("g2", "senior")], snapCounts: [{ game_id: "g1", snaps_charted: 30 }, { game_id: "g2", snaps_charted: 0 }],
      samplePlays: new Map(), pffTotals: new Map(), routeCounts: [], statusCycle: 2027,
    };
    const b = buildChartNext(2027, inputs);
    expect(b.inDraft.map((r) => [r.prospect.id, r.draft?.why, r.target])).toEqual([["ranked", "declared", 155], ["senior", "senior", 78]]);
    expect(b.inDraft[1].unwatched.map((x) => x.id)).toEqual(["g2"]);
    expect(buildChartNext(2028, inputs).inDraft).toEqual([]);
    expect(buildChartNext(2027, { ...inputs, statusCycle: undefined }).inDraft).toEqual([]);
  });
});

describe("Due now", () => {
  it("counts what the lists leave to settle and says what they read", () => {
    const base: StatusDueInputs = { cycle: 2027, toPick: 0, differs: 0, classMoves: 0, schoolMoves: 0, undecided: 3, withStatus: 5, portal: null, missing: false };
    const [item] = collegeStatusItems(new Date(2026, 11, 12), { ...base, lists: { toPick: 1, differs: 0, conflict: 1, notOnLists: 2, filled: 9, listed: 30 } }, () => null);
    expect(item.state).toBe("due");
    expect(item.title).toBe("College status: 2 declared or all-star players not on your lists, 2 declaration-list matches to check");
    expect(item.note).toContain("Declaration lists: 30 QBs / RBs / WRs / TEs on them, 9 matched to yours.");
    const [quiet] = collegeStatusItems(new Date(2026, 11, 12), { ...base, lists: { toPick: 0, differs: 0, conflict: 0, notOnLists: 0, filled: 9, listed: 30 } }, () => null);
    expect(quiet.state).toBe("waiting");
  });
});

// ── Invites the user pasted (2026-12-28) ────────────────────
// The silent risks: an unconfirmed line counted as an invite, a lesser game recorded over the Senior or Shrine
// Bowl, a pasted line adding someone to the lists by itself, and a removed line leaving its invite behind.

describe("pasted all-star invites", () => {
  const PASTE = [
    "Kaleb Webb, WR, Maryland, American Bowl + Hula Bowl",
    "Max Reese, FB, North Texas, American Bowl",
    "Samuel Gbatu Jr., WR, UC Davis, American Bowl",
    "Leon Haughton, Jr., TE, Old Dominion, Hula Bowl",
    "Dominique Henry, WR, Florida Atlantic, Hula Bowl (unconfirmed)",
    "Kyrie Tyson, WR, Lincoln (PA), HBCU Legacy Bowl",
    "Jaylen Jennings, RB, Arkansas-Pine Bluff, HBCU Legacy Bowl",
    "",
    "3. WR Gavin Freeman - Baylor - Senior Bowl",
    "Owen McCown, QB, UTSA",
    "T J Finley, Hula Bowl",
  ].join("\n");

  it("reads a line's name, position, school and games; leaves out the unconfirmed and the other positions", () => {
    const read = parsePastedInvites(PASTE, CYCLE);
    expect(read.invites.map((i) => `${i.name}|${i.position}|${i.school}|${i.game}`)).toEqual([
      "Kaleb Webb|WR|Maryland|american", "Kaleb Webb|WR|Maryland|hula",
      "Samuel Gbatu Jr.|WR|UC Davis|american",
      "Leon Haughton Jr.|TE|Old Dominion|hula",
      "Kyrie Tyson|WR|Lincoln (PA)|hbcu",
      "Jaylen Jennings|RB|Arkansas-Pine Bluff|hbcu",
      "Gavin Freeman|WR|Baylor|senior",
      "T J Finley|ATH|null|hula",
    ]);
    expect(read.players).toBe(7);
    expect(read.invites.every((i) => i.cycle === CYCLE)).toBe(true);
    expect(read.left).toEqual([
      { line: "Max Reese, FB, North Texas, American Bowl", why: "FB isn't QB / RB / WR / TE" },
      { line: "Dominique Henry, WR, Florida Atlantic, Hula Bowl (unconfirmed)", why: "marked unconfirmed" },
      { line: "Owen McCown, QB, UTSA", why: "no game on the line" },
    ]);
    // A line with no game takes the one picked for the paste.
    expect(parsePastedInvites("Owen McCown, QB, UTSA", CYCLE, "hula").invites).toEqual([{ cycle: CYCLE, name: "Owen McCown", position: "QB", school: "UTSA", game: "hula" }]);
  });

  it("names the games in a piece of text, the most important first; the high-school All-American Bowl is none of them", () => {
    expect(allStarGamesIn("Hula Bowl + Shrine Bowl")).toEqual(["shrine", "hula"]);
    expect(allStarGamesIn("East-West Shrine / Senior Bowl")).toEqual(["senior", "shrine"]);
    expect(allStarGamesIn("All-American Bowl")).toEqual(["other"]);
    expect(allStarGamesIn("Bowling Green")).toEqual([]);
    expect(allStarGamesIn("Maryland")).toEqual([]);
  });

  it("a player in two games is recorded with the Senior Bowl first, then the Shrine Bowl, whichever list is read first", () => {
    const pasted = pastedRows(parsePastedInvites("Kaleb Webb, WR, Maryland, American Bowl + Hula Bowl\nGavin Freeman, WR, Baylor, American Bowl\nAlex Honig, TE, Northwestern, Hula Bowl", CYCLE).invites, CYCLE);
    const players = mergeListRows([
      ...pasted,
      row("GAVIN FREEMAN", "WR", "Baylor", { source: "seniorbowl", status: null, allStar: "senior", on: null }),
      row("Alex Honig", "TE", "Northwestern", { source: "shrine", status: null, allStar: "shrine", on: "2026-12-02" }),
    ]);
    expect(players.map((pl) => [pl.name, pl.allStar, pl.allStarSrc, pl.allStarOn])).toEqual([
      ["Alex Honig", "shrine", ["shrine"], "2026-12-02"],
      ["GAVIN FREEMAN", "senior", ["seniorbowl"], null],
      ["Kaleb Webb", "american", ["pasted"], null],
    ]);
    expect(pastedRows([{ cycle: 2026, name: "Old One", position: "WR", school: "Iowa", game: "hula" }], CYCLE)).toEqual([]);
  });

  it("a pasted line never replaces a more important game already saved, but a site's list still corrects one", () => {
    const senior = { game: "senior" as const, cycle: CYCLE, key: "k", on: null, src: ["seniorbowl" as const] };
    const pastedHula = { game: "hula" as const, cycle: CYCLE, key: "k", on: null, src: ["pasted" as const] };
    expect(invitePick(senior, pastedHula, CYCLE)).toBe(senior);
    expect(invitePick(pastedHula, senior, CYCLE)).toBe(senior);
    expect(invitePick({ ...senior, cycle: 2026 }, pastedHula, CYCLE)).toBe(pastedHula);
    const siteShrine = { game: "shrine" as const, cycle: CYCLE, key: "k", on: null, src: ["pfn" as const] };
    expect(invitePick(senior, siteShrine, CYCLE)).toBe(siteShrine);
    expect(invitePick(senior, null, CYCLE)).toBe(senior);

    // The Senior Bowl's page didn't read this time and only the pasted line names him: his Senior Bowl invite stays.
    const p = prospect("Gavin Freeman", "WR", "Baylor", { college_status: { allstar: { game: "senior", cycle: CYCLE, key: listPlayerKey("Gavin Freeman", "Baylor", "WR"), on: null, src: ["seniorbowl"] } } });
    const out = plan([p], pastedRows(parsePastedInvites("Gavin Freeman, WR, Baylor, American Bowl", CYCLE).invites, CYCLE));
    expect(out.writes).toEqual([]);
    expect(out.counts.filled).toBe(1);
  });

  it("fills his own prospect, asks about a line with no position, and only offers the ones not on his lists", () => {
    const mine = prospect("Jaylen Jennings", "RB", "Arkansas-Pine Bluff", { college_status: { status: { status: "declared", cycle: CYCLE, on: "2026-12-18", by: "list", key: listPlayerKey("Jaylen Jennings", "Arkansas-Pine Bluff", "RB"), src: ["pfn"] } } });
    const finley = prospect("T.J. Finley", "QB", "Tulane");
    const rows = [
      row("Jaylen Jennings", "RB", "Arkansas-Pine Bluff", { on: "2026-12-18", link: null }),
      ...pastedRows(parsePastedInvites(PASTE, CYCLE).invites, CYCLE),
    ];
    const out = plan([mine, finley], rows);
    // His Declared stays, the invite sits beside it.
    expect(out.writes).toEqual([{ id: mine.id, college_status: {
      status: { status: "declared", cycle: CYCLE, on: "2026-12-18", by: "list", key: listPlayerKey("Jaylen Jennings", "Arkansas-Pine Bluff", "RB"), src: ["pfn"] },
      allstar: { game: "hbcu", cycle: CYCLE, key: listPlayerKey("Jaylen Jennings", "Arkansas-Pine Bluff", "RB"), on: null, src: ["pasted"] },
    } }]);
    expect(out.rows.find((r) => r.prospect.id === finley.id)).toMatchObject({ state: "pick" });
    expect(out.newPlayers.map((pl) => pl.name)).toEqual(["Gavin Freeman", "Kaleb Webb", "Kyrie Tyson", "Leon Haughton Jr.", "Samuel Gbatu Jr."]);
    // Added in his position, this draft's class, a senior's last year.
    expect(newProspectFields(out.newPlayers[1], CYCLE)).toMatchObject({ name: "Kaleb Webb", position: "WR", school: "Maryland", draft_class_year: CYCLE, eligible_thru_year: CYCLE });
  });

  it("taking a pasted player off drops his lines and the invite they gave, and nobody else's", () => {
    const invites = parsePastedInvites(PASTE, CYCLE).invites;
    const players = mergeListRows(pastedRows(invites, CYCLE));
    const webb = players.find((pl) => pl.name === "Kaleb Webb")!;
    const left = withoutPastedPlayer(invites, webb, CYCLE);
    expect(left).toHaveLength(invites.length - 2);
    expect(left.some((i) => i.name === "Kaleb Webb")).toBe(false);

    const his = prospect("Kaleb Webb", "WR", "Maryland", { college_status: { allstar: { game: "american", cycle: CYCLE, key: webb.key, on: null, src: ["pasted"] }, not: ["x"] } });
    const fromSite = prospect("Kaleb Webb", "WR", "Maryland", { college_status: { allstar: { game: "american", cycle: CYCLE, key: webb.key, on: null, src: ["american"] } } });
    const other = prospect("Gavin Freeman", "WR", "Baylor", { college_status: { allstar: { game: "senior", cycle: CYCLE, key: "list:gavinfreeman|baylor|wr", on: null, src: ["pasted"] } } });
    expect(pastedRemovalWrites([his, fromSite, other], webb)).toEqual([{ id: his.id, college_status: { not: ["x"] } }]);
  });

  it("keeps a pasted invite once, and drops a stored one that isn't one", () => {
    const a: PastedInvite = { cycle: CYCLE, name: "Kaleb Webb", position: "WR", school: "Maryland", game: "hula" };
    const first = addPastedInvites([], [a, { ...a, name: "KALEB WEBB" }, { ...a, game: "american" }]);
    expect(first).toMatchObject({ added: 2 });
    expect(addPastedInvites(first.invites, [a])).toEqual({ invites: first.invites, added: 0 });
    expect(normalizePastedInvites([a, { ...a, position: "FB" }, { ...a, game: "rose" }, { ...a, cycle: "2027" }, { ...a, name: "" }, null, "x"])).toEqual([a]);
    expect(normalizePastedInvites("nope")).toEqual([]);
  });

  it("an invite from the pasted list reads as such", () => {
    expect(allStarLine({ game: "american", cycle: 2027, key: "k", on: null, src: ["pasted"] })).toBe("Accepted an American Bowl invite (2027 draft) · from your pasted list");
    expect(readCollegeStatus({ allstar: { game: "hula", cycle: 2027, key: "k", on: null, src: ["pasted", "nope"] } }).allstar).toMatchObject({ src: ["pasted"] });
  });
});
