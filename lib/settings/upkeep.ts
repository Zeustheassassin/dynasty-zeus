// ============================================================
// Upkeep: the chores the app needs from the user through the year (stage R17
// of the 2026-12-02 site revamp plan; the user's F-9, "one Upkeep list for
// yearly chores"). Pure.
// ============================================================
// Each chore is yearly (due on a month and day every year) or once (due on a
// date). A Done mark is kept per chore and year in the settings (upkeepDone,
// lib/settings/appSettings.ts), so marking this February's refit done leaves
// next February's open. A chore shows as:
//   due     its date has passed and it isn't marked done
//   soon    due within LEAD_DAYS
//   later   further off (a yearly chore whose last turn is done shows its next)
//   done    marked done for the turn on hand (once chores stay done)
// The weekly backup is not a chore here: it runs on its own (Windows task) and
// Upkeep shows its last run from backup_runs.
// ============================================================

export type ChoreWhen =
  | { kind: "yearly"; month: number; day: number }
  | { kind: "once"; date: string }
  /** No date: done when something has piled up (owner asks answered). */
  | { kind: "whenever"; note: string };

export interface Chore {
  id: string;
  title: string;
  when: ChoreWhen;
  /** What to do, in order. Commands are run from the repo folder. */
  steps: string[];
  /** Where it is written up (HANDOFF section or the file). */
  source: string;
}

export const LEAD_DAYS = 30;
/** Upkeep started 2026-12-03 (R17): a yearly chore's turns due before then were done (or not) outside the list, so
 *  they never show as due; its first turn on the list is the next one. */
export const UPKEEP_FROM = new Date(2026, 11, 1, 0).getTime();
const DAY = 86_400_000;

export const CHORES: readonly Chore[] = [
  {
    id: "vercel-cache",
    title: "Check the Vercel runtime cache bill",
    when: { kind: "once", date: "2026-12-17" },
    steps: [
      "Vercel → Usage → Runtime Cache: it became billable on December 10. Leave it on (turning it off makes every Sleeper read slower); just check the week's cost is pennies.",
    ],
    source: "HANDOFF §23 (Vercel runtime cache)",
  },
  {
    id: "fantasycalc-history",
    title: "Save December's FantasyCalc prices, then refit price timing",
    when: { kind: "yearly", month: 12, day: 30 },
    steps: [
      "npx jiti scripts/model/fetch-fantasycalc-history.ts --redraft --force --year=YYYY, with the year that is ending (about 15 minutes, 1 call a second). FantasyCalc may drop the year after January 1, so don't wait. Without --year, a run after 6 pm Central on December 31 saves into next year's folder.",
      "npx jiti scripts/model/fit-price-timing.ts, then commit lib/helpers/priceTiming/models/priceTiming.json.",
    ],
    source: "HANDOFF §23 (Trade Finder stage 27 / 27b)",
  },
  {
    id: "renewals",
    title: "Leagues renew in Sleeper: check each carried over",
    when: { kind: "yearly", month: 2, day: 15 },
    steps: [
      "As each league renews, it keeps its dues paid, payout rules, bylaws, LeagueSafe link, stances, owner asks, Direction calls and history (the league chain). Only its trade block is cleared, as Sleeper clears its own.",
      "A league still marked waiting in the sidebar hasn't renewed yet. One set to Leaving on League check drops out from March if it never renews.",
    ],
    source: "HANDOFF R4 (the league chain)",
  },
  {
    id: "model-refit",
    title: "February refit of the projection model",
    when: { kind: "yearly", month: 2, day: 20 },
    steps: [
      "Copy the finished season's nfl_play_callers rows into PLAY_CALLER_SEED and rerun fetch-weather-history.",
      "With FantasyCalc's new year on file: fetch-keeptradecut-history.ts --force (two hours, run alone).",
      "fit-player-layer.ts, availability-backtest.ts, then fit-ranges.ts; fit-team-layer.ts with the new season added.",
      "Work through the \"watch at the February refit\" items in HANDOFF §23 (rookie pick lines, RB lines, the activation list).",
    ],
    source: "HANDOFF §23 (prediction model)",
  },
  {
    id: "te-line-tests",
    title: "Run the TE line-grade tests",
    when: { kind: "once", date: "2027-02-20" },
    steps: ["The TE blocking / coverage season grades wait on a held-out test once a full season is charted (line season grades plan)."],
    source: "HANDOFF §23 (line season grades)",
  },
  {
    id: "grades-refit-march",
    title: "Refit owner and league grades (December to February on record)",
    when: { kind: "once", date: "2027-03-15" },
    steps: [
      "npx jiti scripts/model/fetch-finder-data.ts --db-only",
      "npx jiti scripts/model/fit-grades.ts, look at the spread, then commit lib/helpers/owners/models/grades.json.",
    ],
    source: "HANDOFF R7 (Grades v2)",
  },
  {
    id: "post-draft",
    title: "After the NFL draft: apply the class's picks",
    when: { kind: "yearly", month: 5, day: 5 },
    steps: [
      "Scouting → Post-Draft: apply the new class's picks, so the rookie model, the Rookie Big Board and next year's NFL report card read them.",
      "npx jiti scripts/model/fetch-keeptradecut-history.ts --relist, then npx jiti scripts/model/build-ktc-ids.ts --write and commit lib/helpers/outsideCalcs/ktcIds.json, so the new rookies and the next pick class go into the KeepTradeCut link.",
    ],
    source: "HANDOFF §11 (NFL report card), §10 (the offer as the other owner sees it)",
  },
  {
    id: "grades-refit-may",
    title: "Refit owner and league grades (the rest of the year)",
    when: { kind: "once", date: "2027-05-15" },
    steps: [
      "npx jiti scripts/model/fetch-finder-data.ts --db-only",
      "npx jiti scripts/model/fit-grades.ts, then commit lib/helpers/owners/models/grades.json.",
    ],
    source: "HANDOFF R7 (Grades v2)",
  },
  {
    id: "dues",
    title: "Before the season: mark this year's dues",
    when: { kind: "yearly", month: 8, day: 15 },
    steps: ["Management → My money and Commissioner: mark what's paid for the new season, and enter any new payout rules."],
    source: "HANDOFF R11 (Management money)",
  },
  {
    id: "asks-lift",
    title: "Measure the owner-asks lift",
    when: { kind: "whenever", note: "once about 50 offers built on an owner's ask have been answered" },
    steps: ["An ask lifts an offer's chance ×1.5 today, a guess. With ~50 answers on file, check how often those offers got a yes and set the lift from that."],
    source: "HANDOFF R8 (owner asks)",
  },
];

