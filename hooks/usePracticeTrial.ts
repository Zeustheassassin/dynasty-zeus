"use client";
// ============================================================
// A trial of the advice, run in the page (practice draft plan P5, 2026-12-13).
// ============================================================
// The engine is lib/helpers/practiceTrial.ts: whole drafts played with nobody
// at the board, the user's seat by one rule at every pick. A trial of 50 rooms
// makes a few thousand forecasts, so it runs a slice at a time between
// repaints (the engine hands control back after every forecast) and can be
// stopped. Nothing is kept: the result lives in the page until the practice
// changes or the tab is left, and nothing is sent anywhere.
// ============================================================
import { useCallback, useEffect, useRef, useState } from "react";
import { SEAT_RULES, practiceTrial, type SeatRule, type TrialInput, type TrialProgress, type TrialRoom, type TrialTeam } from "../lib/helpers/practiceTrial";

/** How long one slice may run before the page gets a turn. */
const SLICE_MS = 40;

export interface PracticeTrialRun {
  /** What was played: a trial belongs to one setup of one practice (the caller's own string). */
  sig: string;
  status: "running" | "done" | "stopped";
  /** Rooms finished, of how many. */
  done: number;
  of: number;
  rooms: readonly TrialRoom[];
  rules: readonly SeatRule[];
  /** A replay: the team he really drafted, read on the same board (null: not a replay). */
  real: TrialTeam | null;
  replay: boolean;
  /** Milliseconds spent so far. */
  ms: number;
}

export interface PracticeTrialStart extends TrialInput {
  sig: string;
  real?: TrialTeam | null;
}

export interface UsePracticeTrialReturn {
  run: PracticeTrialRun | null;
  start: (input: PracticeTrialStart) => void;
  stop: () => void;
  clear: () => void;
}

export function usePracticeTrial(): UsePracticeTrialReturn {
  const [run, setRun] = useState<PracticeTrialRun | null>(null);
  // The trial under way: its generator and the timer of its next slice.
  const job = useRef<{ id: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const ids = useRef(0);

  const halt = useCallback(() => {
    if (job.current?.timer != null) clearTimeout(job.current.timer);
    job.current = null;
  }, []);
  // Leaving the board stops it.
  useEffect(() => halt, [halt]);

  const start = useCallback((input: PracticeTrialStart) => {
    halt();
    const id = ++ids.current;
    const rules = input.rules ?? SEAT_RULES;
    const gen = practiceTrial(input);
    const base = { sig: input.sig, rules, real: input.real ?? null, replay: !!input.draft.replay, of: input.seeds.length };
    const began = Date.now();
    let told = 0, last: TrialProgress = { done: 0, of: input.seeds.length, rooms: [] };
    setRun({ ...base, status: "running", done: 0, rooms: [], ms: 0 });
    const slice = () => {
      if (job.current?.id !== id) return;
      const t0 = Date.now();
      let finished: TrialRoom[] | null = null;
      try {
        while (Date.now() - t0 < SLICE_MS) {
          const step = gen.next();
          if (step.done) { finished = step.value; break; }
          last = step.value;
        }
      } catch {
        // A trial that can't go on stops with what it has.
        finished = [...last.rooms];
      }
      if (finished) {
        job.current = null;
        setRun({ ...base, status: "done", done: finished.length, rooms: finished, ms: Date.now() - began });
        return;
      }
      // The screen hears of it when a room finishes.
      if (last.done !== told) {
        told = last.done;
        setRun({ ...base, status: "running", done: last.done, rooms: [...last.rooms], ms: Date.now() - began });
      }
      job.current = { id, timer: setTimeout(slice, 0) };
    };
    job.current = { id, timer: setTimeout(slice, 0) };
  }, [halt]);

  const stop = useCallback(() => {
    halt();
    setRun((r) => (r && r.status === "running" ? { ...r, status: "stopped" } : r));
  }, [halt]);
  const clear = useCallback(() => { halt(); setRun(null); }, [halt]);

  return { run, start, stop, clear };
}
