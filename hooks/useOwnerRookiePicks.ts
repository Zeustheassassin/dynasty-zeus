"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { sleeperApi } from "../lib/sleeperApi";
import { logger } from "../lib/logger";
import { withConcurrency } from "../lib/concurrency";
import { draftRounds, draftStage, type ListedDraft } from "../lib/helpers/myDrafts";
import { ROOKIE_DRAFT_MAX_ROUNDS } from "../lib/helpers/season";
import type { OtherDraft } from "../lib/helpers/draftPrediction";
import type { SleeperDraftPick } from "../lib/types";

const log = logger("hooks/useOwnerRookiePicks");

/** How often the Live Draft Board re-reads the managers' other drafts while it's open and the
 *  browser tab is visible. Slow drafts move a few picks an hour; each check is 1 call per manager
 *  plus 1 per draft with a new pick since the last read. */
export const OWNER_PICKS_POLL_MS = 10 * 60_000;
const FETCH_CONCURRENCY = 4;

interface HeldDraft {
  /** The draft's stage and last pick time when its picks were read: re-read only when it moves. */
  key: string;
  picks: SleeperDraftPick[];
}

// Held for the page's life, outside React (like All My Drafts): switching leagues or tabs and
// coming back doesn't read a finished draft again, and a manager in two of the user's leagues
// shares his drafts between them.
const held = new Map<string, HeldDraft>();

/** Tests only: forget every held draft. */
export function resetOwnerPicksCache(): void {
  held.clear();
}

const draftKey = (d: Pick<ListedDraft, "status" | "last_picked">): string =>
  `${draftStage(d.status)}|${Number(d.last_picked) || ""}`;

/** A manager's draft that can tell us something: a rookie-length draft that has started, not the
 *  one being predicted. (Whether its picks are rookies is checked on the picks: isRookiePicks.) */
export function isOtherRookieDraft(d: ListedDraft, excludeDraftId: string | null): boolean {
  if (!d?.draft_id || (excludeDraftId && d.draft_id === excludeDraftId)) return false;
  const rounds = draftRounds(d);
  if (rounds == null || rounds > ROOKIE_DRAFT_MAX_ROUNDS) return false;
  return draftStage(d.status) !== "pre";
}

export interface OwnerPicksCheck {
  /** Every distinct draft read for these managers (the last good read of each). */
  drafts: OtherDraft[];
  /** Managers whose draft list Sleeper didn't give this check. */
  failedOwners: number;
  /** Drafts whose picks couldn't be read this check (tried again next time). */
  failedDrafts: number;
  /** Drafts read this check (1 Sleeper call each). */
  read: number;
  checkedAt: number;
}

/**
 * One check: each manager's draft list for the season (1 call each, straight from Sleeper), then
 * the picks of every rookie draft among them that changed since it was last read (1 call each).
 * A manager whose list fails is skipped this time; the rest still count.
 */
export async function checkOwnerPicks(
  ownerIds: readonly string[],
  season: string,
  excludeDraftId: string | null,
  now: () => number = Date.now,
): Promise<OwnerPicksCheck> {
  const lists = new Map<string, ListedDraft>();
  let failedOwners = 0;
  await withConcurrency([...new Set(ownerIds)], async (ownerId) => {
    try {
      const listed = await sleeperApi.getUserDrafts(ownerId, season);
      for (const d of Array.isArray(listed) ? (listed as ListedDraft[]) : []) {
        if (isOtherRookieDraft(d, excludeDraftId)) lists.set(d.draft_id, d);
      }
    } catch (err) {
      failedOwners++;
      log.warn("manager's draft list failed", { err: String(err) });
    }
  }, FETCH_CONCURRENCY);
  const toRead = [...lists.values()].filter((d) => held.get(d.draft_id)?.key !== draftKey(d));
  let failedDrafts = 0;
  await withConcurrency(toRead, async (d) => {
    try {
      const picks = await sleeperApi.getDraftPicksFresh(d.draft_id);
      held.set(d.draft_id, { key: draftKey(d), picks: Array.isArray(picks) ? picks : [] });
    } catch (err) {
      failedDrafts++;
      log.warn("other draft's picks failed", { draftId: d.draft_id, err: String(err) });
    }
  }, FETCH_CONCURRENCY);
  const drafts: OtherDraft[] = [];
  for (const d of lists.values()) {
    const h = held.get(d.draft_id);
    if (h) drafts.push({ draftId: d.draft_id, complete: draftStage(d.status) === "done", picks: h.picks });
  }
  return { drafts, failedOwners, failedDrafts, read: toRead.length, checkedAt: now() };
}

export interface UseOwnerRookiePicksReturn {
  check: OwnerPicksCheck | null;
  loading: boolean;
  /** The last check couldn't read any manager's drafts (what was read before stays). */
  error: string | null;
  retry: () => void;
}

/**
 * The drafting league's other managers' rookie drafts this class, for the Live Draft Board's
 * predictions (lib/helpers/draftPrediction.ts). Checks once when `enabled` turns on (or the
 * managers / season / draft change) and then every OWNER_PICKS_POLL_MS while the browser tab is
 * visible. First open of a league: 1 call per manager + 1 per draft of theirs (finished ones are
 * held for the page's life, so another league sharing managers costs less).
 */
export function useOwnerRookiePicks(
  ownerIds: readonly string[],
  season: string | null,
  excludeDraftId: string | null,
  enabled: boolean,
): UseOwnerRookiePicksReturn {
  const ownerKey = [...new Set(ownerIds.filter(Boolean))].sort().join(",");
  const key = `${ownerKey}|${season ?? ""}|${excludeDraftId ?? ""}`;
  const [state, setState] = useState<{ key: string; check: OwnerPicksCheck | null; error: string | null }>({ key: "", check: null, error: null });
  const runRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled || !season || !ownerKey || typeof document === "undefined") return;
    const owners = ownerKey.split(",");
    let cancelled = false;
    let running = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = async (): Promise<void> => {
      if (running) return;
      running = true;
      try {
        const check = await checkOwnerPicks(owners, season, excludeDraftId);
        if (cancelled) return;
        const none = check.failedOwners >= owners.length;
        setState({ key, check, error: none ? "Sleeper didn't answer for the other managers' drafts." : null });
      } catch (err) {
        log.warn("owner picks check failed", { err: String(err) });
        if (!cancelled) setState((s) => ({ key, check: s.key === key ? s.check : null, error: "Sleeper didn't answer for the other managers' drafts." }));
      } finally {
        running = false;
      }
    };
    runRef.current = () => { void run(); };
    const start = () => { if (timer === null) timer = setInterval(() => { void run(); }, OWNER_PICKS_POLL_MS); };
    const stop = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
    const onVisibility = () => { if (document.visibilityState === "visible") { void run(); start(); } else stop(); };
    if (document.visibilityState === "visible") { void run(); start(); }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      runRef.current = null;
    };
  }, [enabled, season, ownerKey, excludeDraftId, key]);

  const retry = useCallback(() => { runRef.current?.(); }, []);
  const current = state.key === key;
  const check = current ? state.check : null;
  const error = current ? state.error : null;
  // Loading = the first check for these managers hasn't come back (a later poll keeps what's shown).
  const loading = enabled && !!season && !!ownerKey && check == null && error == null;
  return { check, loading, error, retry };
}
