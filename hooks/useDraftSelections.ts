"use client";
// ============================================================
// useDraftSelections — who was taken with each pick of a finished rookie
// draft, for grading a trade that held the pick (2026-12-19,
// lib/helpers/owners/pickSelections.ts).
// ============================================================
// A finished draft never changes, so a draft is read from Sleeper once per
// device (1 call, through the tab's Sleeper queue, 4 at a time) and its
// selections are kept in localStorage as [round, column, player] (about 1 KB
// a draft; Sleeper's own pick objects would be ~20 KB). Every screen that
// builds an owner book shares the one copy, so a trade reads the same grade
// on each. A draft that fails to read is left out (its picks stay priced as
// picks) and is asked for again on the next visit.
// ============================================================
import { useEffect, useSyncExternalStore } from "react";
import { sleeperApi } from "../lib/sleeperApi";
import { logger } from "../lib/logger";
import { withConcurrency } from "../lib/concurrency";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { isSelectionList, trimSelections, type DraftSelection, type DraftToRead } from "../lib/helpers/owners/pickSelections";

const log = logger("hooks/useDraftSelections");

export const DRAFT_SELECTIONS_KEY = "draftSelections_v1";
const FETCH_CONCURRENCY = 4;

type Selections = ReadonlyMap<string, readonly DraftSelection[]>;
const EMPTY: Selections = new Map();

let snapshot: Selections | null = null;
const listeners = new Set<() => void>();
const inFlight = new Set<string>();

function current(): Selections {
  if (!snapshot) {
    const stored = getLocalStorageItem<Record<string, unknown>>(DRAFT_SELECTIONS_KEY, {});
    const map = new Map<string, readonly DraftSelection[]>();
    for (const [draftId, list] of Object.entries(stored ?? {})) if (isSelectionList(list)) map.set(draftId, list);
    snapshot = map;
  }
  return snapshot;
}

function put(read: ReadonlyArray<readonly [string, DraftSelection[]]>): void {
  snapshot = new Map([...current(), ...read]);
  setLocalStorageItem(DRAFT_SELECTIONS_KEY, Object.fromEntries(snapshot));
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const getServerSnapshot = () => EMPTY;

/** Tests only: forget what is held in memory (localStorage is the test's to clear). */
export function resetDraftSelections(): void {
  snapshot = null;
  inFlight.clear();
}

/** Each draft's selections, by draft id: what the device holds at once, the rest as they are read. */
export function useDraftSelections(drafts: readonly DraftToRead[]): Selections {
  const selections = useSyncExternalStore(subscribe, current, getServerSnapshot);
  const key = [...new Set(drafts.map((d) => d.draftId))].sort().join(",");
  useEffect(() => {
    const missing = key.split(",").filter((id) => id && !current().has(id) && !inFlight.has(id));
    if (!missing.length) return;
    missing.forEach((id) => inFlight.add(id));
    const read: Array<readonly [string, DraftSelection[]]> = [];
    void withConcurrency(missing, async (draftId) => {
      try {
        read.push([draftId, trimSelections(await sleeperApi.getDraftPicksFresh(draftId))]);
      } catch (err) {
        log.warn("draft selections read failed", { draftId, err: String(err) });
      } finally {
        inFlight.delete(draftId);
      }
    }, FETCH_CONCURRENCY).then(() => { if (read.length) put(read); });
  }, [key]);
  return selections;
}
