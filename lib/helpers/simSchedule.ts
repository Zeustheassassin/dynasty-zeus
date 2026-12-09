// ============================================================
// When a league's season sim is due (site revamp R6, 2026-12-02)
// ============================================================
// The sims run on their own (the user's L-11: "in season daily and after
// trades; offseason weekly or whenever a trade happens in that league"):
//   - In season (a regular-season week under way): once a day, after the
//     daily mark (09:00 UTC, early morning in the US, past Monday night's
//     game and the overnight stat fixes).
//   - Otherwise: once a week, after Tuesday's mark (09:00 UTC).
//   - Either way, again as soon as a trade in the league completes after the
//     league's last run.
//   - In season, again when an account of the league changed its Consensus |
//     Model pick after the league's last run (2026-12-09: the saved odds are
//     run on the account's pick, lib/server/projectionPicks.ts).
// The hourly cron (app/api/cron/simulation-history) and the app's catch-up
// call (POST /api/sims/run) both ask isSimDue. Pure; tested in
// __tests__/lib/helpers/simSchedule.test.ts.
// ============================================================

/** Hour (UTC) of the daily and weekly marks. */
export const SIM_MARK_UTC_HOUR = 9;
/** Day of the week (UTC, 0 = Sunday) of the offseason's weekly mark. */
export const SIM_WEEKLY_MARK_DAY = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The newest mark at or before `now`: today's 09:00 UTC (or yesterday's, before it) in season; the newest
 *  Tuesday 09:00 UTC otherwise. A league last run before it is due. */
export function lastSimMark(now: number, inSeason: boolean): number {
  const d = new Date(now);
  let mark = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), SIM_MARK_UTC_HOUR);
  if (mark > now) mark -= DAY_MS;
  if (inSeason) return mark;
  const daysBack = (new Date(mark).getUTCDay() - SIM_WEEKLY_MARK_DAY + 7) % 7;
  return mark - daysBack * DAY_MS;
}

export type SimDueReason = "never" | "schedule" | "trade" | "source";

/**
 * Why a league's sim should run now, or null when it is up to date.
 * `lastRunAt`: when the account's saved odds for the league were computed (null: never).
 * `lastTradeAt`: when the newest completed trade in the league completed (null: none known).
 * `sourceAt`: when an account of the league last changed its Consensus | Model pick (null or absent: never, or
 * outside the regular season, when every run reads the model's next-season save).
 */
export function simDueReason(input: { lastRunAt: number | null; lastTradeAt: number | null; mark: number; sourceAt?: number | null }): SimDueReason | null {
  const { lastRunAt, lastTradeAt, mark, sourceAt } = input;
  if (lastRunAt == null || !Number.isFinite(lastRunAt)) return "never";
  if (lastTradeAt != null && lastTradeAt > lastRunAt) return "trade";
  if (sourceAt != null && sourceAt > lastRunAt) return "source";
  if (lastRunAt < mark) return "schedule";
  return null;
}

/** The fields of a Sleeper transaction the trade check reads. */
export interface TradeTimeSource {
  type?: string | null;
  status?: string | null;
  status_updated?: number | null;
  created?: number | null;
}

/** When the newest completed trade among `txs` completed (Sleeper's status_updated, else created), or null. */
export function lastTradeTime(txs: readonly TradeTimeSource[] | null | undefined): number | null {
  let newest: number | null = null;
  for (const tx of txs ?? []) {
    if (tx?.type !== "trade" || tx.status !== "complete") continue;
    const at = Number(tx.status_updated ?? tx.created ?? 0);
    if (Number.isFinite(at) && at > 0 && (newest == null || at > newest)) newest = at;
  }
  return newest;
}

/** Whether the sims run on the daily schedule: a regular-season week is under way (Sleeper's state). */
export function simInSeason(nflState: { season_type?: string | null; week?: number | string | null } | null | undefined): boolean {
  return nflState?.season_type === "regular" && Number(nflState?.week ?? 0) > 0;
}

/** How old saved odds may be before the app shows their age as stale: past the next run that should have
 *  replaced them, with a few hours' slack for the hourly cron. */
export function simStaleAfterMs(inSeason: boolean): number {
  return inSeason ? 30 * 60 * 60 * 1000 : 8 * DAY_MS;
}

/** How long ago a sim ran, short: "just now", "40 min ago", "5h ago", "3d ago". */
export function simAgeLabel(at: number, now: number): string {
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 2) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** The schedule in a few words, for the notes beside saved odds. */
export function simScheduleText(inSeason: boolean): string {
  // After a trade: the app's catch-up checks Sleeper every 30 minutes while it is open; otherwise the hourly cron sees
  // the trade once the transactions cron has (every 2 hours August to February, every 6 the rest of the year).
  return inSeason
    ? "Sims run on their own every morning, and again after a trade in the league: within 30 minutes while the app is open, within about 3 hours otherwise."
    : "Sims run on their own every Tuesday, and again after a trade in the league: within 30 minutes while the app is open, within a few hours otherwise. Off season every player is read from your projection model's next-season lines; with none saved the sims don't run and the last odds stay.";
}
