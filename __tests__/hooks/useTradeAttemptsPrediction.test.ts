// @vitest-environment jsdom
// Logging an offer with the acceptance model's prediction (Finder rework stage 23): saved with the row, and the
// offer still logged when the table has no `prediction` column yet (before migration 122).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTradeAttempts } from "@/hooks/useTradeAttempts";
import type { TradeAttempt } from "@/lib/types";

const db = vi.hoisted(() => ({
  inserts: [] as Array<Record<string, unknown>>,
  /** Whether the table has the column. */
  hasColumn: true,
}));

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ order: () => ({ order: () => ({ range: () => Promise.resolve({ data: [], error: null }) }) }) }) }),
      insert: (row: Record<string, unknown>) => {
        db.inserts.push(row);
        const missing = "prediction" in row && !db.hasColumn;
        return {
          select: () => ({
            single: () => Promise.resolve(missing
              ? { data: null, error: { message: "Could not find the 'prediction' column of 'trade_attempts' in the schema cache", code: "PGRST204" } }
              : { data: { ...row, id: `row-${db.inserts.length}`, attempted_at: "2026-12-01T00:00:00Z", resolved_at: null }, error: null }),
          }),
        };
      },
    }),
  },
}));

const user = { id: "auth-user-1" } as never;
const attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at"> = {
  league_id: "L1", partner_roster_id: 2, partner_name: "Other",
  give_players: [{ player_id: "a", name: "A", position: "WR", value: 3000 }], give_picks: [],
  receive_players: [{ player_id: "b", name: "B", position: "RB", value: 3000 }], receive_picks: [],
  source: "CALCULATOR", initiated_by: "ME", status: "PENDING", counter_details: null,
  prediction: { v: "2026-12-01", p: 0.05, lo: 0.04, hi: 0.07, x: { edge: 0, best: 0, tierUp: 0, onlyPicks: 0, ask: 0.18, dealt: 0, qbRoom: 0 }, deals: 0, qbs: 2 },
};

beforeEach(() => { db.inserts = []; db.hasColumn = true; });

describe("useTradeAttempts — an offer with its prediction", () => {
  it("saves the prediction with the row", async () => {
    const { result } = renderHook(() => useTradeAttempts(user));
    await act(async () => { await result.current.markTradeAttempted(attempt); });
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0].prediction).toEqual(attempt.prediction);
    expect(db.inserts[0].user_id).toBe("auth-user-1");
    expect(result.current.allTradeAttempts).toHaveLength(1);
    expect((result.current.allTradeAttempts[0].prediction as { p?: number } | null)?.p).toBe(0.05);
  });

  it("logs the offer without it when the column isn't there yet", async () => {
    db.hasColumn = false;
    const { result } = renderHook(() => useTradeAttempts(user));
    await act(async () => { await result.current.markTradeAttempted(attempt); });
    expect(db.inserts).toHaveLength(2);
    expect("prediction" in db.inserts[1]).toBe(false);
    expect(result.current.allTradeAttempts).toHaveLength(1);
    expect(result.current.tradeAttempts[0].partner_name).toBe("Other");
  });

  it("sends no prediction key for a row that has none", async () => {
    const { result } = renderHook(() => useTradeAttempts(user));
    const { prediction: _unused, ...plain } = attempt;
    void _unused;
    await act(async () => { await result.current.markTradeAttempted(plain); });
    expect(db.inserts).toHaveLength(1);
    expect("prediction" in db.inserts[0]).toBe(false);
  });
});

// Practice draft plan P4: a trade of startup picks (a practice's included) never reaches the offer log.
describe("useTradeAttempts — never a startup or practice pick's trade", () => {
  it("refuses an offer with a startup pick or a practice in it, and writes nothing", async () => {
    const { result } = renderHook(() => useTradeAttempts(user));
    const pick = (key: string) => ({ key, label: key, value: 100 });
    await act(async () => { await result.current.markTradeAttempted({ ...attempt, give_picks: [pick("startup:14")] }); });
    await act(async () => { await result.current.markTradeAttempted({ ...attempt, receive_picks: [pick("practice-L1-7:3")] }); });
    expect(db.inserts).toHaveLength(0);
    expect(result.current.allTradeAttempts).toHaveLength(0);
    // A league pick is logged as ever.
    await act(async () => { await result.current.markTradeAttempted({ ...attempt, give_picks: [pick("2027-1-3")] }); });
    expect(db.inserts).toHaveLength(1);
  });
});
