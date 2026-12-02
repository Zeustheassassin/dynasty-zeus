// ============================================================
// Shared chart theme — dark-only, matches the app's gray-900/800/700
// card surfaces. Prerequisite for every chart built in Phase D onward
// (see the July 2026 platform-upgrade plan, stage A5 / decision V12).
//
// Categorical palette validated against the app's card surface
// (#111827, i.e. Tailwind gray-900) with scripts/validate_palette.js
// from the dataviz skill — all six checks pass (lightness band, chroma
// floor, CVD separation, normal-vision floor, contrast). Slot order is
// the CVD-safety mechanism: never reorder, only take a shorter prefix
// when a chart needs fewer than 8 series.
// ============================================================

/** Fixed-order categorical series colors. Slot 1 first, never cycled. */
export const CHART_CATEGORICAL = [
  "#3987e5", // 1 blue
  "#008300", // 2 green
  "#d55181", // 3 magenta
  "#c98500", // 4 yellow
  "#199e70", // 5 aqua
  "#d95926", // 6 orange
  "#9085e9", // 7 violet
  "#e66767", // 8 red
] as const;

/** Diverging pair (polarity) + neutral midpoint. */
export const CHART_DIVERGING = {
  positive: "#3987e5", // blue
  negative: "#e66767", // red
  neutral: "#383835",
} as const;

/** Fixed, reserved status scale — never used for plain series identity. */
// Site revamp R2: the R0 colours (good / gold / bad); serious and critical are both "bad".
export const CHART_STATUS = {
  good: "#45d49a",
  warning: "#f4c44e",
  serious: "#ff7a7a",
  critical: "#ff7a7a",
} as const;

/** Chart chrome/ink, tuned to the app's actual card surface (gray-900/800/700). */
export const CHART_CHROME = {
  // The R0 neutrals (site revamp R2): card, line, strong line, text, second text, labels.
  surface: "#11151e",
  border: "#222a39",
  gridline: "#222a39",
  axis: "#343f54",
  textPrimary: "#f1f4f9",
  textSecondary: "#b6c0d0",
  textMuted: "#8693a8",
  tooltipBg: "#181e2a",
  tooltipBorder: "#343f54",
} as const;

/** Recharts inherits nothing from the DOM by default; every text-bearing
 *  element (axis ticks, legend, tooltip) should spread this so numbers use
 *  the app's font and align in columns. Deliberately NOT typed as
 *  `CSSProperties` — that interface's broad `Property.*` unions (e.g.
 *  `alignmentBaseline`) are incompatible with Recharts' narrower SVG-text
 *  tick prop types once spread, so this stays a plain literal type. */
export const CHART_FONT_STYLE: { fontFamily: string; fontVariantNumeric: string; fontSize: number } = {
  fontFamily: "var(--font-inter), system-ui, sans-serif",
  fontVariantNumeric: "tabular-nums",
  fontSize: 12,
};
