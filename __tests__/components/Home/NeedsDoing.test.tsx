// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { useState } from "react";
import NeedsDoing, { NEEDS_DOING_ROWS } from "@/components/Home/NeedsDoing";
import type { ActionItem, DoneRecord } from "@/lib/helpers/actionQueue";

afterEach(cleanup);

const NOW = Date.parse("2026-12-03T17:00:00Z");
const HOUR = 3_600_000;

function item(over: Partial<ActionItem> & Pick<ActionItem, "key">): ActionItem {
  return {
    kind: "lineup", leagueId: "L1", leagueName: "Sunday Scaries", playerIds: [], title: over.key, detail: "",
    deadline: null, deadlineLabel: null, expiresAt: null, earlyLockDay: null, appTab: "STARTERS", asOf: null, ...over,
  };
}

const LINEUP = item({ key: "lineup:1", title: "Start RJ Harvey over Quinshon Judkins", detail: "RB · +8.1 pts", deadline: NOW + 3 * HOUR, deadlineLabel: "Locks", expiresAt: NOW + 3 * HOUR });
const OFFER = item({ key: "offer:o1", kind: "offer", leagueId: "L2", leagueName: "Iron Bank", title: "bigtuna offers the 1.07 for Cam Skattebo.", screen: "TRADE_HISTORY", appTab: "ROSTERS" });
const DUES = item({ key: "myDues:L3:2027", kind: "myDues", leagueId: "L3", leagueName: "Dynasty Dads", title: "You owe 2027 dues", screen: "MY_MONEY", appTab: "ROSTERS" });

/** Done marks kept like useTodoDone keeps them. */
function Harness({ items, onOpen = vi.fn(), onOpenTodo = vi.fn(), commissioner = new Set<string>() }: {
  items: ActionItem[]; onOpen?: (i: ActionItem) => void; onOpenTodo?: (s: string) => void; commissioner?: Set<string>;
}) {
  const [done, setDone] = useState<Record<string, DoneRecord>>({});
  return (
    <NeedsDoing
      items={items}
      done={done}
      now={NOW}
      loading={false}
      commissionerOf={(id) => commissioner.has(id)}
      onMarkDone={(marks) => setDone((d) => ({ ...d, ...Object.fromEntries(marks.map((m) => [m.key, { at: NOW, ...(m.final ? { final: true } : {}) }])) }))}
      onUndoDone={(key) => setDone((d) => { const next = { ...d }; delete next[key]; return next; })}
      onOpenTodo={onOpenTodo}
      onOpen={onOpen}
    />
  );
}

describe("Home's Needs doing (site revamp R13)", () => {
  it("lists every kind of chore with its count, the kind and the league, soonest deadline in gold", () => {
    render(<Harness items={[LINEUP, OFFER, DUES]} commissioner={new Set(["L3"])} />);
    const card = screen.getByRole("region", { name: "Needs doing" });
    expect(within(card).getByText("3")).toBeTruthy();
    expect(within(card).getByText("Start RJ Harvey over Quinshon Judkins")).toBeTruthy();
    expect(within(card).getByText(/Lineup · Sunday Scaries/)).toBeTruthy();
    expect(within(card).getByText(/Offer waiting · Iron Bank/)).toBeTruthy();
    expect(within(card).getAllByRole("img", { name: "You are commissioner" })).toHaveLength(1);
    expect(within(card).getByText(/^Locks /).className).toContain("text-gold");
  });

  it("a move made in Sleeper opens Sleeper; an offer is reviewed in the app; dues open Management", () => {
    const onOpen = vi.fn();
    render(<Harness items={[LINEUP, OFFER, DUES]} onOpen={onOpen} />);
    expect(screen.getByRole("link", { name: /Open in Sleeper/ }).getAttribute("href")).toBe("https://sleeper.com/leagues/L1");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onOpen).toHaveBeenCalledWith(OFFER);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledWith(DUES);
  });

  it("a ticked row stays on show struck through and can be unticked; the count drops", () => {
    render(<Harness items={[LINEUP, OFFER]} />);
    fireEvent.click(screen.getByRole("button", { name: `Done: ${LINEUP.title}` }));
    expect(screen.getByText(LINEUP.title).className).toContain("line-through");
    const card = screen.getByRole("region", { name: "Needs doing" });
    expect(within(card).getAllByText("1").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: `Not done: ${LINEUP.title}` }));
    expect(screen.getByText(LINEUP.title).className).not.toContain("line-through");
  });

  it("each To-Do tab's count opens it", () => {
    const onOpenTodo = vi.fn();
    render(<Harness items={[LINEUP, OFFER, DUES]} onOpenTodo={onOpenTodo} />);
    const counts = screen.getByLabelText("By To-Do tab");
    expect(within(counts).getAllByRole("button").map((b) => b.textContent)).toEqual(["Lineup1", "Trading1", "Money1"]);
    fireEvent.click(within(counts).getByRole("button", { name: /Trading/ }));
    expect(onOpenTodo).toHaveBeenCalledWith("TRADING");
  });

  it("shows the first rows and sends the rest to To-Do", () => {
    const many = Array.from({ length: NEEDS_DOING_ROWS + 3 }, (_, i) => item({ key: `lineup:${i}`, deadline: NOW + (i + 1) * HOUR, expiresAt: NOW + (i + 1) * HOUR }));
    const onOpenTodo = vi.fn();
    render(<Harness items={many} onOpenTodo={onOpenTodo} />);
    expect(screen.getAllByRole("button", { name: /^Done:/ })).toHaveLength(NEEDS_DOING_ROWS);
    fireEvent.click(screen.getByRole("button", { name: "3 more on To-Do →" }));
    expect(onOpenTodo).toHaveBeenCalledWith("LINEUP");
  });

  it("says when nothing needs doing", () => {
    render(<Harness items={[]} />);
    expect(screen.getByText("Nothing needs doing right now.")).toBeTruthy();
  });
});
