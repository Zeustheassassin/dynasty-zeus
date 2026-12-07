// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import PublicPlayerView from "@/components/PublicPlayerView";
import { countFontSize } from "@/components/scouting/shared/RouteTreeChart";
import { parseSharedPlayerReport, type SharedPlayerReport, type SharedPlayerView, type SharedWRReport } from "@/lib/scouting/sharedPlayer";

// The public, read-only player page (/player/{token}): page 1 the two route trees and success rate vs coverage,
// page 2 every route against every coverage, each rate with its count (the user's approved mock-up, 2026-12-07).

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const TOKEN = "0123456789abcdef0123456789abcdef";

const box = (n: number, open: number, tier = "none") => ({ n, open, tier });

// Jeremiah Smith's page as charted on 2026-12-07, three of his routes.
const REPORT = parseSharedPlayerReport({
  name: "Jeremiah Smith", pos: "WR", school: "Ohio State", classYear: 2027, jersey: "4", ht: "6'4\"", wt: 222,
  games: 7, routes: 208, open: 155, pctile: 88, unmarked: 2,
  routeRows: [
    { route: "curl", n: 52, open: 42, tier: "mid", shareTier: "mid", cov: { man: box(20, 16, "top"), zone: box(31, 26, "mid"), press: box(8, 7, "top"), double: box(3, 1) } },
    { route: "nine", n: 46, open: 24, tier: "top", shareTier: "mid", cov: { man: box(31, 18, "top"), zone: box(14, 6, "mid"), press: box(18, 10, "mid"), double: box(2, 1) } },
    { route: "comeback", n: 1, open: 0, tier: "none", shareTier: "none", cov: { man: box(0, 0), zone: box(1, 0), press: box(0, 0), double: box(0, 0) } },
  ],
  coverage: [
    { key: "man", n: 95, open: 69, pctile: 88 },
    { key: "zone", n: 109, open: 85, pctile: 82 },
    { key: "press", n: 44, open: 31, pctile: 88 },
    { key: "double", n: 14, open: 6, pctile: null },
  ],
}) as SharedWRReport;

function renderPage(report: SharedPlayerReport = REPORT, initialView?: SharedPlayerView) {
  return render(<PublicPlayerView token={TOKEN} initialView={initialView}
    result={{ status: "ready", player: { report, updatedAt: "2026-12-07T18:00:00Z" } }} />);
}

