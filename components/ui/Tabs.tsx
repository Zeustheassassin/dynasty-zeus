"use client";
// One tab style on every screen (site revamp R0 rules board, built in R2): grey text, white
// with a 2px gold underline when open, a hairline under the row. The row scrolls sideways
// when it is wider than the screen (a phone) and never wraps. The top menu (TopNav) and the
// section tabs (SectionTabs) are drawn the same way.
import { Fragment, type ReactNode } from "react";

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
  /** A short label for a phone (e.g. "WR" for "Wide Receivers"). */
  short?: ReactNode;
  /** A count beside the label. Gold when it is something the user has to do. */
  count?: number;
  countTone?: "gold" | "neutral";
  /** What the count means (read by screen readers and shown on hover). */
  countNote?: string;
  /** A thin line before this tab, splitting the row into groups (To-Do: roster moves | the rest). */
  divider?: boolean;
}

export const TAB_CLASS = "flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[14px] font-medium transition-colors";
export const TAB_ON = "border-gold text-white";
export const TAB_OFF = "border-transparent text-ink-3 hover:text-white";

/** The count pill from R0: gold = needs you, neutral otherwise. */
export function CountPill({ n, tone = "gold", note }: { n: number; tone?: "gold" | "neutral"; note?: string }) {
  return (
    <span
      className={`inline-grid h-5 min-w-5 place-items-center rounded-full px-1.5 font-display text-[13px] font-bold leading-none tabular-nums ${tone === "gold" ? "bg-gold text-ground" : "bg-selected text-ink-2"}`}
      title={note}
      aria-label={note}
    >
      {n}
    </span>
  );
}

export default function Tabs<T extends string>({
  tabs, active, onSelect, label, className = "", small = false,
}: {
  tabs: readonly TabItem<T>[];
  active: T;
  onSelect: (id: T) => void;
  /** Names the row for screen readers ("Trade", "Scouting positions"). */
  label: string;
  className?: string;
  /** A second row under a first one (36px instead of 44px). */
  small?: boolean;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`flex items-stretch gap-0.5 overflow-x-auto border-b border-line [scrollbar-width:none] ${small ? "h-9" : "h-11"} ${className}`}
    >
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <Fragment key={t.id}>
          {t.divider && <span aria-hidden="true" className="my-3 w-px shrink-0 bg-line-strong" />}
          <button
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onSelect(t.id)}
            className={`${TAB_CLASS} ${small ? "text-[13px]" : ""} ${on ? TAB_ON : TAB_OFF}`}
          >
            {t.short != null ? (
              <>
                <span className="hidden sm:inline">{t.label}</span>
                <span className="sm:hidden">{t.short}</span>
              </>
            ) : (
              t.label
            )}
            {t.count != null && t.count > 0 && <CountPill n={t.count} tone={t.countTone} note={t.countNote} />}
          </button>
          </Fragment>
        );
      })}
    </div>
  );
}
