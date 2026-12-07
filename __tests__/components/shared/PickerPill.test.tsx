// Tests for the stance and hold pickers as pills (2026-12-06): the pill says what is set (or what it sets), and the
// pick list under it still sets and clears.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { StancePicker } from "@/components/shared/StancePicker";
import { OwnerHoldPicker } from "@/components/shared/OwnerHoldPicker";
import { MY_STANCES, STANCE_NO_END, THEIR_STANCES } from "@/lib/helpers/generator/stances";

afterEach(cleanup);

const DAY = 24 * 60 * 60 * 1000;
/** What the pill shows: its text, apart from the pick list's own options. */
const pillText = (select: HTMLElement) => select.parentElement?.firstElementChild?.textContent;

describe("StancePicker", () => {
  it("reads Stance with nothing set, and sets one from the list", () => {
    const onChange = vi.fn();
    render(<StancePicker entry={null} options={MY_STANCES} onChange={onChange} playerName="Drake Maye" />);
    const select = screen.getByLabelText("Your stance on Drake Maye") as HTMLSelectElement;
    expect(pillText(select)).toBe("Stance");
    expect(select.value).toBe("");
    fireEvent.change(select, { target: { value: "want" } });
    expect(onChange).toHaveBeenCalledWith("want");
  });

  it("reads the stance that is set, with the days left on one that ends, and clears it", () => {
    const onChange = vi.fn();
    const until = new Date(Date.now() + 12 * DAY - 60_000).toISOString();
    const { rerender } = render(<StancePicker entry={{ stance: "avoid", until }} options={THEIR_STANCES} onChange={onChange} playerName="Sam Darnold" />);
    const select = screen.getByLabelText("Your stance on Sam Darnold") as HTMLSelectElement;
    expect(pillText(select)).toBe("Avoid · 12d");
    expect(select.selectedOptions[0].textContent).toBe("Avoid · 12d");
    fireEvent.change(select, { target: { value: "" } });
    expect(onChange).toHaveBeenCalledWith(null);
    rerender(<StancePicker entry={{ stance: "want", until: STANCE_NO_END }} options={THEIR_STANCES} onChange={onChange} playerName="Sam Darnold" />);
    expect(pillText(screen.getByLabelText("Your stance on Sam Darnold"))).toBe("Want");
  });

  it("still lists a stance set where another list applied", () => {
    render(<StancePicker entry={{ stance: "holdseason", until: STANCE_NO_END }} options={THEIR_STANCES} onChange={() => {}} />);
    const select = screen.getByLabelText("Your stance on this player") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "holdseason", "want", "avoid", "low"]);
  });
});

describe("OwnerHoldPicker", () => {
  it("reads His hold with nothing set, and the hold with its days left once set", () => {
    const onChange = vi.fn();
    const now = Date.UTC(2026, 11, 6);
    const { rerender } = render(<OwnerHoldPicker entry={null} onChange={onChange} playerName="Lamar Jackson" ownerName="evan" now={now} />);
    const select = screen.getByLabelText("evan's hold on Lamar Jackson") as HTMLSelectElement;
    expect(pillText(select)).toBe("His hold");
    fireEvent.change(select, { target: { value: "now" } });
    expect(onChange).toHaveBeenCalledWith("now");
    rerender(<OwnerHoldPicker entry={{ hold: "now", until: new Date(now + 30 * DAY).toISOString() }} onChange={onChange} playerName="Lamar Jackson" ownerName="evan" now={now} />);
    expect(pillText(screen.getByLabelText("evan's hold on Lamar Jackson"))).toBe("Won't trade him now · 30d");
  });
});
