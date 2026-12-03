"use client";
// A row of buttons where one is on (site revamp R10): the filters above a table (position, Dynasty / Redraft,
// a view). The same look as the table's Core / Expanded switch (components/ui/DataTable.tsx). And the one search
// box style for a table's toolbar.
import type { ReactNode } from "react";

export interface SegmentedOption<T extends string> {
  id: T;
  label: ReactNode;
}

export default function Segmented<T extends string>({
  options, value, onChange, label,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Names the group for screen readers ("Position"). */
  label: string;
}) {
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-[9px] border border-line-strong" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`h-11 whitespace-nowrap px-3 text-[13px] font-semibold sm:h-8 ${value === o.id ? "bg-selected text-white" : "text-ink-3 hover:text-white"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const SEARCH_CLASS =
  "h-11 min-w-[10rem] rounded-[9px] border border-line-strong bg-ground px-3 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none sm:h-8";
