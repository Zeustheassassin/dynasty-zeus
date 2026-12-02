"use client";
// ============================================================
// useTradeBoard — the trade generator run for a screen (stage 25 of the
// 2026-11-30 Trade Finder rework plan). The board is read one owner at a
// time (lib/helpers/generator/tradeBoard.ts startTradeBoard) with a tick
// between owners, so a phone stays responsive while about 330,000 pairings
// are looked at. A new input starts a new run and drops the one under way.
//
// The board on screen stays until the new one is ready (the user: stable
// boards), unless `resetKey` changed: another league's board is never shown
// under this league's name.
// ============================================================
import { useEffect, useRef, useState } from "react";
import { startTradeBoard, type BoardInput, type TradeBoard } from "../lib/helpers/generator/tradeBoard";

export interface TradeBoardState {
  board: TradeBoard | null;
  /** Owners read so far while a build runs (null when idle). */
  progress: { done: number; total: number } | null;
  /** How long the last build took, in milliseconds (the ticks between owners included). */
  ms: number | null;
}

const IDLE: TradeBoardState = { board: null, progress: null, ms: null };
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const clock = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** `input` null: nothing to build yet (the engine is still coming, or the Finder is closed for the league). */
export function useTradeBoard(input: BoardInput | null, resetKey: string): TradeBoardState {
  const [state, setState] = useState<{ key: string } & TradeBoardState>({ key: resetKey, ...IDLE });
  const runId = useRef(0);

  useEffect(() => {
    const id = ++runId.current;
    let cancelled = false;
    const live = () => !cancelled && id === runId.current;
    (async () => {
      await tick();
      if (!live()) return;
      if (!input) { setState({ key: resetKey, ...IDLE }); return; }
      const started = clock();
      const run = startTradeBoard(input);
      const total = run.partners.length;
      // Another league's board goes at once; this league's stays up while the new one is read.
      setState((prev) => ({ key: resetKey, board: prev.key === resetKey ? prev.board : null, ms: prev.key === resetKey ? prev.ms : null, progress: { done: 0, total } }));
      for (let i = 0; i < total; i++) {
        run.runPartner(run.partners[i]);
        await tick();
        if (!live()) return;
        setState((prev) => (prev.key === resetKey ? { ...prev, progress: { done: i + 1, total } } : prev));
      }
      const board = run.result();
      if (!live()) return;
      setState({ key: resetKey, board, progress: null, ms: Math.round(clock() - started) });
    })();
    return () => { cancelled = true; };
  }, [input, resetKey]);

  // A league switch is known here before the effect has run: the old league's board is not handed back.
  if (state.key !== resetKey) return IDLE;
  return { board: state.board, progress: state.progress, ms: state.ms };
}
