// ============================================================
// Shared UI tokens for non-chart surfaces (buttons, cards, badges, alerts).
// Site revamp R2 (2026-12-02): rebuilt on the R0 rules. Three colours carry meaning and
// nothing else is coloured: gold = you (your row, what needs doing, the one main button, the
// active tab), good = good for you, bad = bad for you (always with a sign or a word).
// Positions, directions and tabs are neutral. The token classes (bg-card, text-ink-3,
// border-line, text-gold ...) are defined in app/globals.css.
// Chart colours live in lib/chartTheme.ts; STATUS re-exports its status scale.
// ============================================================

import { CHART_STATUS } from "./chartTheme";

/** The chart status scale as hex, for callers that need a raw colour (e.g. inline SVG). */
export const STATUS = CHART_STATUS;

/** Tinted chip / panel classes for each status. "warning" reads as gold ("needs you"),
 *  "serious" and "critical" both read as bad: R0 has three colours, not four. */
export const STATUS_CLASSES = {
  good: "border-good/40 bg-good/[.13] text-good",
  warning: "border-gold/40 bg-gold/[.12] text-gold",
  serious: "border-bad/40 bg-bad/[.13] text-bad",
  critical: "border-bad/40 bg-bad/[.13] text-bad",
} as const;

/** The one accent: gold. Text links stay neutral (bright on hover); gold marks "you". */
export const ACCENT_CLASSES = {
  text: "text-gold",
  textHover: "hover:text-white",
  solid: "bg-gold text-ground hover:bg-amber-300",
  ring: "focus-visible:ring-gold",
} as const;

/** Elevation: R0 cards have a 1px line and no shadow; only pop-overs and confirms lift. */
export const ELEVATION = {
  raised: "",
  flush: "",
  popover: "shadow-[0_18px_40px_rgba(0,0,0,.45)]",
} as const;

/** Positions are plain tags (R0): one neutral style for every position, kept as a map so the
 *  ~40 callers keep working. FB / EDGE / ATH are recruiting-only extras. */
const POS_TEXT = "text-ink-2";
const POS_TAG = "bg-selected text-ink-2";
export const POS_COLOR: Record<string, string> = {
  QB: POS_TEXT, RB: POS_TEXT, WR: POS_TEXT, TE: POS_TEXT, FB: POS_TEXT, EDGE: POS_TEXT, ATH: POS_TEXT,
} as const;

/** The plain position tag as a filled pill (bg + text). */
export const POS_BADGE: Record<string, string> = {
  QB: POS_TAG, RB: POS_TAG, WR: POS_TAG, TE: POS_TAG, FB: POS_TAG, EDGE: POS_TAG, ATH: POS_TAG,
} as const;