describe("PublicPlayerView", () => {
  it("opens on who he is and how much was charted", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Jeremiah Smith" })).toBeTruthy();
    expect(screen.getByText("Scouting report · 2027 draft class")).toBeTruthy();
    expect(screen.getByText("WR · Ohio State · #4 · 6'4\" · 222 lb")).toBeTruthy();
    expect(screen.getByText("routes charted").previousElementSibling?.textContent).toBe("208");
    expect(screen.getByText("games").previousElementSibling?.textContent).toBe("7");
    expect(screen.getByText("success rate · 88th percentile").previousElementSibling?.textContent).toBe("74.5%");
    expect(document.querySelector("footer")?.textContent).toContain("charted play by play from 7 games. Updated Dec 7, 2026.");
  });

  it("draws both route trees with the count under every rate", () => {
    renderPage();
    const success = screen.getByRole("img", { name: "Route tree: success rate on each route" });
    expect(success.textContent).toContain("curl80.8%42 of 52");
    expect(success.textContent).toContain("nine52.2%24 of 46");
    expect(success.textContent).toContain("comeback0%0 of 1");
    // A route he never ran still has its label.
    expect(success.textContent).toContain("post—0 routes");
    const share = screen.getByRole("img", { name: "Route tree: each route's share of his routes" });
    expect(share.textContent).toContain("curl25.0%52 routes");
    expect(share.textContent).toContain("comeback0.5%1 route");
    // An arrow for each route he ran with a direction: curl, nine, comeback.
    expect(success.querySelectorAll("polygon")).toHaveLength(3);
    expect(share.querySelectorAll("polygon")).toHaveLength(3);
  });

  it("shrinks a label's count when the rate beside it leaves less room", () => {
    // The usual label: full size.
    expect(countFontSize("80.8%", "42 of 52")).toBe(11);
    expect(countFontSize("100%", "14 of 14")).toBe(11);
    // A long count beside a long rate: smaller, so the two never touch, and never unreadable.
    expect(countFontSize("26.0%", "104 routes")).toBeLessThan(10);
    expect(countFontSize("80.0%", "104 of 130")).toBeLessThan(10);
    expect(countFontSize("12.5%", "10000 of 80000")).toBe(8);
    renderPage();
    const count = [...screen.getByRole("img", { name: "Route tree: each route's share of his routes" }).querySelectorAll("text")].find((el) => el.textContent === "52 routes");
    expect(Number(count?.getAttribute("font-size"))).toBeGreaterThan(10);
  });

  it("splits his routes by coverage: routes, share, open, rate and percentile", () => {
    renderPage();
    const table = within(screen.getByRole("region", { name: "Success rate vs coverage" })).getByRole("table");
    const row = (name: RegExp) => within(within(table).getByRole("rowheader", { name }).closest("tr")!).getAllByRole("cell").map((c) => c.textContent);
    // The rate's cell also carries "69 of 95" for a phone, where the count columns are hidden.
    expect(row(/^Man/)).toEqual(["95", "45.7%", "69 of 95", "72.6%69 of 95", "88th"]);
    expect(row(/^Zone/)).toEqual(["109", "52.4%", "85 of 109", "78.0%85 of 109", "82nd"]);
    expect(row(/^Press/)).toEqual(["44", "21.2%", "31 of 44", "70.5%31 of 44", "88th"]);
    // Too few to rank: the numbers still show.
    expect(row(/^Double/)).toEqual(["14", "6.7%", "6 of 14", "42.9%6 of 14", "—"]);
    // A phone reads the routes and their share under the coverage's name.
    expect(within(table).getByRole("rowheader", { name: /^Man/ }).textContent).toBe("Man95 routes · 45.7%");
    const note = screen.getByRole("region", { name: "Success rate vs coverage" }).textContent;
    expect(note).toContain("Press routes are also counted under Man");
    expect(note).toContain("at least 15 routes against that coverage (10 for press and double)");
    expect(note).toContain("2 of the 208 routes have no coverage marked.");
  });

  it("page 2 is every route against every coverage, most-run route first, with a totals row", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: /Full route tree by coverage/ }));
    expect(window.location.search).toBe("?view=tree");
    const table = within(screen.getByRole("region", { name: "Full route tree by coverage" })).getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Routeroutes · share", "Overall208 routes", "Man95 routes", "Zone109 routes", "Press44 routes", "Double14 routes",
    ]);
    const heads = within(table).getAllByRole("rowheader").map((h) => h.textContent);
    expect(heads.slice(0, 3)).toEqual(["curl52 routes · 25.0%", "nine46 routes · 22.1%", "comeback1 route · 0.5%"]);
    expect(heads).toHaveLength(12);
    expect(heads[11]).toBe("All routes208 routes");
    const cells = (name: RegExp) => within(within(table).getByRole("rowheader", { name }).closest("tr")!).getAllByRole("cell").map((c) => c.textContent);
    expect(cells(/^curl/)).toEqual(["80.8%42 of 52", "80.0%16 of 20", "83.9%26 of 31", "87.5%7 of 8", "33.3%1 of 3"]);
    expect(cells(/^comeback/)).toEqual(["0%0 of 1", "—", "0%0 of 1", "—", "—"]);
    expect(cells(/^All routes/)).toEqual(["74.5%155 of 208", "72.6%69 of 95", "78.0%85 of 109", "70.5%31 of 44", "42.9%6 of 14"]);
    // Back to page 1: the address drops the view.
    fireEvent.click(screen.getByRole("tab", { name: /Route charts/ }));
    expect(window.location.search).toBe("");
  });

  it("colours a box by its third and leaves a thin one neutral", () => {
    renderPage(REPORT, "tree");
    const table = screen.getByRole("table");
    const curl = within(within(table).getByRole("rowheader", { name: /^curl/ }).closest("tr")!).getAllByRole("cell");
    expect(curl[0].className).toContain("bg-gold/20");
    expect(curl[1].className).toContain("bg-good/20");
    expect(curl[4].className).toContain("bg-raised");
  });

  it("?view=tree opens on page 2", () => {
    renderPage(REPORT, "tree");
    expect(screen.getByRole("tab", { name: /Full route tree by coverage/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("img", { name: /Route tree/ })).toBeNull();
  });

  it("leaves out what it doesn't know", () => {
    renderPage({ ...REPORT, classYear: null, jersey: null, ht: null, wt: null, pctile: null, unmarked: 0, games: 1 });
    expect(screen.getByText("Scouting report")).toBeTruthy();
    expect(screen.getByText("WR · Ohio State")).toBeTruthy();
    expect(screen.getByText("success rate")).toBeTruthy();
    expect(screen.getByText("game")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Success rate vs coverage" }).textContent).not.toContain("no coverage marked");
  });

  it("says so when the link leads nowhere or the page didn't load", () => {
    render(<PublicPlayerView token={TOKEN} result={{ status: "missing" }} />);
    expect(screen.getByRole("heading", { name: "Player page not found" })).toBeTruthy();
    cleanup();
    render(<PublicPlayerView token={TOKEN} result={{ status: "error" }} />);
    expect(screen.getByRole("heading", { name: "Couldn't load this page" })).toBeTruthy();
  });
});
