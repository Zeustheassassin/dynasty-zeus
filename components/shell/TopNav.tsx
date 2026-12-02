"use client";
// The menu row (site revamp R1): this season's sections in order, one tab style (grey, white
// with a gold underline when open), and More for the rest (Gameday out of season, User Scout).
import { useEffect, useRef, useState } from "react";
import { SECTIONS, type SectionId } from "../../lib/siteNav";
import { ChevronDownIcon } from "./icons";

export interface MoreEntry {
  key: string;
  label: string;
  /** Shown beside the label (why it sits under More). */
  note?: string;
  active: boolean;
  onSelect: () => void;
}

const TAB = "flex shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-[14px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40";

export default function TopNav({
  sections, activeSection, more, disabled, onSection,
}: {
  sections: readonly SectionId[];
  activeSection: SectionId | null;
  more: readonly MoreEntry[];
  /** Before Sleeper is connected only Home opens. */
  disabled: boolean;
  onSection: (id: SectionId) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const moreActive = more.some((m) => m.active);

  return (
    <nav aria-label="Main" className="flex min-w-0 items-stretch gap-0.5 self-stretch">
      <div className="flex min-w-0 items-stretch gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {sections.map((id) => {
          const on = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSection(id)}
              disabled={disabled && id !== "home"}
              aria-current={on ? "page" : undefined}
              className={`${TAB} ${on ? "border-gold text-white" : "border-transparent text-ink-3 hover:text-white"}`}
            >
              {SECTIONS[id].label}
            </button>
          );
        })}
      </div>
      {more.length > 0 && (
        <div ref={wrapRef} className="relative flex items-stretch">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            disabled={disabled}
            aria-haspopup="menu"
            aria-expanded={open}
            className={`${TAB} gap-1 ${moreActive ? "border-gold text-white" : "border-transparent text-ink-3 hover:text-white"}`}
          >
            More <ChevronDownIcon size={14} />
          </button>
          {open && (
            <div role="menu" className="absolute left-0 top-full z-50 mt-1 min-w-52 overflow-hidden rounded-xl border border-line-strong bg-raised py-1 shadow-[0_18px_40px_rgba(0,0,0,.45)]">
              {more.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  role="menuitem"
                  onClick={() => { setOpen(false); m.onSelect(); }}
                  className={`flex w-full items-baseline justify-between gap-3 px-4 py-2.5 text-left text-[13px] hover:bg-selected ${m.active ? "font-semibold text-white" : "text-ink-2 hover:text-white"}`}
                >
                  <span>{m.label}</span>
                  {m.note && <span className="text-[12px] text-ink-3">{m.note}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </nav>
  );
}
