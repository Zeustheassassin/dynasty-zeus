import { describe, it, expect } from "vitest";
import { HIDDEN_WHEN, type HiddenWhenContext } from "@/lib/settings/hiddenWhen";

// Site revamp R17: what is hidden when, and what each rule says right now.

const ctx = (over: Partial<HiddenWhenContext> = {}): HiddenWhenContext => ({ phase: "season", draftDormant: true, onClock: false, month: 12, ...over });
const rule = (id: string) => HIDDEN_WHEN.find((r) => r.id === id)!;

describe("HIDDEN_WHEN", () => {
  it("has unique ids", () => {
    const ids = HIDDEN_WHEN.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("reads the menu from the menu's own rules", () => {
    expect(rule("menu-order").rule).toContain("under More: Gameday");
    expect(rule("phone-slot").nowNote!(ctx())).toBe("Now: Gameday.");
    expect(rule("phone-slot").nowNote!(ctx({ phase: "offseason" }))).toBe("Now: Scouting.");
    expect(rule("gameday-menu").now(ctx())).toBe("shown");
    expect(rule("gameday-menu").now(ctx({ phase: "draft" }))).toBe("hidden");
  });

  it("puts Draft History away in Weeks 1-17 and shows the clock tab only on the clock", () => {
    expect(rule("draft-history").now(ctx())).toBe("hidden");
    expect(rule("draft-history").now(ctx({ draftDormant: false }))).toBe("shown");
    expect(rule("todo-clock").now(ctx())).toBe("hidden");
    expect(rule("todo-clock").now(ctx({ onClock: true }))).toBe("shown");
  });
});
