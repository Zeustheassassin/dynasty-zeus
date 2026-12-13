// ============================================================
// On-the-clock push alerts (stage R14b of the 2026-12-02 site revamp plan). Pure.
// ============================================================
// The user (A-5): push for "on the clock, in draft season", to the iPhone
// home-screen app (U-9). The cron (app/api/cron/draft-clock) reads each
// subscribed account's drafts every 5 minutes, builds each draft's row
// (lib/helpers/myDrafts.ts myDraftRow) and sends what this returns. Each
// alert has a ref that push_sent keeps, so it goes out once:
//
//   draft_clock        the user's pick is on the clock (one per pick)
//   draft_clock_late   under an hour left on a pick clock of 3 hours or more
//                      (slow drafts autopick when the clock runs out)
// ============================================================

import { clockText, isPracticeDraftId, type MyDraftRow } from "./myDrafts";

/** Where an alert opens: the Draft screen's All My Drafts. `via=alert` lets it open there on a new visit too (a new
 *  visit otherwise always opens on Home: app/hooks/useHubRouting.ts). */
export const DRAFT_ALERT_URL = "/?page=draft&tab=all-drafts&via=alert";

/** The reminder goes out with this little time left… */
export const LATE_REMINDER_MS = 60 * 60 * 1000;
/** …on a pick clock at least this long (a short clock has no time for two alerts). */
export const LATE_REMINDER_MIN_TIMER_S = 3 * 60 * 60;

export type DraftPushKind = "draft_clock" | "draft_clock_late";

export interface DraftPush {
  kind: DraftPushKind;
  /** `<draft id>:<pick no>`: with the kind, what makes the alert one of a kind. */
  ref: string;
  title: string;
  body: string;
  url: string;
  /** One notification per draft on the lock screen: a newer one replaces it. */
  tag: string;
}

/** The time left on the pick clock, or null when the draft doesn't say. */
export function clockLeftMs(row: Pick<MyDraftRow, "onClockSince" | "pickTimerS">, now: number): number | null {
  if (row.onClockSince == null || !row.pickTimerS) return null;
  return row.onClockSince + row.pickTimerS * 1000 - now;
}

/** The alerts one draft's row calls for now: none unless the user is on the clock. */
export function draftClockPushes(row: MyDraftRow, now: number): DraftPush[] {
  // A practice (P4) is never pushed: it lives in one browser, and the cron reads only Sleeper's drafts anyway.
  if (row.group !== "clock" || !row.current || row.practice || isPracticeDraftId(row.draftId)) return [];
  const ref = `${row.draftId}:${row.current.pickNo}`;
  const tag = `clock-${row.draftId}`;
  const left = clockLeftMs(row, now);
  const leftText = left != null && left > 0 ? ` · ${clockText(left)} left` : "";
  const more = row.mine.length > 1 ? ` (${row.mine.length} picks left in this draft)` : "";
  const out: DraftPush[] = [{
    kind: "draft_clock",
    ref,
    title: `On the clock: ${row.leagueName}`,
    body: `${row.kind === "startup" ? "Startup pick" : "Pick"} ${row.current.slot}${leftText}${more}`,
    url: DRAFT_ALERT_URL,
    tag,
  }];
  if (left != null && left > 0 && left <= LATE_REMINDER_MS && (row.pickTimerS ?? 0) >= LATE_REMINDER_MIN_TIMER_S) {
    out.push({
      kind: "draft_clock_late",
      ref,
      title: `Under an hour left: ${row.leagueName}`,
      body: `Pick ${row.current.slot} · ${clockText(left)} left before the clock runs out`,
      url: DRAFT_ALERT_URL,
      tag,
    });
  }
  return out;
}
