import { describe, it, expect } from "vitest";
import {
  allStarGameOf, draftFocus, inDraftWhy, jsonObjectsAt, keepMineListWrite, listPlayerKey, mergeListRows, newProspectFields, nextPayload,
  parseDraftanomics, parsePfn, parseSeniorBowl, pickListWrite, planLists, skipMarkCycle, takeListWrite, titleCaseName,
  type ListRow,
} from "../../../lib/scouting/declarationLists";
import {
  clearStatusWrite, collegeStatusItems, passesStatusFilter, planPortal, readCollegeStatus, statusChecks, statusLine, toPortalRows,
  type CollegeStatusSaved, type StatusDueInputs, type StatusProspect,
} from "../../../lib/scouting/collegeStatus";
import { draftFocusSortValue } from "../../../lib/scouting/focusTag";
import { buildChartNext, type ChartNextInputs } from "../../../lib/scouting/chartNext";
import type { ProspectWithStats, ScoutingGame } from "../../../lib/types";

// The 2026-12-12 follow-up to W2: Declared / Returning and senior all-star invites from the public trackers, the
// players not on the user's lists, and "in the draft" leading the Focus sort and Chart Next. The silent risks: a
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
    expect(allStarGameOf("Hula Bowl")).toBe("other");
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

describe("in the draft: the Focus column and Chart Next", () => {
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

  it("the Focus sort: in the draft first, then the tags as before, untagged, and back in college last", () => {
    const v = (focus: "in_draft" | "back" | null, tag: string | null, rank: number | null) => draftFocusSortValue({ focus_tag: tag, personal_rank: rank }, focus);
    const order = [v("back", "focus_now", 1), v(null, null, 1), v(null, "monitor", 1), v(null, "focus_now", 9), v("in_draft", "low_priority", 50), v("in_draft", null, 3)].sort((a, b) => a - b);
    expect(order).toEqual([v("in_draft", null, 3), v("in_draft", "low_priority", 50), v(null, "focus_now", 9), v(null, "monitor", 1), v(null, null, 1), v("back", "focus_now", 1)]);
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
    expect(b.inDraft.map((r) => [r.prospect.id, r.draft?.why, r.target])).toEqual([["ranked", "declared", 160], ["senior", "senior", 80]]);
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
