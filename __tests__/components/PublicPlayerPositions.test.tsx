// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import PublicPlayerView from "@/components/PublicPlayerView";
import { parseSharedPlayerReport, type SharedPlayerReport, type SharedPlayerView } from "@/lib/scouting/sharedPlayer";

// The public player page of a QB, an RB and a TE (/player/{token}): the WR page's two-page layout, each position
// with its own charts and numbers (the user's approved mock-ups, 2026-12-07), every rate with its count.

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const TOKEN = "0123456789abcdef0123456789abcdef";
const box = (n: number, open: number, tier = "none") => ({ n, open, tier });
const BIO = { school: "Texas", classYear: 2027, jersey: "16", ht: "6'4\"", wt: 219, games: 5 };

function renderPage(report: SharedPlayerReport, initialView?: SharedPlayerView) {
  return render(<PublicPlayerView token={TOKEN} initialView={initialView}
    result={{ status: "ready", player: { report, updatedAt: "2026-12-07T18:00:00Z" } }} />);
}
const card = (name: string) => screen.getByRole("region", { name });
const rowOf = (within_: HTMLElement, name: RegExp) => within(within_).getByRole("rowheader", { name }).closest("tr")!;

// ── QB ───────────────────────────────────────────────────────

const QB = parseSharedPlayerReport({
  name: "Arch Manning", pos: "QB", ...BIO, throws: 178, onTarget: 133, pctile: 72, noDepth: 2,
  routeRows: [
    { route: "curl", n: 40, open: 34, tier: "top", cov: { man: box(12, 9, "mid"), zone: box(26, 24, "top"), clean: box(30, 27, "top"), pressured: box(10, 7, "bot") } },
    { route: "nine", n: 18, open: 7, tier: "bot", cov: { man: box(11, 4, "bot"), zone: box(6, 3), clean: box(12, 6, "mid"), pressured: box(4, 1) } },
  ],
  depthRows: [
    { depth: "short", n: 100, open: 84, tier: "top", cov: { man: box(30, 25, "top"), zone: box(60, 52, "top"), clean: box(80, 70, "top"), pressured: box(20, 14, "mid") } },
    { depth: "mid", n: 50, open: 36, tier: "mid", cov: { man: box(20, 13), zone: box(28, 22), clean: box(40, 30), pressured: box(10, 6) } },
    { depth: "deep", n: 26, open: 12, tier: "bot", cov: { man: box(14, 6), zone: box(10, 5), clean: box(18, 9), pressured: box(8, 3) } },
  ],
  field: [{ zone: "short_left", n: 30, open: 26, tier: "top" }, { zone: "deep_right", n: 9, open: 3, tier: "bot" }],
  situations: [
    { key: "man", n: 64, open: 44, pctile: 55 }, { key: "zone", n: 98, open: 79, pctile: 81 },
    { key: "clean", n: 138, open: 109, pctile: 77 }, { key: "pressured", n: 38, open: 23, pctile: 30 },
    { key: "on", n: 150, open: 118, pctile: 68 }, { key: "off", n: 20, open: 11, pctile: null }, { key: "run", n: 8, open: 4, pctile: null },
  ],
})!;

