"use client";
// The one table (site revamp R0 rules board, built in R2). Tap a header to sort. Names on the
// left, numbers lined up on the right. Core shows the columns read most; Expanded adds the rest.
// Columns lets the user hide any column but the first. The sort, the view and the hidden
// columns are remembered on this device (per table). On a phone the first column stays put and
// the rest slides sideways. The user's own row is tinted gold. Tables load on their own.
//
// Screens keep their filters in useRememberedState (lib/hooks/useRememberedState.ts) with a key
// starting with the table's id, so they are remembered the same way.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRememberedState } from "../../lib/hooks/useRememberedState";
import Note from "./Note";

export type SortDir = "asc" | "desc";

export interface Column<R> {
  id: string;
  /** The header. */
  label: ReactNode;
  /** The column's name as plain text (the Columns list, screen readers) when label isn't text. */
  name?: string;
  /** A tap-to-open note on the header explaining the column. */
  note?: ReactNode;
  align?: "left" | "right" | "center";
  /** Shown in the Core view (default true). Expanded shows every column. */
  core?: boolean;
  /** Makes the column sortable. null sorts last either way. */
  sortValue?: (row: R) => number | string | null;
  /** The first direction when the header is tapped (default: high to low for numbers). */
  firstDir?: SortDir;
  render: (row: R) => ReactNode;
  /** Extra classes on the column's cells (width, wrapping). */
  className?: string;
}

interface Memory {
  sort: { col: string; dir: SortDir } | null;
  view: "core" | "expanded";
  hidden: string[];
}

const NO_MEMORY: Memory = { sort: null, view: "core", hidden: [] };