export type ChoreState = "due" | "soon" | "later" | "done" | "waiting";

export interface ChoreStatus {
  chore: Chore;
  /** The Done mark this turn of the chore is kept under. */
  key: string;
  state: ChoreState;
  /** When this turn is due (ms), null for a "whenever" chore. */
  dueAt: number | null;
  /** When this turn was marked done (ISO), if it was. */
  doneAt: string | null;
  /** A done yearly chore: when the next turn is due. */
  nextAt: number | null;
}

/** A yearly chore's date in a year: noon local time, so a time zone never moves it a day. */
function yearlyDate(month: number, day: number, year: number): number {
  return new Date(year, month - 1, day, 12).getTime();
}

function onceDate(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, 12).getTime();
}

/** Where a chore stands at `now`. A yearly chore's turn on hand is the latest one due within LEAD_DAYS. */
export function choreStatus(chore: Chore, done: Readonly<Record<string, string>>, now: number): ChoreStatus {
  const w = chore.when;
  if (w.kind === "whenever") {
    const key = chore.id;
    const doneAt = done[key] ?? null;
    return { chore, key, state: doneAt ? "done" : "waiting", dueAt: null, doneAt, nextAt: null };
  }
  if (w.kind === "once") {
    const key = chore.id;
    const dueAt = onceDate(w.date);
    const doneAt = done[key] ?? null;
    return { chore, key, state: doneAt ? "done" : stateFor(dueAt, now), dueAt, doneAt, nextAt: null };
  }
  const thisYear = new Date(now).getFullYear();
  let year = thisYear + 1;
  while (yearlyDate(w.month, w.day, year) > now + LEAD_DAYS * DAY) year--;
  while (yearlyDate(w.month, w.day, year) < UPKEEP_FROM) year++;
  const dueAt = yearlyDate(w.month, w.day, year);
  const key = `${chore.id}:${year}`;
  const doneAt = done[key] ?? null;
  if (doneAt) return { chore, key, state: "done", dueAt, doneAt, nextAt: yearlyDate(w.month, w.day, year + 1) };
  return { chore, key, state: stateFor(dueAt, now), dueAt, doneAt: null, nextAt: null };
}

function stateFor(dueAt: number, now: number): ChoreState {
  if (dueAt <= now) return "due";
  return dueAt - now <= LEAD_DAYS * DAY ? "soon" : "later";
}

const STATE_ORDER: Record<ChoreState, number> = { due: 0, soon: 1, later: 2, waiting: 3, done: 4 };

/** Every chore's status, due first, then soonest; done ones last. Once chores done over 60 days ago drop off. */
export function upkeepList(done: Readonly<Record<string, string>>, now: number, chores: readonly Chore[] = CHORES): ChoreStatus[] {
  return chores
    .map((c) => choreStatus(c, done, now))
    .filter((s) => !(s.chore.when.kind === "once" && s.doneAt && now - Date.parse(s.doneAt) > 60 * DAY))
    .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || whenOf(a) - whenOf(b));
}

/** What a chore sorts by inside its group: its date, or for a done yearly one the next turn's. */
function whenOf(s: ChoreStatus): number {
  return (s.state === "done" ? s.nextAt ?? s.dueAt : s.dueAt) ?? Number.MAX_SAFE_INTEGER;
}

/** How many chores need doing now (due) — Upkeep's count. */
export function choresDue(done: Readonly<Record<string, string>>, now: number): number {
  return CHORES.filter((c) => choreStatus(c, done, now).state === "due").length;
}

/** The weekly backup is late after this many days without one. */
export const BACKUP_LATE_DAYS = 9;