describe("PublicPlayerView: a QB", () => {
  it("opens on his throws, not routes", () => {
    renderPage(QB);
    expect(screen.getByText("QB · Texas · #16 · 6'4\" · 219 lb")).toBeTruthy();
    expect(screen.getByText("throws graded").previousElementSibling?.textContent).toBe("178");
    expect(screen.getByText("on target · 72nd percentile").previousElementSibling?.textContent).toBe("74.7%");
    expect(screen.queryByText("routes charted")).toBeNull();
    expect(screen.getByRole("tab", { name: /Throw charts/ }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector("footer")?.textContent).toContain("On target = the throw wasn't high, low, in front or behind, charted throw by throw from 5 games. Updated Dec 7, 2026.");
  });

  it("draws the route tree and the field with the count under every rate", () => {
    renderPage(QB);
    const tree = screen.getByRole("img", { name: "Route tree: on-target rate by the route thrown to" });
    expect(tree.textContent).toContain("curl85.0%34 of 40");
    expect(tree.textContent).toContain("nine38.9%7 of 18");
    // A route he never threw to still has its label.
    expect(tree.textContent).toContain("slant—0 throws");
    const field = screen.getByRole("img", { name: "The field: on-target rate by depth and side" });
    expect(field.textContent).toContain("Deep · 20+ yards46.2% · 12 of 26");
    expect(field.textContent).toContain("86.7%26 of 30");
    expect(field.textContent).toContain("33.3%3 of 9");
    expect(field.textContent).toContain("—0 throws");
    expect(field.textContent).toContain("Line of scrimmage");
  });

  it("lists every situation with its count, share, rate and percentile", () => {
    renderPage(QB);
    const table = card("On-target rate by situation");
    expect(table.textContent).toContain("The same 178 throws, split by the coverage, the pocket and his platform.");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Situation", "throws", "% of throws", "On target", "On target rate", "Percentile"]);
    const cells = (name: RegExp) => within(rowOf(table, name)).getAllByRole("cell").map((c) => c.textContent);
    expect(cells(/^All throws/)).toEqual(["178", "100%", "133 of 178", "74.7%133 of 178", "72nd"]);
    expect(cells(/^vs Zone/)).toEqual(["98", "55.1%", "79 of 98", "80.6%79 of 98", "81st"]);
    expect(cells(/^Pressured/)).toEqual(["38", "21.3%", "23 of 38", "60.5%23 of 38", "30th"]);
    expect(cells(/^On the run/)).toEqual(["8", "4.5%", "4 of 8", "50.0%4 of 8", "—"]);
    for (const group of ["Coverage", "Pocket", "Platform"]) expect(within(table).getByText(group)).toBeTruthy();
    expect(table.textContent).toContain("2 of the 178 throws have no depth marked.");
  });

  it("page 2 is every route, and every depth, against coverage and pocket", () => {
    renderPage(QB);
    fireEvent.click(screen.getByRole("tab", { name: /Every route by situation/ }));
    expect(window.location.search).toBe("?view=tree");
    const routes = card("Every route by situation");
    expect(within(routes).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Routethrows · share", "Overall178 throws", "vs Man64 throws", "vs Zone98 throws", "Clean pocket138 throws", "Pressured38 throws",
    ]);
    // Most thrown first; a route he never threw to last, with a dash in every box.
    const heads = within(routes).getAllByRole("rowheader").map((h) => h.textContent);
    expect(heads[0]).toBe("curl40 throws · 22.5%");
    expect(heads[1]).toBe("nine18 throws · 10.1%");
    expect(heads.at(-1)).toBe("All throws178 throws");
    const curl = within(rowOf(routes, /^curl/)).getAllByRole("cell");
    expect(curl.map((c) => c.textContent)).toEqual(["85.0%34 of 40", "75.0%9 of 12", "92.3%24 of 26", "90.0%27 of 30", "70.0%7 of 10"]);
    expect(curl[0].className).toContain("bg-good/20");
    expect(curl[1].className).toContain("bg-gold/20");
    expect(curl[4].className).toContain("bg-bad/20");
    expect(within(rowOf(routes, /^slant/)).getAllByRole("cell").map((c) => c.textContent)).toEqual(["—", "—", "—", "—", "—"]);
    // The totals row is coloured by his percentile.
    const all = within(rowOf(routes, /^All throws/)).getAllByRole("cell");
    expect(all.map((c) => c.textContent)).toEqual(["74.7%133 of 178", "68.8%44 of 64", "80.6%79 of 98", "79.0%109 of 138", "60.5%23 of 38"]);
    expect(all[0].className).toContain("bg-good/20");
    expect(all[4].className).toContain("bg-bad/20");
    const depths = card("Every depth by situation");
    expect(within(depths).getAllByRole("rowheader").map((h) => h.textContent)).toEqual([
      "Shortunder 10 yards · 100 throws", "Intermediate10–20 yards · 50 throws", "Deep20+ yards · 26 throws",
    ]);
    expect(within(rowOf(depths, /^Deep/)).getAllByRole("cell")[0].textContent).toBe("46.2%12 of 26");
  });
});

