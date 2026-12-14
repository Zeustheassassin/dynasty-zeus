import { describe, it, expect } from "vitest";
import { compCounts, overallWithComp, parseCompPicks } from "../../lib/nflCompPicks";
import { nflTeamId } from "../../lib/nflDraft";

// OverTheCap's get_compensatory_picks answer for 2027 as read 2026-12-14, cut to a few rows of each kind.
const row = (team: string, round: number, who: string, link = true, cls = "") =>
  `<tr class="${cls}"><td><span class="${team}" >${team}</span></td><td>${round}</td><td >${link ? `<a href="/player/x/1/">${who}</a>` : who}\t\t\t\t\t</td></tr>`;
const HTML = `<div id="y2027" class="tab"><div class="compensatory-picks-panel"><h4>Projected Compensatory Picks</h4>
<table class="sortable compensatory-picks"><thead><tr><th>Team</th><th>Rd</th><th>Compensated Departure</th></tr></thead><tbody>`
  + row("PHI", 3, "Jaelan Phillips") + row("SEA", 3, "Nolan Teasley", false)
  + row("GB", 4, "Malik Willis")
  + row("JAX", 5, "Devin Lloyd") + row("GB", 5, "Quay Walker") + row("GB", 5, "Romeo Doubs")
  + row("KC", 7, "Marquise Brown") + row("NE", 7, "Jack Gibbens")
  + `<tr><td colspan="3">Over 32-pick limit; not awarded</td></tr>`
  + row("KC", 7, "Charles Omenihu", true, "excess-compensatory")
  + `</tbody></table></div><table><tr><td>Buffalo Bills</td><td>4</td><td>David Edwards</td></tr></table></div>`;

describe("parseCompPicks", () => {
  const picks = parseCompPicks(HTML);

  it("reads the awarded rows in draft order, skipping the ones past the 32-pick limit and the cancellation charts", () => {
    expect(picks.map((p) => `${p.round}:${p.departure}`)).toEqual([
      "3:Jaelan Phillips", "3:Nolan Teasley", "4:Malik Willis", "5:Devin Lloyd", "5:Quay Walker", "5:Romeo Doubs", "7:Marquise Brown", "7:Jack Gibbens",
    ]);
  });

  it("numbers each pick within its round and within its team's comp picks of that round", () => {
    const gb = nflTeamId("GB")!;
    expect(picks.filter((p) => p.teamId === gb).map((p) => [p.round, p.n, p.place])).toEqual([[4, 1, 1], [5, 1, 2], [5, 2, 3]]);
    expect(picks.find((p) => p.departure === "Jack Gibbens")).toMatchObject({ teamId: nflTeamId("NE"), round: 7, n: 1, place: 2 });
  });

  it("reads nothing from an answer with no table", () => {
    expect(parseCompPicks("<div>No picks</div>")).toEqual([]);
  });
});

describe("overallWithComp", () => {
  it("puts each round's comp picks after its 32 and moves every later round down by them", () => {
    const counts = compCounts([{ round: 3 }, { round: 3 }, { round: 5 }]);
    expect(overallWithComp(1, 7, counts)).toBe(7);
    expect(overallWithComp(3, 32, counts)).toBe(96);
    expect(overallWithComp(3, 34, counts)).toBe(98); // the round's second comp pick
    expect(overallWithComp(4, 1, counts)).toBe(99);
    expect(overallWithComp(6, 1, counts)).toBe(5 * 32 + 3 + 1);
    expect(overallWithComp(6, 1, compCounts([]))).toBe(161);
  });
});
