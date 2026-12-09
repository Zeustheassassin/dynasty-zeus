// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { QBTraitGradesPanel, QBTraitsChip, useQBTraits } from "@/components/scouting/qb/QBTraitGrades";
import type { Prospect } from "@/lib/types";

const { UPDATES, ERRORS } = vi.hoisted(() => ({
  UPDATES: [] as Record<string, unknown>[],
  ERRORS: [] as ({ message: string } | null)[],
}));
vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        UPDATES.push(payload);
        const error = ERRORS.shift() ?? null;
        return { eq: () => Promise.resolve({ error }) };
      },
    }),
  },
}));

const qb = (qb_traits: Prospect["qb_traits"] = null) =>
  ({ id: "q", name: "Arch Manning", position: "QB", school: "Texas", draft_class_year: 2027, qb_traits }) as Prospect;

beforeEach(() => { UPDATES.length = 0; ERRORS.length = 0; });
afterEach(() => cleanup());

describe("QB trait grades panel", () => {
  it("shows what's missing in gold, saves each pick with the whole set, and tells the hub", async () => {
    const onSaved = vi.fn();
    const h = renderHook(() => useQBTraits(qb({ arm_strength: 5 }), onSaved));
    const { rerender } = render(<QBTraitGradesPanel name="Arch Manning" state={h.result.current} />);
    expect(screen.getByText(/6 not graded: Toughness, Arm Elasticity/)).toBeTruthy();
    expect(screen.getByText("+0.10 on his AE Score")).toBeTruthy();
    await act(async () => { h.result.current.setGrade("toughness", 6); });
    expect(UPDATES).toEqual([{ qb_traits: { arm_strength: 5, toughness: 6 } }]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    rerender(<QBTraitGradesPanel name="Arch Manning" state={h.result.current} />);
    expect(screen.getByText("+0.12 on his AE Score")).toBeTruthy();
    // Back to Not graded: the key goes; the last one going sends null.
    await act(async () => { h.result.current.setGrade("toughness", null); });
    await act(async () => { h.result.current.setGrade("arm_strength", null); });
    expect(UPDATES.at(-1)).toEqual({ qb_traits: null });
  });

  it("a pick on the panel's list saves", async () => {
    const h = renderHook(() => useQBTraits(qb(), vi.fn()));
    render(<QBTraitGradesPanel name="Arch Manning" state={h.result.current} />);
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Processing grade for Arch Manning"), { target: { value: "7" } });
    });
    expect(UPDATES).toEqual([{ qb_traits: { processing: 7 } }]);
  });

  it("puts the saved grade back when a save fails", async () => {
    ERRORS.push({ message: "column qb_traits does not exist" });
    const onSaved = vi.fn();
    const h = renderHook(() => useQBTraits(qb({ arm_strength: 5 }), onSaved));
    await act(async () => { h.result.current.setGrade("arm_strength", 7); });
    expect(h.result.current.grades).toEqual({ arm_strength: 5 });
    expect(h.result.current.error).toMatch(/migration 136/);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("starts folded for a QB with all seven graded", () => {
    const all = { toughness: 6, arm_elasticity: 6, creation_capacity: 6, pocket_management: 6, arm_strength: 5, decision_making: 4, processing: 4 };
    const h = renderHook(() => useQBTraits(qb(all), vi.fn()));
    render(<QBTraitGradesPanel name="Arch Manning" state={h.result.current} />);
    expect(screen.getByText("all 7 graded")).toBeTruthy();
    expect(screen.queryByLabelText("Processing grade for Arch Manning")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Processing grade for Arch Manning")).toBeTruthy();
  });

  it("the header chip: the count until all seven are in, then the total", () => {
    const onOpen = vi.fn();
    const { rerender } = render(<QBTraitsChip grades={{ arm_strength: 2 }} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: "Traits 1/7" }));
    expect(onOpen).toHaveBeenCalled();
    rerender(<QBTraitsChip grades={{ toughness: 6, arm_elasticity: 6, creation_capacity: 6, pocket_management: 6, arm_strength: 5, decision_making: 4, processing: 4 }} onOpen={onOpen} />);
    expect(screen.getByRole("button", { name: "Traits +0.40" })).toBeTruthy();
  });
});