// ── RB ───────────────────────────────────────────────────────

const RB = parseSharedPlayerReport({
  name: "Jadan Baugh", pos: "RB", ...BIO, school: "Florida", snaps: 393, carries: 202, success: 128, pctile: 91, tagged: 99,
  conceptRows: [
    { concept: "inside_zone", n: 74, open: 47, tier: "top", shareTier: "mid", cov: { gun: box(60, 40, "top"), pistol: box(4, 2), uc: box(10, 5, "mid"), loaded: box(20, 11, "mid"), light: box(54, 36, "top") } },
    { concept: "outside_zone", n: 61, open: 40, tier: "top", shareTier: "top", cov: { gun: box(50, 34, "top"), pistol: box(0, 0), uc: box(11, 6, "mid"), loaded: box(15, 9, "mid"), light: box(46, 31, "top") } },
    { concept: "inside_man_gap", n: 44, open: 28, tier: "mid", shareTier: "mid", cov: { gun: box(30, 20), pistol: box(2, 1), uc: box(12, 7), loaded: box(18, 10), light: box(26, 18) } },
    { concept: "outside_man_gap", n: 23, open: 13, tier: "bot", shareTier: "bot", cov: { gun: box(20, 12), pistol: box(0, 0), uc: box(3, 1), loaded: box(8, 3), light: box(15, 10) } },
  ],
  situations: [
    { key: "gun", n: 160, open: 106, pctile: 90 }, { key: "pistol", n: 6, open: 3, pctile: null }, { key: "uc", n: 36, open: 19, pctile: 60 },
    { key: "loaded", n: 61, open: 33, pctile: 70 }, { key: "light", n: 141, open: 95, pctile: 92 },
    { key: "rz", n: 18, open: 11, pctile: 64 }, { key: "third", n: 12, open: 8, pctile: 71 }, { key: "short", n: 9, open: 7, pctile: null },
  ],
  extras: [
    { key: "stuffed", n: 202, open: 21, pctile: 84 }, { key: "open", n: 96, open: 61, pctile: 58 },
    { key: "targeted", n: 96, open: 22, pctile: 40 }, { key: "passBlock", n: 31, open: 25, pctile: null },
  ],
  splits: [
    { key: "zone", n: 135, open: 87, pctile: 89, yardCarries: 120, yards: 672, ypcPctile: 50 },
    { key: "gap", n: 67, open: 41, pctile: 32, yardCarries: 60, yards: 498, ypcPctile: 88 },
    { key: "in", n: 118, open: 75, pctile: 71, yardCarries: 104, yards: 541, ypcPctile: 44 },
    { key: "out", n: 84, open: 53, pctile: null, yardCarries: 12, yards: -6, ypcPctile: null },
  ],
  routeKinds: [{ kind: "flats", n: 52, open: 37, targeted: 14 }, { kind: "mid_curl", n: 30, open: 18, targeted: 6 }, { kind: "big_boy_route", n: 14, open: 6, targeted: 2 }],
})!;

