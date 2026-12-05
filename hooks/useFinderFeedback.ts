"use client";
// ============================================================
// useFinderFeedback — saves what the user picks from a Finder card's
// "Makes no sense" menu (lib/helpers/generator/noSense.ts) to
// finder_feedback (migration 133).
// ============================================================
// An answer is the whole point of the menu, so none is dropped: each goes
// on a list kept on the device first, and comes off only once the server
// has it. Before migration 133 has been run, or offline, the list simply
// grows (to FEEDBACK_QUEUE_MAX, oldest dropped) and is sent the next time
// the Trade screen opens. A row's id is made here, so sending it twice is
// the same row.
// ============================================================
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { cleanAnswers, type FeedbackEntry, type FeedbackSnapshot, type NoSenseAnswer } from "../lib/helpers/generator/noSense";

const log = logger("hooks/useFinderFeedback");

export const FEEDBACK_QUEUE_KEY = "finderFeedbackQueue_v1";
/** The most answers kept on a device while they can't be saved. */
export const FEEDBACK_QUEUE_MAX = 1500;
const BATCH = 100;

export interface FeedbackRow {
  id: string;
  league_id: string;
  partner_roster_id: number;
  offer_key: string;
  reasons: NoSenseAnswer[];
  offer: FeedbackSnapshot;
  created_at: string;
}

const readQueue = (): FeedbackRow[] => getLocalStorageItem<FeedbackRow[]>(FEEDBACK_QUEUE_KEY, []);

/** An answer as the row it is saved as (null: nothing in it worth saving). */
export function feedbackRow(entry: FeedbackEntry, id: string, at: number = Date.now()): FeedbackRow | null {
  const reasons = cleanAnswers(entry.answers);
  if (reasons.length === 0) return null;
  return {
    id, league_id: String(entry.leagueId), partner_roster_id: Number(entry.partnerRosterId), offer_key: entry.key,
    reasons, offer: entry.offer, created_at: new Date(at).toISOString(),
  };
}

export interface FinderFeedback {
  /** Keeps the answer and sends it. */
  save: (entry: FeedbackEntry) => void;
  /** Answers on this device the server doesn't have yet. */
  waiting: number;
  /** The last send failed (the table isn't there yet, or the device is offline). */
  stuck: boolean;
}

export function useFinderFeedback(uid: string | null): FinderFeedback {
  const [waiting, setWaiting] = useState<number>(() => readQueue().length);
  const [stuck, setStuck] = useState(false);
  const sending = useRef(false);
  const again = useRef(false);

  const flush = useCallback(async (): Promise<void> => {
    if (!uid) return;
    if (sending.current) { again.current = true; return; }
    const queue = readQueue();
    if (queue.length === 0) return;
    sending.current = true;
    const sent = new Set<string>();
    let failed = false;
    try {
      for (let i = 0; i < queue.length; i += BATCH) {
        const batch = queue.slice(i, i + BATCH);
        const { error } = await supabase.from("finder_feedback").upsert(batch.map((r) => ({ ...r, user_id: uid })), { onConflict: "id" });
        if (error) { failed = true; log.error("finder feedback save failed", { err: error.message, rows: batch.length }); break; }
        for (const r of batch) sent.add(r.id);
      }
    } catch (err) {
      failed = true;
      log.error("finder feedback save failed", { err: String(err) });
    } finally {
      // Answers picked while this ran are still on the list.
      const left = readQueue().filter((r) => !sent.has(r.id));
      setLocalStorageItem(FEEDBACK_QUEUE_KEY, left);
      setWaiting(left.length);
      setStuck(failed);
      sending.current = false;
      const rerun = again.current && !failed;
      again.current = false;
      if (rerun) void flush();
    }
  }, [uid]);

  // What an earlier visit couldn't save goes out when the screen opens.
  useEffect(() => { void flush(); }, [flush]);

  const save = useCallback((entry: FeedbackEntry) => {
    const row = feedbackRow(entry, crypto.randomUUID());
    if (!row) return;
    const queue = [...readQueue(), row].slice(-FEEDBACK_QUEUE_MAX);
    setLocalStorageItem(FEEDBACK_QUEUE_KEY, queue);
    setWaiting(queue.length);
    void flush();
  }, [flush]);

  return { save, waiting, stuck };
}
