// The route tree of the shared player page (/player/{token}; the user's approved mock-up, 2026-12-07): the stem a
// receiver runs up, a branch for each route where it breaks, and at the end of each branch a label with the route,
// its number and the count behind it. Two readings of one tree:
//   success: how often he was open on the route ("42 of 52"), coloured by where that sits among the charted WRs;
//   share:   how much of his routes the route is ("52 routes"), a thicker arrow for a bigger share. One colour,
//            since running a route a lot is neither good nor bad; the label is blue when he runs it more than most.
// Drawn as one SVG so it scales with its card; no client code.
import type { RouteType } from "../../../lib/types";
import type { RadarTier } from "../../../lib/scouting/radarTier";
import type { SharedRouteRow } from "../../../lib/scouting/sharedPlayer";

// The tree sits between y 56 (the Nine label) and 492 (the line of scrimmage): the view starts just above it.
const W = 436, TOP = 44, H = 460;
const CHIP_W = 122, CHIP_H = 46;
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

const CHIP: Record<RadarTier, string> = {
  top: "fill-good/15 stroke-good",
  mid: "fill-gold/15 stroke-gold",
  bot: "fill-bad/15 stroke-bad",
  none: "fill-raised stroke-line-strong",
};
const ARROW: Record<RadarTier, string> = {
  top: "fill-good stroke-good",
  mid: "fill-gold stroke-gold",
  bot: "fill-bad stroke-bad",
  none: "fill-slate-500 stroke-slate-500",
};
const SHARE_CHIP: Record<RadarTier, string> = {
  top: "fill-hue-sky/20 stroke-hue-sky",
  mid: "fill-raised stroke-line-strong",
  bot: "fill-card stroke-line-strong [stroke-dasharray:3_3]",
  none: "fill-card stroke-line-strong [stroke-dasharray:3_3]",
};

/** "80.8%", with no decimal on 0 and 100. */
export function formatRate(open: number, n: number): string {
  if (!(n > 0)) return "—";
  const v = (open / n) * 100;
  return v === 100 ? "100%" : v === 0 ? "0%" : `${v.toFixed(1)}%`;
}

/**
 * The count's font size in a label: 11px, smaller when the rate beside it leaves less room ("26.0%" beside
 * "104 routes"), never under 8px. Widths are estimates of the two fonts (Barlow Condensed 700 at 22px for the
 * rate, Inter 500 at 11px for the count), a little generous so the two never touch.
 */
export function countFontSize(value: string, count: string): number {
  const valueWidth = [...value].reduce((w, ch) => w + (ch === "." ? 4.6 : ch === "%" ? 13.2 : ch === "—" ? 11 : 9.7), 0);
  const room = CHIP_W - 19 - valueWidth - 6;
  return Number(Math.max(8, Math.min(11, (11 * room) / (count.length * 5.7))).toFixed(1));
}

export default function RouteTreeChart({ rows, total, kind, label }: {
  rows: readonly SharedRouteRow[];
  /** Every route he ran, for the shares. */
  total: number;
  kind: "success" | "share";
  /** What the chart is, for screen readers (the numbers are in the page's tables too). */
  label: string;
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
        // 2px for a route he barely runs up to 8px for his most-run route.
        const width = 2 + ((total > 0 ? r.n / total : 0) / maxShare) * 6;
        return (
          <g key={r.route} strokeLinecap="round" strokeLinejoin="round" className="fill-hue-sky stroke-hue-sky">
            <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={Number(width.toFixed(1))} />
            <polygon points={t.head} strokeWidth={2} />
          </g>
        );
      })}
      <circle cx={STEM_X} cy={HUB_Y} r={7} strokeWidth={3} className="fill-card stroke-ink-2" />
      <circle cx={STEM_X} cy={BASE_Y} r={5} className="fill-ink-2" />
      {rows.map((r) => {
        const [x, y] = TREE[r.route].chip;
        const value = kind === "success" ? formatRate(r.open, r.n) : formatRate(r.n, r.n > 0 ? total : 0);
        const count = r.n === 0 ? "0 routes" : kind === "success" ? `${r.open} of ${r.n}` : `${r.n} ${r.n === 1 ? "route" : "routes"}`;
        const cls = r.n === 0 ? (kind === "success" ? CHIP.none : SHARE_CHIP.none) : kind === "success" ? CHIP[r.tier] : SHARE_CHIP[r.shareTier];
        return (
          <g key={r.route}>
            <rect x={x} y={y} width={CHIP_W} height={CHIP_H} rx={8} className={cls} />
            <text x={x + 10} y={y + 17} fontSize={11.5} letterSpacing="0.07em" className="fill-ink-2 font-bold uppercase">{r.route}</text>
            <text x={x + 10} y={y + 38} fontSize={22} className="fill-ink font-display font-bold">{value}</text>
            <text x={x + CHIP_W - 9} y={y + 37} fontSize={countFontSize(value, count)} textAnchor="end" className="fill-ink-2 font-medium">{count}</text>
          </g>
        );
      })}
    </svg>
  );
}