describe("PublicPlayerView: an RB", () => {
  it("opens on his carries", () => {
    renderPage(RB);
    expect(screen.getByText("carries charted").previousElementSibling?.textContent).toBe("202");
    expect(screen.getByText("success rate · 91st percentile").previousElementSibling?.textContent).toBe("63.4%");
    expect(document.querySelector("footer")?.textContent).toContain("Success = the carry was marked a success when it was charted, play by play from 5 games.");
  });

  it("draws the four run concepts twice: success rate, then the run mix", () => {
    renderPage(RB);
    const success = screen.getByRole("img", { name: "Run concepts: success rate on each" });
    expect(success.textContent).toContain("Inside zone63.5%47 of 74");
    expect(success.textContent).toContain("Outside gap56.5%13 of 23");
    const mix = screen.getByRole("img", { name: "Run concepts: each one's share of his carries" });
    expect(mix.textContent).toContain("Inside zone36.6%74 carries");
    expect(mix.textContent).toContain("Outside zone30.2%61 carries");
    // A bigger share is a thicker arrow.
    const widths = [...mix.querySelectorAll("path, line[stroke-width]")].map((el) => Number(el.getAttribute("stroke-width"))).filter((w) => w > 2);
    expect(Math.max(...widths)).toBeGreaterThan(Math.min(...widths));
  });

  it("lists every situation, the down and distance rows as a share of the tagged carries", () => {
    renderPage(RB);
    const table = card("Success rate by situation");
    const cells = (name: RegExp) => within(rowOf(table, name)).getAllByRole("cell").map((c) => c.textContent);
    expect(cells(/^All carries/)).toEqual(["202", "100%", "128 of 202", "63.4%128 of 202", "91st"]);
    expect(cells(/^Shotgun/)).toEqual(["160", "79.2%", "106 of 160", "66.3%106 of 160", "90th"]);
    expect(within(table).getByText("Down and distance · tagged on 99 of his 202 carries")).toBeTruthy();
    // Red zone isn't charted for RBs since 2026-12-16: no row.
    expect(within(table).queryByText(/^Red zone/)).toBeNull();
    expect(cells(/^Short yardage/)).toEqual(["9", "9.1%", "7 of 9", "77.8%7 of 9", "—"]);
  });

  it("sets each run split's success rate beside its yards per carry, each with its own percentile", () => {
    renderPage(RB);
    const table = card("Run splits");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Runs", "Carries", "Success rate", "Percentile", "Yards / carry", "Percentile"]);
    const cells = (name: RegExp) => within(rowOf(table, name)).getAllByRole("cell").map((c) => c.textContent);
    // His example: 89th in success on zone and 50th in yards is "just clearing the bar"; 32nd and 88th "takes them to the house".
    expect(cells(/^Zone/)).toEqual(["135", "64.4%87 of 135 · 89th", "89th", "5.6672 yds / 120 · 50th", "50th"]);
    expect(cells(/^Man \/ gap/)).toEqual(["67", "61.2%41 of 67 · 32nd", "32nd", "8.3498 yds / 60 · 88th", "88th"]);
    // Not ranked: a dash, and a loss reads as one.
    expect(cells(/^Outside/)).toEqual(["84", "63.1%53 of 84", "—", "-0.5-6 yds / 12", "—"]);
    expect(within(table).getByText("Blocking scheme")).toBeTruthy();
    expect(within(table).getByText("Direction")).toBeTruthy();
    expect(table.textContent).toContain("at least 15 carries in the row");
    expect(table.textContent).toContain("a carry with no line there is left out of yards per carry");
  });

  it("leaves the yards columns off before any carry has its yards, and the card off a page saved before the splits", () => {
    const noYards = { ...RB, splits: (RB.pos === "RB" ? RB.splits : []).map((x) => ({ ...x, yardCarries: 0, yards: 0, ypcPctile: null })) } as SharedPlayerReport;
    renderPage(noYards);
    expect(within(card("Run splits")).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Runs", "Carries", "Success rate", "Percentile"]);
    expect(card("Run splits").textContent).not.toContain("play-by-play");
    cleanup();
    const old = { ...RB, splits: (RB.pos === "RB" ? RB.splits : []).map((x) => ({ ...x, n: 0, open: 0 })) } as SharedPlayerReport;
    renderPage(old);
    expect(screen.queryByRole("region", { name: "Run splits" })).toBeNull();
    expect(card("Beyond the carry")).toBeTruthy();
  });

  it("shows what he did beyond the carry", () => {
    renderPage(RB);
    const beyond = card("Beyond the carry");
    expect(beyond.textContent).toContain("the 191 snaps he didn't carry it: 96 routes and 31 pass blocks among them");
    const tiles = within(beyond).getAllByRole("listitem").map((li) => li.textContent);
    expect(tiles).toEqual([
      "Stuffed10.4%21 of 202 carries84th percentile · fewer is better",
      "Got open63.5%61 of 96 routes58th percentile",
      "Targeted22.9%22 of 96 routes40th percentile",
      "Pass blocks won80.6%25 of 31 pass blocksNot enough to rank",
    ]);
  });

  it("page 2 is every concept against formation and box, and his routes by kind", () => {
    renderPage(RB, "tree");
    expect(screen.getByRole("tab", { name: /Every run concept by situation/ }).getAttribute("aria-selected")).toBe("true");
    const grid = card("Every run concept by situation");
    expect(within(grid).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Conceptcarries · share", "Overall202 carries", "Shotgun160 carries", "Pistol6 carries", "Under center36 carries", "Loaded box61 carries", "Light box141 carries",
    ]);
    expect(within(grid).getAllByRole("rowheader").map((h) => h.textContent)).toEqual([
      "Inside zone74 carries · 36.6%", "Outside zone61 carries · 30.2%", "Inside gap44 carries · 21.8%", "Outside gap23 carries · 11.4%", "All carries202 carries",
    ]);
    const oz = within(rowOf(grid, /^Outside zone/)).getAllByRole("cell");
    expect(oz.map((c) => c.textContent)).toEqual(["65.6%40 of 61", "68.0%34 of 50", "—", "54.5%6 of 11", "60.0%9 of 15", "67.4%31 of 46"]);
    const routes = card("Routes out of the backfield");
    expect(routes.textContent).toContain("His 96 routes, by the kind of route.");
    expect(within(rowOf(routes, /^Flat \/ option/)).getAllByRole("cell").map((c) => c.textContent)).toEqual(["52", "54.2%", "14 of 52", "37 of 52", "71.2%37 of 52"]);
  });
});