function compare(a: number | string | null, b: number | string | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

function ColumnsPicker<R>({ columns, hidden, onToggle, onReset }: {
  columns: readonly Column<R>[];
  hidden: readonly string[];
  onToggle: (id: string) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        className="inline-flex h-11 items-center gap-1.5 rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink hover:border-ink-3 sm:h-[34px]"
      >
        Columns{hidden.length > 0 && <span className="text-ink-3">· {hidden.length} hidden</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 max-h-[60vh] w-60 overflow-y-auto rounded-xl border border-line-strong bg-raised py-1.5 shadow-[0_18px_40px_rgba(0,0,0,.45)]">
          {columns.map((c, i) => {
            const shown = !hidden.includes(c.id);
            return (
              <label key={c.id} className={`flex min-h-10 items-center gap-2.5 px-3.5 text-[13px] ${i === 0 ? "text-ink-3" : "cursor-pointer text-ink-2 hover:bg-selected hover:text-white"}`}>
                <input
                  type="checkbox"
                  checked={shown}
                  disabled={i === 0}
                  onChange={() => onToggle(c.id)}
                  className="size-4 accent-[#f4c44e]"
                />
                <span className="min-w-0 flex-1 truncate">{c.name ?? (typeof c.label === "string" ? c.label : c.id)}</span>
                {c.core === false && <span className="text-[12px] text-ink-3">Expanded</span>}
              </label>
            );
          })}
          {hidden.length > 0 && (
            <button type="button" onClick={onReset} className="mt-1 w-full border-t border-line px-3.5 pt-2 pb-1 text-left text-[13px] font-semibold text-ink-2 hover:text-white">
              Show every column
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function DataTable<R>({
  id, columns, rows, rowKey, label, isMine, rowClass, defaultSort = null, emptyText = "Nothing to show.", toolbar, sortedNote, pageSize, divider,
}: {
  /** Remembers this table's sort, view and columns on this device ("league-overview"). */
  id: string;
  columns: readonly Column<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  /** Names the table for screen readers. */
  label: string;
  /** The user's own row: tinted gold. */
  isMine?: (row: R) => boolean;
  rowClass?: (row: R) => string;
  /** The order before the user taps a header (rows keep their given order when null). */
  defaultSort?: { col: string; dir: SortDir } | null;
  emptyText?: ReactNode;
  /** Filters and buttons on the left of the toolbar. */
  toolbar?: ReactNode;
  /** Says what the rows are sorted by when no header has been tapped ("Sorted by direction"). */
  sortedNote?: string;
  /** Long lists: show this many sorted rows, then a "Show more" button (site revamp R10). */
  pageSize?: number;
  /** A heading across the table above a row (a tier's name), given the row shown before it. Drawn only while the rows
   *  are in the order they were given (no header tapped, no default sort): a heading means nothing in another order. */
  divider?: (row: R, prev: R | null) => ReactNode | null;
}) {
  const [memory, setMemory] = useRememberedState<Memory>(`table:${id}`, NO_MEMORY);
  const hidden = useMemo(() => memory.hidden ?? [], [memory.hidden]);
  const hasExpanded = columns.some((c) => c.core === false);
  const view = hasExpanded ? memory.view : "expanded";
  const sort = memory.sort && columns.some((c) => c.id === memory.sort?.col && c.sortValue) ? memory.sort : defaultSort;

  const visible = useMemo(
    () => columns.filter((c, i) => i === 0 || (!hidden.includes(c.id) && (view === "expanded" || c.core !== false))),
    [columns, hidden, view],
  );

  const sorted = useMemo(() => {
    const col = sort ? columns.find((c) => c.id === sort.col) : undefined;
    if (!sort || !col?.sortValue) return rows;
    const get = col.sortValue;
    const mul = sort.dir === "asc" ? 1 : -1;
    // nulls last in both directions
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va == null || vb == null) return compare(va, vb);
      return compare(va, vb) * mul;
    });
  }, [rows, columns, sort]);

  // How many sorted rows are shown; back to one page when the rows or the sort change.
  const sortKey = sort ? `${sort.col}|${sort.dir}` : "";
  const [shownFor, setShownFor] = useState<{ rows: readonly R[]; sort: string; n: number } | null>(null);
  const shownCount = pageSize == null ? sorted.length
    : shownFor && shownFor.rows === rows && shownFor.sort === sortKey ? shownFor.n : pageSize;
  const shown = shownCount >= sorted.length ? sorted : sorted.slice(0, shownCount);

  const tapHeader = (c: Column<R>) => {
    if (!c.sortValue) return;
    setMemory((m) => {
      const cur = m.sort && m.sort.col === c.id ? m.sort : sort && sort.col === c.id ? sort : null;
      const first: SortDir = c.firstDir ?? (c.align === "left" ? "asc" : "desc");
      return { ...m, sort: { col: c.id, dir: cur ? (cur.dir === "asc" ? "desc" : "asc") : first } };
    });
  };

  const sortedCol = sort ? columns.find((c) => c.id === sort.col) : undefined;
  const sortText = memory.sort && sortedCol
    ? `Sorted by ${(sortedCol.name ?? (typeof sortedCol.label === "string" ? sortedCol.label : sortedCol.id)).toLowerCase()}`
    : sortedNote;

  const alignClass = (c: Column<R>, i: number) =>
    c.align === "left" || (c.align == null && i === 0) ? "text-left" : c.align === "center" ? "text-center" : "text-right";

  return (
    <div className="rounded-[14px] border border-line bg-card">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3.5 pb-3">
        {/* flex-auto, not flex-1: at its full width first, so on a phone the filters take their own
            line and wrap inside it, instead of shrinking under the sort note drawn over them. */}
        <div className="flex min-w-0 flex-auto flex-wrap items-center gap-2">{toolbar}</div>
        {sortText && (
          <span className="text-[12px] text-ink-3">
            {sortText}
            {memory.sort ? " · remembered" : ""}
            {memory.sort && (
              <button type="button" onClick={() => setMemory((m) => ({ ...m, sort: null }))} className="ml-2 font-semibold text-ink-2 hover:text-white">
                Reset
              </button>
            )}
          </span>
        )}
        {hasExpanded && (
          <div className="inline-flex overflow-hidden rounded-[9px] border border-line-strong" role="group" aria-label="Columns shown">
            {(["core", "expanded"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setMemory((m) => ({ ...m, view: v }))}
                className={`h-11 px-3 text-[13px] font-semibold sm:h-8 ${view === v ? "bg-selected text-white" : "text-ink-3 hover:text-white"}`}
              >
                {v === "core" ? "Core" : "Expanded"}
              </button>
            ))}
          </div>
        )}
        <ColumnsPicker
          columns={columns}
          hidden={hidden}
          onToggle={(cid) => setMemory((m) => ({ ...m, hidden: (m.hidden ?? []).includes(cid) ? (m.hidden ?? []).filter((h) => h !== cid) : [...(m.hidden ?? []), cid] }))}
          onReset={() => setMemory((m) => ({ ...m, hidden: [] }))}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]" aria-label={label}>
          <thead>
            <tr>
              {visible.map((c, i) => {
                const on = sort?.col === c.id;
                const name = c.name ?? (typeof c.label === "string" ? c.label : c.id);
                return (
                  <th
                    key={c.id}
                    scope="col"
                    aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                    className={`whitespace-nowrap border-y border-line px-3 py-2.5 text-[12px] font-semibold uppercase tracking-[.06em] ${alignClass(c, i)} ${on ? "text-white" : "text-ink-3"} ${i === 0 ? "sticky left-0 z-10 bg-card" : ""} ${c.className ?? ""}`}
                  >
                    <span className={`inline-flex items-center gap-1.5 ${alignClass(c, i) === "text-right" ? "flex-row-reverse" : ""}`}>
                      {c.sortValue ? (
                        <button type="button" onClick={() => tapHeader(c)} className="inline-flex items-center gap-1 uppercase hover:text-white" aria-label={`Sort by ${name}`}>
                          {c.label}
                          {on && <span aria-hidden="true">{sort!.dir === "asc" ? "▲" : "▼"}</span>}
                        </button>
                      ) : (
                        c.label
                      )}
                      {c.note && <Note label={`What is ${name}`} heading={name} align={i > visible.length / 2 ? "right" : "left"}>{c.note}</Note>}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={visible.length} className="px-4 py-6 text-center text-ink-3">{emptyText}</td>
              </tr>
            ) : (
              shown.map((r, at) => {
                const mine = isMine?.(r) ?? false;
                const head = divider && !sort ? divider(r, at > 0 ? shown[at - 1] : null) : null;
                return (
                  <Fragment key={rowKey(r)}>
                    {head != null && (
                      <tr>
                        <th colSpan={visible.length} scope="rowgroup" className="border-b border-line bg-ground px-3 py-1.5 text-left text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
                          <span className="sticky left-3">{head}</span>
                        </th>
                      </tr>
                    )}
                    <tr className={`group ${rowClass?.(r) ?? ""}`}>
                      {visible.map((c, i) => (
                        <td
                          key={c.id}
                          className={`h-11 whitespace-nowrap border-b border-line px-3 tabular-nums ${alignClass(c, i)} ${mine ? "bg-[#2c2a24]" : i === 0 ? "bg-card group-hover:bg-raised" : "group-hover:bg-raised"} ${i === 0 ? "sticky left-0 z-[1]" : ""} ${c.className ?? ""}`}
                        >
                          {c.render(r)}
                        </td>
                      ))}
                    </tr>
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {shown.length < sorted.length && pageSize != null && (
        <button
          type="button"
          onClick={() => setShownFor({ rows, sort: sortKey, n: shownCount + pageSize })}
          className="h-11 w-full text-[13px] font-semibold text-ink-2 hover:text-white"
        >
          Show more ({sorted.length - shown.length} left)
        </button>
      )}
    </div>
  );
}
