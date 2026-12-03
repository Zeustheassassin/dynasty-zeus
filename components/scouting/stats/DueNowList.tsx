"use client";
// Scouting → Due now (lib/scouting/dueNow.ts; its own tab beside Chart Next
// since the site revamp's R16, before that under Analysis → Grading checks):
// every re-check that comes due on a date or once the data is there. Due and
// coming-up checks show in full; waiting checks show their progress; later and
// done ones fold away. Done marks save to scouting_due_marks (migration 106).

import { useState } from "react";
import Button from "../../ui/Button";
import { sortDue, type DueItem, type DueState } from "../../../lib/scouting/dueNow";

export type DueMarksState = "loading" | "ok" | "missing" | "failed";

interface Props {
  items: readonly DueItem[];
  /** The data checks are in (the plays have loaded). */
  dataReady: boolean;
  marksState: DueMarksState;
  /** Saves a done mark (value = a choice, or null); resolves to an error message, or null. */
  onMark: (key: string, cycle: string, value: string | null) => Promise<string | null>;
  /** Removes a done mark; resolves to an error message, or null. */
  onUnmark: (key: string, cycle: string) => Promise<string | null>;
  /** Tags and sub-routes still being checked against chance (Grading checks runs them in the background). */
  checking?: number;
}

/** Re-checks HANDOFF §23 names with no trigger the app can read: shown so they stay on the list. */
const NO_TRIGGER: readonly string[] = [
  "RB / WR blocking field time: re-check who it moves once more RB pass blocks and WR games are charted.",
  "TE route × coverage table: refit from WR's once WR charting has grown a lot.",
  "Game context: re-read the tests below as charting grows (OPPONENT_SP, WEATHER_ON), including PFF CC%'s own weather test.",
  "Sub-route × coverage and × slot / outside: eventually, after the sub-routes themselves.",
  "RB route tree and catch difficulty: graded once there's enough (months; a few hundred tagged targets).",
];

// Gold = needs doing (the R0 rules board); everything else on the card colour.
const STATE_STYLE: Record<DueState, string> = {
  due: "border-gold/50 bg-card",
  soon: "border-line-strong bg-card",
  waiting: "border-line bg-card",
  later: "border-line bg-card",
  watch: "border-line bg-card",
  done: "border-line bg-card",
};

function doneText(i: DueItem): string {
  if (!i.done) return "";
  const d = new Date(i.done.doneAt);
  const when = Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const choice = i.choices?.find((c) => c.value === i.done?.value)?.label;
  return [when && `done ${when}`, choice].filter(Boolean).join(" · ");
}