// ── TE ───────────────────────────────────────────────────────

const TE = parseSharedPlayerReport({
  name: "Trey'Dez Green", pos: "TE", ...BIO, school: "LSU", routes: 140, open: 98, pctile: null, unmarked: 0, snaps: 261, blocksTagged: 40,
  routeRows: [
    { route: "curl", n: 30, open: 24, tier: "top", shareTier: "mid", cov: { man: box(12, 9, "top"), zone: box(18, 15, "mid"), press: box(3, 2), double: box(1, 0) } },
    { route: "flat", n: 22, open: 18, tier: "mid", shareTier: "top", cov: { man: box(8, 6, "mid"), zone: box(14, 12, "mid"), press: box(0, 0), double: box(0, 0) } },
  ],
  coverage: [{ key: "man", n: 58, open: 38, pctile: 60 }, { key: "zone", n: 80, open: 59, pctile: 75 }, { key: "press", n: 9, open: 5, pctile: null }, { key: "double", n: 4, open: 1, pctile: null }],
  blocks: [
    { key: "all", n: 110, open: 86, pctile: 66 }, { key: "run", n: 92, open: 73, pctile: 70 }, { key: "pass", n: 18, open: 13, pctile: 45 },
    { key: "inline", n: 80, open: 60, pctile: 52 }, { key: "move", n: 30, open: 26, pctile: 88 },
    { key: "dl", n: 14, open: 9, pctile: null }, { key: "lb", n: 18, open: 15, pctile: 80 }, { key: "db", n: 8, open: 7, pctile: null },
  ],
  spots: [
    { spot: "inline", n: 150, routes: box(60, 40, "mid"), run: box(70, 55, "top"), pass: box(14, 10, "mid") },
    { spot: "slot", n: 70, routes: box(55, 41, "top"), run: box(12, 9, "mid"), pass: box(2, 1) },
    { spot: "wide", n: 30, routes: box(25, 17, "mid"), run: box(4, 3), pass: box(0, 0) },
    { spot: "wing", n: 11, routes: box(0, 0), run: box(6, 6, "top"), pass: box(2, 2) },
  ],
})!;

