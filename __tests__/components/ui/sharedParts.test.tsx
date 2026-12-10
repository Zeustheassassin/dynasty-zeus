// Site revamp R2, the shared parts: the one table, the in-app confirm, the one refresh spot,
// the tap-to-open note and the tab row.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, act } from "@testing-library/react";
import DataTable, { type Column } from "@/components/ui/DataTable";
import Tabs from "@/components/ui/Tabs";
import Note from "@/components/ui/Note";
import { ConfirmProvider, useConfirm } from "@/lib/ConfirmContext";
import { useRefreshSpot } from "@/lib/RefreshSpotContext";
import { WithRefreshSpot, REFRESH_BUTTON } from "../../fixtures/withRefreshSpot";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

interface Row { id: string; name: string; odds: number | null; firsts: number }
const ROWS: Row[] = [
  { id: "a", name: "Alpha", odds: 40, firsts: 1 },
  { id: "b", name: "Bravo", odds: 90, firsts: 3 },
  { id: "c", name: "Charlie", odds: null, firsts: 0 },
];
const COLUMNS: Column<Row>[] = [
  { id: "name", label: "League", align: "left", sortValue: (r) => r.name, render: (r) => r.name },
  { id: "odds", label: "Playoffs", note: "Your playoff odds.", sortValue: (r) => r.odds, render: (r) => (r.odds == null ? "–" : `${r.odds}%`) },
  { id: "firsts", label: "1sts", core: false, sortValue: (r) => r.firsts, render: (r) => r.firsts },
];

function renderTable() {
  return render(<DataTable id="test" label="Leagues" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} isMine={(r) => r.id === "b"} />);
}
const firstColumn = () => screen.getAllByRole("row").slice(1).map((tr) => within(tr).getAllByRole("cell")[0].textContent);

