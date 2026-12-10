// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import PickValuesTab from "@/components/draft/PickValuesTab";
import { applyPickValueOverrides } from "@/lib/helpers/picks";

// The chart is decoration here; jsdom can't lay it out.
vi.mock("@/components/charts/ChartCard", () => ({
  ChartCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ChartTooltip: () => null,
  chartGridProps: {}, chartAxisProps: {}, chartTickStyle: {},
}));
vi.mock("recharts", () => ({
  LineChart: () => null, Line: () => null, XAxis: () => null, YAxis: () => null,
  CartesianGrid: () => null, Tooltip: () => null, Legend: () => null,
}));

// 10/30: Draft Hub → Pick Values lets the user set their own value for any pick; FantasyCalc
// stays the default for the rest.
const market: Record<string, number> = {
  "2027-1-early": 4942, "2027-1-mid": 3254, "2027-1-late": 2513, "2027-1": 2926,
  "2027-2": 1597, "2027-3": 1093, "2027-4": 827,
  "2028-1": 2275, "2029-1": 1922,
};

function renderTab(overrides: Record<string, number> = {}, rounds?: number) {
  const save = vi.fn();
  render(
    <PickValuesTab
      marketPickFcValues={market}
      pickFcValues={applyPickValueOverrides(market, overrides)}
      pickValueOverrides={overrides}
      savePickValueOverrides={save}
      allPicks={[]}
      myRosterId={1}
      rounds={rounds}
    />
  );
  return save;
}

const type = (label: string, text: string) => {
  const box = screen.getByLabelText(label);
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.blur(box);
};

describe("PickValuesTab", () => {
  afterEach(cleanup);

  it("shows the next undrafted class with FantasyCalc's band value in each slot", () => {
    renderTab();
    expect(screen.getByText("2027 Rookie Pick Values")).toBeTruthy();
    expect((screen.getByLabelText("2027 pick 1.01 value") as HTMLInputElement).value).toBe("4,942");
    expect((screen.getByLabelText("2027 pick 1.07 value") as HTMLInputElement).value).toBe("3,254");
    expect((screen.getByLabelText("2028 1st round value") as HTMLInputElement).value).toBe("2,275");
  });

  it("saves a typed value for that exact slot", () => {
    const save = renderTab();
    type("2027 pick 1.01 value", "8,500");
    expect(save).toHaveBeenCalledWith({ "2027-1.01": 8500 });
  });

  it("clearing a box, or typing FantasyCalc's own number, goes back to FantasyCalc", () => {
    const save = renderTab({ "2027-1.01": 8500, "2028-1": 3000 });
    type("2027 pick 1.01 value", "");
    expect(save).toHaveBeenLastCalledWith({ "2028-1": 3000 });
    type("2028 1st round value", "2275");
    expect(save).toHaveBeenLastCalledWith({ "2027-1.01": 8500 });
  });

  it("ignores text that isn't a value", () => {
    const save = renderTab();
    type("2027 pick 1.02 value", "abc");
    type("2027 pick 1.03 value", "-50");
    expect(save).not.toHaveBeenCalled();
  });

  it("marks edited picks with FantasyCalc's number and a reset, and resets all only after confirming", () => {
    const save = renderTab({ "2027-1.01": 8500 });
    expect(screen.getByText("FC 4,942")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Reset 1.01 to FantasyCalc"));
    expect(save).toHaveBeenLastCalledWith({});
    save.mockClear();
    fireEvent.click(screen.getByText("Reset all…"));
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Reset all to FantasyCalc"));
    expect(save).toHaveBeenCalledWith({});
  });

  // 2026-12-09: a league that drafts five rounds has 5ths, which FantasyCalc doesn't price.
  // Their boxes start on the curve carried on (picks.ts) and are set and cleared like the rest.
  describe("rounds past FantasyCalc's", () => {
    // The class priced by slot in rounds 3 and 4, so the 5th has a pace to follow.
    const curve: Record<string, number> = {};
    for (let slot = 1; slot <= 12; slot++) {
      curve[`2027-3.${String(slot).padStart(2, "0")}`] = 1425 - slot * 25;
      curve[`2027-4.${String(slot).padStart(2, "0")}`] = 975 - slot * 25;
    }

    it("stops at round 4 unless a league drafts deeper", () => {
      renderTab(curve);
      expect(screen.queryByLabelText("2027 pick 5.01 value")).toBeNull();
      expect(screen.queryByLabelText("2028 5th round value")).toBeNull();
      cleanup();
      renderTab(curve, 5);
      expect(screen.getByLabelText("2027 pick 5.01 value")).toBeTruthy();
      expect(screen.getByLabelText("2028 5th round value")).toBeTruthy();
      expect(screen.queryByLabelText("2027 pick 6.01 value")).toBeNull();
    });

    it("a 5th-round box reads the curve carried on, and says so once the user sets it", () => {
      const carried = applyPickValueOverrides(market, curve)["2027-5.01"];
      // 4.12 = 675 after a 3.12 of 1,125: x(675 / 1125)^(1/12) a pick
      expect(carried).toBe(Math.round(675 * (675 / 1125) ** (1 / 12)));
      renderTab(curve, 5);
      expect((screen.getByLabelText("2027 pick 5.01 value") as HTMLInputElement).value).toBe(String(carried));
      expect(screen.getByText(/carried on from your curve/)).toBeTruthy();
      cleanup();

      const save = renderTab({ ...curve, "2027-5.01": 600 }, 5);
      expect((screen.getByLabelText("2027 pick 5.01 value") as HTMLInputElement).value).toBe("600");
      expect(screen.getByText(`Curve ${carried}`)).toBeTruthy();
      // typing the carried number back, or the reset, clears his own
      type("2027 pick 5.01 value", String(carried));
      expect(save).toHaveBeenLastCalledWith(curve);
      fireEvent.click(screen.getByLabelText("Reset 5.01 to your curve"));
      expect(save).toHaveBeenLastCalledWith(curve);
    });

    it("saves a typed 5th for a slot and for a later class's round", () => {
      const save = renderTab(curve, 5);
      type("2027 pick 5.03 value", "610");
      expect(save).toHaveBeenLastCalledWith({ ...curve, "2027-5.03": 610 });
      type("2028 5th round value", "450");
      expect(save).toHaveBeenLastCalledWith({ ...curve, "2028-5": 450 });
    });
  });
});
