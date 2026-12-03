"use client";
// Runs the Grading checks' chance checks (lib/scouting/gradingChecks.ts
// chanceJobs) in the background: one shuffle at a time, a few milliseconds per
// tick, so the page stays usable while a tag or sub-route is tested against
// chance. A finished result is saved in this browser under the job's
// signature, so it's only run again once the data behind it changes.
import { useEffect, useMemo, useState } from "react";
import type { ChanceJob } from "../../../lib/scouting/gradingChecks";
import type { ChanceResult, ChanceRun } from "../../../lib/scouting/tagCorrection";
import { getLocalStorageItem, setLocalStorageItem } from "../../../lib/hooks/useLocalStorage";
import { logger } from "../../../lib/logger";

const log = logger("useChanceChecks");

export const CHANCE_STORE_KEY = "gradingChanceChecks";
/** How long one tick may work before the page gets a turn (one shuffle always runs). */
const SLICE_MS = 12;

type Saved = Record<string, { signature: string; result: ChanceResult }>;

const isResult = (r: unknown): r is ChanceResult => {
  const x = r as Partial<ChanceResult> | null;
  return !!x && typeof x.p === "number" && typeof x.shuffles === "number" && typeof x.atLeast === "number"
    && typeof x.stoppedEarly === "boolean" && typeof x.passes === "boolean";
};

function readSaved(): Saved {
  const raw = getLocalStorageItem<unknown>(CHANCE_STORE_KEY, null);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Saved) : {};
}

export interface ChanceChecks {
  /** Finished checks, by job id (gradingChecks.ts chanceId). */
  results: ReadonlyMap<string, ChanceResult>;
  /** Jobs still to finish. */
  pending: number;
}

export function useChanceChecks(jobs: readonly ChanceJob[]): ChanceChecks {
  // What this browser already holds for these jobs.
  const saved = useMemo(() => {
    const store = readSaved();
    const out = new Map<string, ChanceResult>();
    for (const j of jobs) {
      const hit = store[j.id];
      if (hit && hit.signature === j.signature && isResult(hit.result)) out.set(j.id, hit.result);
    }
    return out;
  }, [jobs]);
  // This run's progress: its results, and how many jobs it has been through.
  const [ran, setRan] = useState<{ jobs: readonly ChanceJob[]; results: ReadonlyMap<string, ChanceResult>; finished: number } | null>(null);

  useEffect(() => {
    const todo = jobs.filter((j) => !saved.has(j.id));
    if (!todo.length) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const results = new Map<string, ChanceResult>();
    let i = 0;
    let run: ChanceRun | null = null;
    // A job that can't run (or throws) is finished without a result: its row
    // then reads as not checked, never as clearing the bar.
    const finish = (result: ChanceResult | null) => {
      const job = todo[i];
      if (result) {
        results.set(job.id, result);
        // Only the jobs on the page are kept, so the saved set can't grow.
        const store = readSaved();
        const next: Saved = {};
        for (const j of jobs) {
          const r = j.id === job.id ? { signature: job.signature, result } : store[j.id];
          if (r && (j.id === job.id || r.signature === j.signature)) next[j.id] = r;
        }
        setLocalStorageItem(CHANCE_STORE_KEY, next);
      }
      run = null;
      i++;
      setRan({ jobs, results: new Map(results), finished: i });
    };
    const tick = () => {
      if (stopped) return;
      const started = performance.now();
      do {
        try {
          run ??= todo[i].start();
          if (!run) finish(null);
          else if (run.step()) finish(run.result());
        } catch (err) {
          log.error("chance check failed", { job: todo[i]?.id, msg: err instanceof Error ? err.message : String(err) });
          finish(null);
        }
      } while (i < todo.length && performance.now() - started < SLICE_MS);
      if (i < todo.length) timer = setTimeout(tick, 0);
    };
    timer = setTimeout(tick, 0);
    return () => { stopped = true; clearTimeout(timer); };
  }, [jobs, saved]);

  return useMemo(() => {
    const mine = ran && ran.jobs === jobs ? ran : null;
    const results = new Map(saved);
    if (mine) for (const [id, r] of mine.results) results.set(id, r);
    return { results, pending: Math.max(0, jobs.length - saved.size - (mine?.finished ?? 0)) };
  }, [jobs, saved, ran]);
}