describe("DataTable", () => {
  it("keeps the given order until a header is tapped, then sorts high to low, nulls last", () => {
    renderTable();
    expect(firstColumn()).toEqual(["Alpha", "Bravo", "Charlie"]);
    fireEvent.click(screen.getByRole("button", { name: "Sort by Playoffs" }));
    expect(firstColumn()).toEqual(["Bravo", "Alpha", "Charlie"]);
    fireEvent.click(screen.getByRole("button", { name: "Sort by Playoffs" }));
    expect(firstColumn()).toEqual(["Alpha", "Bravo", "Charlie"]);
  });

  it("remembers the sort and the view on this device", () => {
    renderTable();
    fireEvent.click(screen.getByRole("button", { name: "Sort by Playoffs" }));
    fireEvent.click(screen.getByRole("button", { name: "Expanded" }));
    cleanup();
    renderTable();
    expect(firstColumn()).toEqual(["Bravo", "Alpha", "Charlie"]);
    expect(screen.getByRole("columnheader", { name: /1sts/ })).toBeTruthy();
    expect(screen.getByText(/Sorted by playoffs · remembered/)).toBeTruthy();
  });

  it("shows only the core columns until Expanded, and hides a column from Columns", () => {
    renderTable();
    expect(screen.queryByRole("columnheader", { name: /1sts/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expanded" }));
    expect(screen.getByRole("columnheader", { name: /1sts/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Columns" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Playoffs" }));
    expect(screen.queryByRole("columnheader", { name: /Playoffs/ })).toBeNull();
    // The first column can't be hidden.
    expect((screen.getByRole("checkbox", { name: "League" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("tints the user's row gold and opens a header's note on a tap", () => {
    renderTable();
    const bravo = screen.getAllByRole("row").find((tr) => tr.textContent?.startsWith("Bravo"))!;
    expect(within(bravo).getAllByRole("cell")[0].className).toContain("bg-[#2c2a24]");
    fireEvent.click(screen.getByRole("button", { name: "What is Playoffs" }));
    expect(screen.getByRole("tooltip").textContent).toContain("Your playoff odds.");
  });

  // Startup draft plan S5 (2026-12-10): a heading across the table above a row (the Startup Board's tiers).
  it("draws a heading above a row while the rows are in their given order, and none once a header is tapped", () => {
    const group = (r: Row) => (r.firsts > 0 ? "With a 1st" : "Without");
    render(
      <DataTable id="test" label="Leagues" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id}
        divider={(r, prev) => (prev && group(prev) === group(r) ? null : group(r))} />,
    );
    expect(screen.getAllByRole("row").slice(1).map((tr) => tr.textContent)).toEqual(["With a 1st", "Alpha40%", "Bravo90%", "Without", "Charlie–"]);
    expect(screen.getAllByRole("rowheader").map((th) => th.textContent)).toEqual(["With a 1st", "Without"]);
    fireEvent.click(screen.getByRole("button", { name: "Sort by Playoffs" }));
    expect(screen.queryAllByRole("rowheader")).toEqual([]);
    expect(firstColumn()).toEqual(["Bravo", "Alpha", "Charlie"]);
  });
});

describe("ConfirmProvider", () => {
  function Asker({ onAnswer }: { onAnswer: (ok: boolean) => void }) {
    const confirm = useConfirm();
    return (
      <button type="button" onClick={async () => onAnswer(await confirm({ title: "Delete this?", body: "This cannot be undone.", confirmLabel: "Delete", danger: true }))}>
        Ask
      </button>
    );
  }

  it("asks in the app and answers yes or no", async () => {
    const onAnswer = vi.fn();
    render(<ConfirmProvider><Asker onAnswer={onAnswer} /></ConfirmProvider>);
    const confirmSpy = vi.spyOn(window, "confirm");
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete this?" });
    expect(dialog.textContent).toContain("This cannot be undone.");
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Delete" })); });
    expect(onAnswer).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
    expect(onAnswer).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

describe("The one refresh spot", () => {
  // Read once, outside render: a component may not call Date.now() while rendering (react-hooks/purity).
  const twoMinutesAgo = Date.now() - 120_000;
  function Screen({ id, onRefresh }: { id: string; onRefresh: () => void }) {
    useRefreshSpot({ id, label: `Re-read ${id}`, updatedAt: twoMinutesAgo, busy: false, onRefresh });
    return null;
  }

  it("shows the newest screen's refresh and when it was read, and falls back when it closes", () => {
    const base = vi.fn();
    const screenRefresh = vi.fn();
    const { rerender } = render(
      <WithRefreshSpot>
        <Screen id="base" onRefresh={base} />
        <Screen id="gameday" onRefresh={screenRefresh} />
      </WithRefreshSpot>,
    );
    expect(screen.getByText("Updated 2 min ago")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: REFRESH_BUTTON }));
    expect(screenRefresh).toHaveBeenCalledTimes(1);
    rerender(
      <WithRefreshSpot>
        <Screen id="base" onRefresh={base} />
      </WithRefreshSpot>,
    );
    fireEvent.click(screen.getByRole("button", { name: REFRESH_BUTTON }));
    expect(base).toHaveBeenCalledTimes(1);
  });
});

describe("Tabs", () => {
  it("marks the open tab and shows a count", () => {
    const onSelect = vi.fn();
    render(<Tabs label="Trade" active="a" onSelect={onSelect} tabs={[{ id: "a", label: "Find" }, { id: "b", label: "History", count: 3, countNote: "3 waiting" }]} />);
    expect(screen.getByRole("tab", { name: "Find" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: /History/ }));
    expect(onSelect).toHaveBeenCalledWith("b");
    expect(screen.getByLabelText("3 waiting").textContent).toBe("3");
  });
});

describe("Note", () => {
  it("opens and closes on a tap", () => {
    render(<Note label="What is Max PF" heading="Max PF">The best lineup every week.</Note>);
    const i = screen.getByRole("button", { name: "What is Max PF" });
    fireEvent.click(i);
    expect(screen.getByRole("tooltip").textContent).toBe("Max PFThe best lineup every week.");
    fireEvent.click(i);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
