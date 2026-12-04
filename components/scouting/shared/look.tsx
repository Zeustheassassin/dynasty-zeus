// The site's look for Scouting's own screens (follow-up F4, 2026-12-04): the card, its toolbar, the table inside
// it and the small fields, written once so Chart Next, Analysis, Compare, Post-draft and the Data sheet match the
// Big Board and the Prospects list (site revamp R18). Colours are the site's: neutral greys, gold = needs you,
// green = good, red = bad; Scouting's own hues (lib/scouting/sampleTiers.ts, the grade tiers) stay where a scale
// needs more than those three.
import type { ReactNode } from "react";

/** The card: 14px corners, a 1px line, no shadow. */
export const CARD = "rounded-[14px] border border-line bg-card";
/** The row of filters and buttons at the top of a card. */
export const TOOLBAR = "flex flex-wrap items-center gap-2.5 px-4 py-3.5";
/** A part of a card under its toolbar (an opened Key, a notice, a list). */
export const CARD_PART = "border-t border-line px-4 py-4";
/** The small uppercase label beside a filter. */
export const LABEL = "text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3";
/** A section title inside a card. */
export const TITLE = "text-[16px] font-semibold text-ink";
/** A smaller title (a list inside a section). */
export const SUBTITLE = "text-[14px] font-semibold text-ink";
/** The explanation under a title. */
export const BLURB = "text-[13px] leading-relaxed text-ink-3";

/** A table inside a card: its scroll box (relative, so a screen-reader label can't widen a phone's page). */
export const TABLE_BOX = "relative overflow-x-auto border-t border-line";
// The cells take their grey from the table, so a cell's own colour (green, red, gold) is the only colour class
// on it: two colour classes on one element don't resolve by their order in the list.
export const TABLE = "w-full border-collapse text-[13px] text-ink-2";
export const TH = "whitespace-nowrap px-3 py-2.5 text-left text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3";
export const TD = "px-3 py-2.5 align-middle";
export const HEAD_ROW = "border-b border-line";
export const ROW = "border-b border-line transition last:border-b-0 hover:bg-raised";

/** A text box or pick list in a toolbar or a form. */
export const FIELD = "h-11 rounded-[9px] border border-line-strong bg-ground px-3 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none disabled:opacity-50 sm:h-[34px]";
/** The same inside a table row. */
export const FIELD_SM = "h-8 rounded-[7px] border border-line-strong bg-ground px-2 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none disabled:opacity-50";

/** A notice inside a screen: gold = needs a look, red = something failed. */
export const NOTICE_WARN = "rounded-[9px] border border-gold/40 bg-gold/[.08] px-3 py-2 text-[13px] text-gold";
export const NOTICE_BAD = "rounded-[9px] border border-bad/40 bg-bad/[.08] px-3 py-2 text-[13px] text-bad";
export const NOTICE_PLAIN = "rounded-[9px] border border-line-strong bg-raised px-3 py-2 text-[13px] text-ink-2";

/** A card with a title, what it holds, an optional button on the right, then its content edge to edge. */
export function SectionCard({
  title, count, note, action, children, id, label, className = "",
}: {
  title: ReactNode;
  /** A quiet count or status after the title. */
  count?: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  /** The title's id, for aria-labelledby. */
  id?: string;
  /** The section's name for screen readers, when the title alone isn't it. */
  label?: string;
  className?: string;
}) {
  return (
    <section aria-labelledby={label ? undefined : id} aria-label={label} className={`${CARD} ${className}`}>
      <div className="px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 id={id} className={TITLE}>{title}</h3>
          {count != null && <span className="text-[13px] text-ink-3">{count}</span>}
          {action && <span className="ml-auto flex flex-wrap items-center gap-2">{action}</span>}
        </div>
        {note && <div className={`mt-1.5 max-w-4xl ${BLURB}`}>{note}</div>}
      </div>
      {children}
    </section>
  );
}
