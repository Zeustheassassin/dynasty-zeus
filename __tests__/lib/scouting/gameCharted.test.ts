import { describe, it, expect, vi } from "vitest";
import { chartedDay, chartedLine, chartedSpans, rechartGame } from "@/lib/scouting/gameCharted";

// Midday times, so the local day is the same in any US time zone.
const NOW = new Date("2026-12-28T18:00:00Z");
const at = (day: string) => `${day}T18:00:00Z`;

describe("chartedSpans", () => {
  it("reads each game's first and last play saved, whatever order they come in", () => {
    const spans = chartedSpans([
      { game_id: "g1", created_at: at("2026-12-05") },
      { game_id: "g1", created_at: at("2026-12-03") },
      { game_id: "g1", created_at: at("2026-12-04") },
      { game_id: "g2", created_at: at("2026-10-01") },
      { game_id: "g3", created_at: null },
      { game_id: "g3", created_at: "not a date" },
    ]);
    expect(spans.g1).toEqual({ first: at("2026-12-03"), last: at("2026-12-05") });
    expect(spans.g2).toEqual({ first: at("2026-10-01"), last: at("2026-10-01") });
    expect(spans.g3).toBeUndefined();
  });
});

describe("chartedDay", () => {
  it("leaves the year off this year's dates only", () => {
    expect(chartedDay(at("2026-12-03"), NOW)).toBe("Dec 3");
    expect(chartedDay(at("2025-11-09"), NOW)).toBe("Nov 9, 2025");
    expect(chartedDay(null, NOW)).toBe("");
    expect(chartedDay("nope", NOW)).toBe("");
  });
});

describe("chartedLine", () => {
  const game = (created: string, recharted: string | null = null) => ({ created_at: created, recharted_at: recharted });

  it("reads the day its plays were saved, not the day the game was logged", () => {
    const span = { first: at("2026-12-03"), last: at("2026-12-03") };
    expect(chartedLine(game(at("2026-11-01")), span, NOW)!.text).toBe("Charted Dec 3");
  });

  it("gives both days when the charting ran over more than one", () => {
    const span = { first: at("2026-12-03"), last: at("2026-12-05") };
    const line = chartedLine(game(at("2026-11-01")), span, NOW)!;
    expect(line.text).toBe("Charted Dec 3 – Dec 5");
    expect(line.title).toContain("First play saved Dec 3, last Dec 5.");
  });

  it("calls a game from the April import imported, whatever its plays say", () => {
    const span = { first: at("2026-04-30"), last: at("2026-04-30") };
    expect(chartedLine(game(at("2026-04-30")), span, NOW)!.text).toBe("Imported Apr 30");
  });

  it("gives the logged day for a game with no plays yet", () => {
    expect(chartedLine(game(at("2026-12-20")), undefined, NOW)!.text).toBe("Logged Dec 20");
  });

  it("says a recharted game is one, before and after it is charted again", () => {
    const g = game(at("2026-12-28"), at("2026-12-28"));
    expect(chartedLine(g, undefined, NOW)!.text).toBe("Cleared to rechart Dec 28");
    const line = chartedLine(g, { first: at("2026-12-28"), last: at("2026-12-28") }, NOW)!;
    expect(line.text).toBe("Recharted Dec 28");
    expect(line.title).toContain("archive");
  });
});

describe("rechartGame", () => {
  const client = (result: { data?: unknown; error?: { code?: string; message?: string } | null }) => {
    const rpc = vi.fn(async () => ({ data: result.data ?? null, error: result.error ?? null }));
    return { client: { rpc } as never, rpc };
  };

  it("asks the server for the one game and returns it as it stands", async () => {
    const { client: c, rpc } = client({ data: { id: "g1", recharted_at: at("2026-12-28") } });
    const r = await rechartGame(c, "g1");
    expect(rpc).toHaveBeenCalledWith("rechart_scouting_game", { p_game_id: "g1" });
    expect(r).toEqual({ ok: true, game: { id: "g1", recharted_at: at("2026-12-28") } });
  });

  it("says the migration is missing when the function isn't there", async () => {
    const r = await rechartGame(client({ error: { code: "PGRST202", message: "Could not find the function public.rechart_scouting_game" } }).client, "g1");
    expect(r).toMatchObject({ ok: false, error: "Rechart needs migration 146. Nothing changed." });
  });

  it("says why for a game with no plays, and for plays that changed mid-way", async () => {
    const none = await rechartGame(client({ error: { code: "P0001", message: "no plays to rechart" } }).client, "g1");
    expect(none).toMatchObject({ ok: false, error: "It has no plays, so there is nothing to rechart." });
    const moved = await rechartGame(client({ error: { code: "40001", message: "the game's plays changed while recharting (34 saved, 33 removed)" } }).client, "g1");
    expect(moved.ok).toBe(false);
    expect((moved as { error: string }).error).toContain("Nothing changed");
  });

  it("fails plainly on any other error, and when the game doesn't come back", async () => {
    expect(await rechartGame(client({ error: { code: "XX000", message: "boom" } }).client, "g1"))
      .toMatchObject({ ok: false, error: "Couldn't rechart the game. Nothing changed: please try again.", detail: "boom" });
    expect((await rechartGame(client({ data: null }).client, "g1")).ok).toBe(false);
  });
});
