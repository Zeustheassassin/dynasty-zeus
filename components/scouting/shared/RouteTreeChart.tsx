// The route tree of the shared player page (/player/{token}; the user's approved mock-ups, 2026-12-07): the stem a
// receiver runs up, a branch for each route where it breaks, and at the end of each branch a label with the route,
// its number and the count behind it. Two readings of one tree:
//   success: the rate on the route ("42 of 52"), coloured by where that sits among the charted prospects at his
//            position: how often a WR or TE was open, or how often a QB's throw to it was on target;
//   share:   how much of his routes the route is ("52 routes"), a thicker arrow for a bigger share. One colour,
//            since running a route a lot is neither good nor bad; the label is blue when he runs it more than most.
// Drawn as one SVG so it scales with its card; no client code.
import type { RouteType } from "../../../lib/types";
import type { SharedRouteRowOf } from "../../../lib/scouting/sharedPlayer";
import { ARROW, CHIP, Chip, SHARE_ARROW, SHARE_CHIP, formatRate, shareWidth } from "./chartChip";

export { countFontSize, formatRate } from "./chartChip";

// The tree sits between y 56 (the Nine label) and 492 (the line of scrimmage): the view starts just above it.
const W = 436, TOP = 44, H = 460;
const STEM_X = 218, HUB_Y = 215, BASE_Y = 492;

/** Where each route's branch runs (x1 y1 → x2 y2), its arrowhead, and its label's top-left corner. */
const TREE: Record<RouteType, { line?: [number, number, number, number]; head?: string; chip: [number, number] }> = {
  nine:     { line: [218, 215, 218, 124],     head: "218,112 212,124 224,124",         chip: [157, 56] },
  corner:   { line: [218, 215, 172.5, 169.5], head: "164,161 176.7,165.3 168.3,173.7", chip: [34, 110] },
  post:     { line: [218, 215, 263.5, 169.5], head: "272,161 259.3,165.3 267.7,173.7", chip: [280, 110] },
  out:      { line: [218, 215, 148, 215],     head: "136,215 148,209 148,221",         chip: [6, 192] },
  dig:      { line: [218, 215, 288, 215],     head: "300,215 288,209 288,221",         chip: [308, 192] },
  comeback: { line: [218, 215, 172.5, 260.5], head: "164,269 176.7,264.7 168.3,256.3", chip: [34, 274] },
  curl:     { line: [218, 215, 263.5, 260.5], head: "272,269 259.3,264.7 267.7,256.3", chip: [280, 274] },
  slant:    { line: [218, 400, 254.9, 367.9], head: "264,360 258.8,372.4 251,363.4",   chip: [274, 336] },
  flat:     { line: [218, 412, 160, 412],     head: "148,412 160,406 160,418",         chip: [18, 389] },
  screen:   { line: [218, 462, 276, 462],     head: "288,462 276,456 276,468",         chip: [296, 439] },
  // No one direction: a label only.
  other:    { chip: [18, 446] },
};

type TreeRow = Pick<SharedRouteRowOf<string>, "route" | "n" | "open" | "tier" | "shareTier">;

export default function RouteTreeChart({ rows, total, kind, label, unit = "route" }: {
  rows: readonly TreeRow[];
  /** Every route he ran (every throw he made), for the shares. */
  total: number;
  kind: "success" | "share";
  /** What the chart is, for screen readers (the numbers are in the page's tables too). */
  label: string;
  /** What one of a route's count is: a route run, or a throw to it. */
  unit?: "route" | "throw";
}) {
  const maxShare = Math.max(...rows.map((r) => (total > 0 ? r.n / total : 0)), 0.01);
  return (
    <svg viewBox={`0 ${TOP} ${W} ${H}`} role="img" aria-label={label} className="mx-auto block w-full max-w-[480px]">
      <line x1={STEM_X - 40} y1={BASE_Y} x2={STEM_X + 40} y2={BASE_Y} strokeWidth={2} strokeDasharray="4 5" className="stroke-line-strong" />
      <line x1={STEM_X} y1={BASE_Y} x2={STEM_X} y2={HUB_Y} strokeWidth={4} strokeLinecap="round" className="stroke-ink-2" />
      {rows.map((r) => {
        const t = TREE[r.route];
        if (!t.line || !t.head || r.n === 0) return null;
        const [x1, y1, x2, y2] = t.line;
        if (kind === "success") {
          return (
            <g key={r.route} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" className={ARROW[r.tier]}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} />
              <polygon points={t.head} />
            </g>
          );
        }
        return (
          <g key={r.route} strokeLinecap="round" strokeLinejoin="round" className={SHARE_ARROW}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={shareWidth(total > 0 ? r.n / total : 0, maxShare)} />
            <polygon points={t.head} strokeWidth={2} />
          </g>
        );
      })}
      <circle cx={STEM_X} cy={HUB_Y} r={7} strokeWidth={3} className="fill-card stroke-ink-2" />
      <circle cx={STEM_X} cy={BASE_Y} r={5} className="fill-ink-2" />
      {rows.map((r) => {
        const [x, y] = TREE[r.route].chip;
        const value = kind === "success" ? formatRate(r.open, r.n) : formatRate(r.n, r.n > 0 ? total : 0);
        const count = r.n === 0 ? `0 ${unit}s` : kind === "success" ? `${r.open} of ${r.n}` : `${r.n} ${r.n === 1 ? unit : `${unit}s`}`;
        const cls = r.n === 0 ? (kind === "success" ? CHIP.none : SHARE_CHIP.none) : kind === "success" ? CHIP[r.tier] : SHARE_CHIP[r.shareTier];
        return <Chip key={r.route} x={x} y={y} name={r.route} value={value} count={count} className={cls} />;
      })}
    </svg>
  );
}
