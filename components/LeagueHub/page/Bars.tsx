"use client";
// The parts of the one-league page that open downward (site revamp R5, built to the R0 League board):
// a section is a card whose bar opens it; inside, a row opens its own panel. The open bar or row takes
// the raised colour, its panel sits on the ground colour, and the chevron turns.
import type { ReactNode } from "react";

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      className={`shrink-0 text-ink-3 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** A section of the page: a bar with its title and a one-line summary, opening to its body. */
export function Section({
  id, title, summary, open, onToggle, children,
}: {
  id: string;
  title: string;
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = `league-${id}`;
  return (
    <section className="mt-3 overflow-hidden rounded-[14px] border border-line bg-card" aria-label={title}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className={`flex min-h-[52px] w-full items-center gap-3 px-4 text-left sm:min-h-14 sm:px-5 ${open ? "bg-raised" : "hover:bg-raised"}`}
      >
        <span className="shrink-0 text-[16px] font-semibold text-ink">{title}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-ink-3 sm:text-[13px]">{summary}</span>
        <Chevron open={open} />
      </button>
      {open && <div id={panelId} className="border-t border-line">{children}</div>}
    </section>
  );
}

/** A row inside a section that opens its own panel (Suggested Starters, the Season Simulator, an owner's roster). */
export function SubRow({
  id, title, summary, open, onToggle, children,
}: {
  id: string;
  title: string;
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = `league-sub-${id}`;
  return (
    <div className="border-t border-line first:border-t-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className={`flex min-h-12 w-full items-center gap-3 px-4 text-left sm:px-5 ${open ? "bg-raised" : "hover:bg-raised"}`}
      >
        <span className="shrink-0 text-[14px] font-semibold text-ink">{title}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-ink-3 sm:text-[13px]">{summary}</span>
        <Chevron open={open} />
      </button>
      {open && <div id={panelId} className="border-t border-line bg-ground px-3 py-4 sm:px-5">{children}</div>}
    </div>
  );
}

/** The small uppercase label of the R0 rules board. */
export function Label({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3 ${className}`}>{children}</span>;
}

/** A neutral outline chip (directions, asks, seasons). */
export function Chip({ children, tone = "plain", className = "" }: { children: ReactNode; tone?: "plain" | "good" | "bad" | "gold"; className?: string }) {
  const color = tone === "good" ? "text-good border-good/40" : tone === "bad" ? "text-bad border-bad/40" : tone === "gold" ? "text-gold border-gold/50" : "text-ink-2 border-line-strong";
  return (
    <span className={`inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[12px] font-medium ${color} ${className}`}>
      {children}
    </span>
  );
}

/** Words for a quiet empty state inside a panel. */
export function Quiet({ children }: { children: ReactNode }) {
  return <p className="px-4 py-4 text-[13px] text-ink-3 sm:px-5">{children}</p>;
}
