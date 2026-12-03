"use client";
// Home's "Needs doing" (site revamp R13, the R0 Home board): the whole To-Do list, soonest deadline
// first, a Done box on each row and one button. A row ticked here stays on show, struck through,
// until Home is left, so a slip can be unticked. The counts above the rows open the To-Do tabs.
import { useMemo, useState } from "react";
import {
  ACTION_KIND_LABEL,
  DOT_KINDS,
  sleeperLeagueUrl,
  splitActionsByState,
  TODO_SECTION_LABEL,
  TODO_SECTION_OF,
  TODO_SECTIONS,
  type ActionItem,
  type DoneRecord,
  type TodoSection,
} from "../../lib/helpers/actionQueue";
import type { TodoDoneMark } from "../../app/hooks/useTodoDone";
import { formatDayTime } from "../../lib/helpers/formatting";
import { buttonClass } from "../ui/Button";
import { CrownIcon } from "../shell/icons";

/** Rows shown on Home; the rest are on the To-Do screen. */
export const NEEDS_DOING_ROWS = 8;
const SOON_MS = 24 * 3_600_000;
const GOLD_SECTIONS = new Set(DOT_KINDS.map((k) => TODO_SECTION_OF[k]));

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export default function NeedsDoing({
  items, done, now, loading, commissionerOf, onMarkDone, onUndoDone, onOpenTodo, onOpen,
}: {
  /** The whole To-Do list (hooks/useTodoList.ts), most urgent first. */
  items: readonly ActionItem[];
  done: Record<string, DoneRecord>;
  now: number;
  loading: boolean;
  /** Leagues the user runs (a crown on their rows). */
  commissionerOf: (leagueId: string) => boolean;
  onMarkDone: (marks: TodoDoneMark[]) => void;
  onUndoDone: (key: string) => void;
  onOpenTodo: (section: TodoSection) => void;
  /** The row's button for a chore done in the app (an offer, dues, a player to shop). */
  onOpen: (item: ActionItem) => void;
}) {
  const { visible, hidden } = useMemo(() => splitActionsByState([...items], done, now), [items, done, now]);
  // Ticked on this visit to Home: kept on show, struck through, so a slip can be undone.
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());

  const counts = useMemo(() => {
    const out = new Map<TodoSection, number>();
    for (const v of visible) out.set(TODO_SECTION_OF[v.item.kind], (out.get(TODO_SECTION_OF[v.item.kind]) ?? 0) + 1);
    return TODO_SECTIONS.filter((s) => (out.get(s) ?? 0) > 0).map((s) => ({ section: s, count: out.get(s) ?? 0 }));
  }, [visible]);

  const rows = useMemo(() => {
    const open = visible.slice(0, NEEDS_DOING_ROWS).map((v) => ({ item: v.item, stillShowing: v.state === "stillShowing", isDone: false }));
    const struck = hidden.filter((item) => ticked.has(item.key)).map((item) => ({ item, stillShowing: false, isDone: true }));
    return [...open, ...struck];
  }, [visible, hidden, ticked]);

  const toggle = (item: ActionItem, isDone: boolean, stillShowing: boolean) => {
    if (isDone) {
      onUndoDone(item.key);
      setTicked((prev) => { const next = new Set(prev); next.delete(item.key); return next; });
    } else {
      onMarkDone([{ key: item.key, final: stillShowing }]);
      setTicked((prev) => new Set(prev).add(item.key));
    }
  };

  return (
    <section aria-label="Needs doing" className="rounded-[14px] border border-line bg-card">
      <div className="flex min-h-14 flex-wrap items-center gap-x-2.5 gap-y-2 px-5 py-3">
        <h2 className="text-[16px] font-semibold">Needs doing</h2>
        <span className={`h-[22px] min-w-[22px] rounded-full px-[7px] text-center font-display text-[14px] font-bold leading-[22px] ${visible.length > 0 ? "bg-gold text-ground" : "bg-selected text-ink-2"}`}>
          {visible.length}
        </span>
        <span className="flex-1" />
        <span className="text-[12px] text-ink-3">Soonest deadline first</span>
      </div>

      {counts.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-5 pb-3" aria-label="By To-Do tab">
          {counts.map(({ section, count }) => (
            <button
              key={section}
              type="button"
              onClick={() => onOpenTodo(section)}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line-strong px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink-3 hover:text-white"
            >
              {TODO_SECTION_LABEL[section]}
              <span className={`font-display text-[14px] font-bold ${GOLD_SECTIONS.has(section) ? "text-gold" : "text-ink"}`}>{count}</span>
            </button>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="border-t border-line px-5 py-6 text-[14px] text-ink-3">
          {loading ? "Loading your leagues…" : "Nothing needs doing right now."}
        </p>
      ) : (
        <ul>
          {rows.map(({ item, stillShowing, isDone }) => {
            const soon = item.deadline != null && item.deadline - now < SOON_MS;
            const inSleeper = !item.screen && item.kind !== "sellWindow";
            return (
              <li key={item.key} className="flex min-h-16 items-center gap-3.5 border-t border-line px-5 py-2.5">
                <button
                  type="button"
                  onClick={() => toggle(item, isDone, stillShowing)}
                  aria-pressed={isDone}
                  aria-label={isDone ? `Not done: ${item.title}` : `Done: ${item.title}`}
                  className={`grid size-6 shrink-0 place-items-center rounded-lg border-[1.5px] ${isDone ? "border-gold bg-gold text-ground" : "border-line-strong text-transparent hover:border-ink-3"}`}
                >
                  <CheckIcon />
                </button>
                <div className="min-w-0 flex-1">
                  <div className={`text-[14px] font-medium ${isDone ? "text-ink-3 line-through" : ""}`}>{item.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-3">
                    <span>{ACTION_KIND_LABEL[item.kind]} · {item.leagueName}</span>
                    {commissionerOf(item.leagueId) && (
                      <span className="text-gold" role="img" aria-label="You are commissioner" title="You are commissioner"><CrownIcon size={13} /></span>
                    )}
                  </div>
                  {item.detail && <div className="text-[12px] text-ink-3">{item.detail}</div>}
                  {stillShowing && (
                    <div className="mt-0.5 text-[12px] font-semibold text-gold">Still showing in Sleeper: tick it again to hide it this week.</div>
                  )}
                </div>
                {item.deadline != null && (
                  <span className={`hidden min-w-[104px] whitespace-nowrap text-right text-[12px] sm:block ${soon ? "font-semibold text-gold" : "text-ink-2"}`}>
                    {item.deadlineLabel ? `${item.deadlineLabel} ` : ""}{formatDayTime(item.deadline)}
                  </span>
                )}
                {inSleeper ? (
                  <a href={sleeperLeagueUrl(item.leagueId)} target="_blank" rel="noopener noreferrer" className={`${buttonClass("secondary", "sm")} shrink-0`}>
                    Open in Sleeper<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : (
                  <button type="button" onClick={() => onOpen(item)} className={`${buttonClass("secondary", "sm")} shrink-0`}>
                    {item.screen === "TRADE_HISTORY" ? "Review" : "Open"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {visible.length > NEEDS_DOING_ROWS && (
        <div className="border-t border-line px-5 py-3">
          <button type="button" onClick={() => onOpenTodo(TODO_SECTION_OF[visible[NEEDS_DOING_ROWS].item.kind])} className="text-[13px] font-semibold text-ink-2 hover:text-white">
            {visible.length - NEEDS_DOING_ROWS} more on To-Do →
          </button>
        </div>
      )}
    </section>
  );
}
