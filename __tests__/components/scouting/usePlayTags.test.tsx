// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { usePlayTags } from "@/components/scouting/shared/hooks/usePlayTags";
import type { TagPosition } from "@/lib/scouting/playEra";

type Props = { gameId: string | null; plays: object[] };
const setup = (position: TagPosition, initial: Props) =>
  renderHook(({ gameId, plays }: Props) => usePlayTags(position, gameId, plays), { initialProps: initial });

describe("usePlayTags", () => {
  it("keeps red zone on across plays and clears the one-play tags after a log", () => {
    const { result, rerender } = setup("TE", { gameId: "g1", plays: [] });
    act(() => {
      result.current.set("red_zone", true);
      result.current.set("third_fourth_down", true);
    });
    const logged = result.current.payload({});
    expect(logged).toMatchObject({ red_zone: true, third_fourth_down: true });
    // Garbage time isn't asked on any board since 2026-12-16: a new play leaves it NULL.
    expect("garbage_time" in logged).toBe(false);

    // The board appends the logged row and resets the form.
    act(() => result.current.reset());
    rerender({ gameId: "g1", plays: [logged] });
    expect(result.current.values.red_zone).toBe(true);
    expect(result.current.values.third_fourth_down).toBe(false);

    act(() => result.current.set("red_zone", false));
    expect(result.current.payload({}).red_zone).toBe(false);
  });

  it("starts each game from that game's last charted value", () => {
    const g2Plays = [{ red_zone: false, garbage_time: true }];
    const { result, rerender } = setup("WR", { gameId: "g1", plays: [] });
    act(() => result.current.set("red_zone", true));
    rerender({ gameId: "g2", plays: g2Plays });
    expect(result.current.values).toMatchObject({ red_zone: false });
    // Back on g1 the pick made there still holds.
    rerender({ gameId: "g1", plays: [] });
    expect(result.current.values.red_zone).toBe(true);
  });

  it("writes no tag column when editing a play charted before the tags", () => {
    const old = { id: "p1", route_type: "nine", red_zone: null, press_release: null };
    const { result } = setup("WR", { gameId: "g1", plays: [old] });
    act(() => result.current.startEdit(old));
    expect(result.current.editingUntagged).toBe(true);
    expect(result.current.payload({ press: true, catch: true })).toEqual({});
    // A required pick can't block saving an old play.
    expect(result.current.missing({ press: true })).toEqual([]);
    act(() => result.current.set("red_zone", true));
    expect(result.current.payload({})).toEqual({});

    act(() => result.current.reset());
    expect(result.current.editingUntagged).toBe(false);
    expect(result.current.payload({})).toMatchObject({ red_zone: false });
  });

  it("an old RPO keeps play action on when edited, and nothing else is written", () => {
    const old = { id: "p1", play_type: "rpo", play_action: true, red_zone: null };
    const { result } = setup("QB", { gameId: "g1", plays: [old] });
    act(() => result.current.startEdit(old));
    expect(result.current.editingUntagged).toBe(true);
    expect(result.current.payload({ dropback: true, throw: true, rpo: true })).toEqual({ play_action: true });
    expect(result.current.payload({ dropback: true, throw: true })).toEqual({ play_action: null });
  });

  it("edits a tagged play with its own values and rewrites every column", () => {
    const tagged = { id: "p2", red_zone: true, third_fourth_down: true, short_yardage: false, garbage_time: false, blocked_defender: "lb", press_release: null, chipped_before_route: null };
    const { result } = setup("TE", { gameId: "g1", plays: [tagged] });
    act(() => result.current.startEdit(tagged));
    expect(result.current.editingUntagged).toBe(false);
    expect(result.current.values).toMatchObject({ red_zone: true, third_fourth_down: true, blocked_defender: "lb" });
    // Turned into a press route: the block target drops to NULL, release needs a pick.
    expect(result.current.missing({ route: true, press: true }).map((s) => s.column)).toEqual(["press_release"]);
    act(() => result.current.set("press_release", "won"));
    // Garbage time (dropped 2026-12-16) isn't rewritten: the play keeps the value it was charted with.
    expect(result.current.payload({ route: true, press: true })).toEqual({
      red_zone: true, third_fourth_down: true, short_yardage: false,
      blocked_defender: null, double_coverage: false, press_release: "won", chipped_before_route: false,
      // Not targeted: the catch difficulty tags (078) are NULL.
      ball_high: null, ball_low: null, ball_in_front: null, ball_behind: null, ball_outside_frame: null,
      adjusted_to_ball: null, hit_at_catch: null, sideline_target: null, incompletion_reason: null,
    });
    // An edit's sticky change doesn't leak into the next new play.
    act(() => result.current.set("red_zone", false));
    act(() => result.current.reset());
    expect(result.current.values.red_zone).toBe(true);
  });

  // 2026-12-24: old RB carries had 3rd/4th down and short yardage filled in from the play-by-play. Hit behind the
  // line was never asked on them, and an edit must not turn "not known" into "no".
  it("editing a filled RB carry keeps hit behind the line blank unless it's turned on", () => {
    const filled = { id: "p9", run_type: "inside_zone", third_fourth_down: false, short_yardage: true, hit_behind_line: null, missed_read: null };
    const { result } = setup("RB", { gameId: "g1", plays: [filled] });
    act(() => result.current.startEdit(filled, { run: true }));
    expect(result.current.editingUntagged).toBe(false);
    expect(result.current.payload({ run: true })).toMatchObject({ third_fourth_down: false, short_yardage: true, hit_behind_line: null, missed_read: null });
    act(() => result.current.set("hit_behind_line", true));
    expect(result.current.payload({ run: true })).toMatchObject({ hit_behind_line: true, missed_read: null });
    // The next new play is charted in full again.
    act(() => result.current.reset());
    expect(result.current.payload({ run: true })).toMatchObject({ hit_behind_line: false, missed_read: false });
  });

  // TE board defaults (user, 10/19): a wide TE's next block rep starts on a DB, not the DL preset.
  it("resets to a fresh play with overrides past the tags' own defaults, leaving an edit", () => {
    const tagged = { id: "p3", red_zone: false, third_fourth_down: false, short_yardage: false, garbage_time: false, blocked_defender: "lb", press_release: null, chipped_before_route: null };
    const { result } = setup("TE", { gameId: "g1", plays: [tagged] });
    act(() => result.current.startEdit(tagged));
    act(() => result.current.reset({ blocked_defender: "db" }));
    expect(result.current.values.blocked_defender).toBe("db");
    expect(result.current.payload({ block: true }).blocked_defender).toBe("db");
    act(() => result.current.reset());
    expect(result.current.values.blocked_defender).toBe("dl");
  });
});