describe("PublicPlayerView: a TE", () => {
  it("opens on his routes and his blocks", () => {
    renderPage(TE);
    expect(screen.getByText("routes charted").previousElementSibling?.textContent).toBe("140");
    expect(screen.getByText("blocks charted").previousElementSibling?.textContent).toBe("110");
    // Fewer than 10 TEs have 50 routes: no percentile to show.
    expect(screen.getByText("route success").previousElementSibling?.textContent).toBe("70.0%");
    expect(document.querySelector("footer")?.textContent).toContain("a block is won or lost as it was charted. Play by play from 5 games.");
  });

  it("page 1 is the WR page's trees and coverage, then his block win rate", () => {
    renderPage(TE);
    expect(screen.getByRole("img", { name: "Route tree: success rate on each route" }).textContent).toContain("curl80.0%24 of 30");
    expect(screen.getByRole("img", { name: "Route tree: each route's share of his routes" }).textContent).toContain("flat15.7%22 routes");
    expect(card("Success by route").textContent).toContain("Top third of charted TEs");
    expect(within(rowOf(card("Success rate vs coverage"), /^Zone/)).getAllByRole("cell").map((c) => c.textContent)).toEqual(["80", "57.1%", "59 of 80", "73.8%59 of 80", "75th"]);
    const blocks = card("Block win rate");
    expect(within(blocks).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Block", "blocks", "% of blocks", "Won", "Win rate", "Percentile"]);
    const cells = (name: RegExp) => within(rowOf(blocks, name)).getAllByRole("cell").map((c) => c.textContent);
    expect(cells(/^All blocks/)).toEqual(["110", "100%", "86 of 110", "78.2%86 of 110", "66th"]);
    expect(cells(/^Movement/)).toEqual(["30", "27.3%", "26 of 30", "86.7%26 of 30", "88th"]);
    // Who he blocked is a share of the blocks tagged with it.
    expect(within(blocks).getByText("Who he blocked · tagged on 40 of his 110 blocks")).toBeTruthy();
    expect(cells(/^Linebacker/)).toEqual(["18", "45.0%", "15 of 18", "83.3%15 of 18", "80th"]);
  });

  it("page 2 adds where he lined up", () => {
    renderPage(TE, "tree");
    expect(card("Full route tree by coverage").textContent).toContain("Top third of charted TEs in that box");
    const spots = card("By where he lined up");
    expect(within(spots).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Lined upsnaps · share", "Routes140 routes · open", "Run blocks92 blocks · won", "Pass blocks18 blocks · won",
    ]);
    expect(within(spots).getAllByRole("rowheader").map((h) => h.textContent)).toEqual([
      "Inline150 snaps · 57.5%", "Slot70 snaps · 26.8%", "Wide30 snaps · 11.5%", "Wing / backfield11 snaps · 4.2%", "All snaps261 snaps",
    ]);
    expect(within(rowOf(spots, /^Slot/)).getAllByRole("cell").map((c) => c.textContent)).toEqual(["74.5%41 of 55", "75.0%9 of 12", "50.0%1 of 2"]);
    expect(within(rowOf(spots, /^All snaps/)).getAllByRole("cell").map((c) => c.textContent)).toEqual(["70.0%98 of 140", "79.3%73 of 92", "72.2%13 of 18"]);
  });

  it("leaves the block table off for a TE with no block charted", () => {
    renderPage({ ...TE, blocks: TE.pos === "TE" ? TE.blocks.map((b) => ({ ...b, n: 0, open: 0, pctile: null })) : [] } as SharedPlayerReport);
    expect(screen.queryByRole("region", { name: "Block win rate" })).toBeNull();
    expect(screen.getByText("blocks charted").previousElementSibling?.textContent).toBe("0");
  });
});

describe("PublicPlayerView: what no position's page holds", () => {
  it("has no notes, grades, scores or ids", () => {
    for (const r of [QB, RB, TE]) {
      for (const view of ["charts", "tree"] as const) {
        const { container } = renderPage(r, view);
        expect(container.textContent).not.toMatch(/AE Score|Dynasty\+|Dynasty score|\bgrades?\b|\bnotes?\b|prospect_id|user_id/i);
        cleanup();
      }
    }
  });
});
