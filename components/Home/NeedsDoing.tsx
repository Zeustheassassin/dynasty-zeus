"use client";
// Home's "Needs doing" (site revamp R13, the R0 Home board): the whole To-Do list, soonest deadline
// first, a Done box on each row and one button. A row ticked here stays on show, struck through,
// until Home is left, so a slip can be unticked. The counts above the rows open the To-Do tabs.
import { useMemo, useState } from "react";
import {
  DOT_KINDS,
  splitActionsByState,
  TODO_SECTION_LABEL,
  TODO_SECTION_OF,
  TODO_SECTIONS,
  type ActionItem,
  type DoneRecord,
  type TodoSection,
} from "../../lib/helpers/actionQueue";
import type { TodoDoneMark } from "../../app/hooks/useTodoDone";
import TodoRow from "./TodoRow";

/** Rows shown on Home; the rest are on the To-Do screen. */
export const NEEDS_DOING_ROWS = 8;
const GOLD_SECTIONS = new Set(DOT_KINDS.map((k) => TODO_SECTION_OF[k]));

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
          {rows.map(({ item, stillShowing, isDone }) => (
            <TodoRow
              key={item.key}
              item={item}
              isDone={isDone}
              stillShowing={stillShowing}
              now={now}
              commissioner={commissionerOf(item.leagueId)}
              onToggle={() => toggle(item, isDone, stillShowing)}
              onOpen={() => onOpen(item)}
            />
          ))}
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