export default function DueNowList({ items, dataReady, marksState, onMark, onUnmark, checking = 0 }: Props) {
  const [pending, setPending] = useState<string | null>(null);
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const sorted = sortDue(items);
  const by = (s: DueState) => sorted.filter((i) => i.state === s);
  const due = by("due"), soon = by("soon"), waiting = by("waiting"), later = by("later"), watch = by("watch"), done = by("done");
  const canMark = marksState === "ok";

  async function run(i: DueItem, act: () => Promise<string | null>) {
    const id = `${i.key}|${i.cycle}`;
    setPending(id);
    const err = await act();
    setPending(null);
    setErrors((prev) => {
      const next = new Map(prev);
      if (err) next.set(id, err); else next.delete(id);
      return next;
    });
  }

  const actions = (i: DueItem) => {
    const id = `${i.key}|${i.cycle}`;
    const busy = pending === id;
    const off = !canMark || busy;
    const why = marksState === "missing" ? "Needs migration 106" : marksState === "loading" ? "Loading your marks…" : marksState === "failed" ? "Your marks didn't load" : undefined;
    if (i.state === "done") {
      return i.mark ? (
        <Button variant="ghost" size="sm" onClick={() => run(i, () => onUnmark(i.key, i.cycle))} disabled={off} title={why}>
          Undo
        </Button>
      ) : null;
    }
    if (i.mark === "choice") {
      return (i.choices ?? []).map((c) => (
        <Button key={c.value} variant="secondary" size="sm" onClick={() => run(i, () => onMark(i.key, i.cycle, c.value))} disabled={off} title={why}>
          {c.label}
        </Button>
      ));
    }
    if (i.mark === "done") {
      return (
        <Button variant={i.state === "due" ? "primary" : "secondary"} size="sm" onClick={() => run(i, () => onMark(i.key, i.cycle, null))} disabled={off} title={why}>
          Mark done
        </Button>
      );
    }
    return null;
  };

  const card = (i: DueItem) => {
    const id = `${i.key}|${i.cycle}`;
    const err = errors.get(id);
    return (
      <li key={id} className={`rounded-[12px] border px-4 py-3 ${STATE_STYLE[i.state]}`}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold text-ink">{i.title}</span>
          <span className={`text-[12px] ${i.state === "due" ? "font-semibold text-gold" : "text-ink-3"}`}>{i.when}</span>
          {i.state === "done" && <span className="text-[12px] text-good">{doneText(i)}</span>}
          <span className="ml-auto flex flex-wrap gap-1.5">{actions(i)}</span>
        </div>
        <p className="mt-1 text-ink-2">{i.detail}</p>
        {i.progress && <Progress p={i.progress} />}
        {i.note && <p className="mt-1 text-ink-3">{i.note}</p>}
        {err && <p className="mt-1 text-bad" role="alert">{err}</p>}
      </li>
    );
  };

  return (
    <section className="text-[13px]" aria-label="Due now">
      <h2 className="mb-1 text-[16px] font-semibold text-ink">Due now</h2>
      <p className="mb-3 max-w-3xl text-ink-3">
        Every re-check that comes due on a date (the scouting plan&apos;s checkpoints for the class being scouted) or once the
        data is there (HANDOFF §23). Due ones stay until marked done; data checks clear on their own when switched on. A
        tag or sub-route is listed only once it clears the full bar (better held out, in most folds, and past the chance
        check), so one here is worth switching on.
        {" "}<span className="text-ink-2">
          {due.length} due · {soon.length} coming up · {waiting.length} waiting on data
        </span>
      </p>
      {marksState === "missing" && (
        <p className="mb-3 rounded-[12px] border border-gold/50 bg-card px-4 py-2.5 text-ink-2">
          Mark done needs migration 106 (scouting_due_marks). Until it&apos;s applied, nothing can be marked and Chart Next keeps the slow-tape conferences hidden.
        </p>
      )}
      {marksState === "failed" && (
        <p className="mb-3 rounded-[12px] border border-bad/50 bg-card px-4 py-2.5 text-ink-2" role="alert">
          Your done marks didn&apos;t load, so marked checks may show as due. Reload the page to try again.
        </p>
      )}
      {!dataReady && <p className="mb-3 text-ink-3" role="status">Loading the plays for the data checks…</p>}
      {dataReady && checking > 0 && (
        <p className="mb-3 text-ink-3" aria-live="polite">
          Checking {checking} {checking === 1 ? "test" : "tests"} against chance… one that clears the bar will show here.
        </p>
      )}

      {due.length + soon.length > 0 && <ul className="mb-4 space-y-2">{[...due, ...soon].map(card)}</ul>}
      {due.length + soon.length === 0 && <p className="mb-4 text-ink-3">Nothing due or coming up in the next 30 days.</p>}

      {waiting.length > 0 && (
        <div className="mb-4">
          <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">Waiting on data</h3>
          <ul className="space-y-2">{waiting.map(card)}</ul>
        </div>
      )}
      {watch.length > 0 && <ul className="mb-4 space-y-2">{watch.map(card)}</ul>}

      {later.length > 0 && (
        <details className="mb-3">
          <summary className="cursor-pointer font-semibold text-ink-2 hover:text-white">Later ({later.length})</summary>
          <ul className="mt-2 space-y-2">{later.map(card)}</ul>
        </details>
      )}
      {done.length > 0 && (
        <details className="mb-3">
          <summary className="cursor-pointer font-semibold text-ink-2 hover:text-white">Done ({done.length})</summary>
          <ul className="mt-2 space-y-2">{done.map(card)}</ul>
        </details>
      )}
      <details>
        <summary className="cursor-pointer text-ink-3 hover:text-white">No trigger the app can read ({NO_TRIGGER.length})</summary>
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-3">
          {NO_TRIGGER.map((t) => <li key={t}>{t}</li>)}
        </ul>
      </details>
    </section>
  );
}

function Progress({ p }: { p: NonNullable<DueItem["progress"]> }) {
  const share = p.need > 0 ? Math.min(1, p.have / p.need) : 0;
  return (
    <div className="mt-1 flex items-center gap-2">
      <span className="inline-block h-1.5 w-24 rounded bg-selected" aria-hidden>
        <span className={`block h-1.5 rounded ${share >= 1 ? "bg-gold" : "bg-ink-3"}`} style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      <span className="tabular-nums text-ink-3">{p.have.toLocaleString()} / {p.need.toLocaleString()} {p.unit}</span>
    </div>
  );
}
