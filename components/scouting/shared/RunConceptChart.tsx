// The run concepts of an RB's shared player page (/player/{token}; the user's approved mock-up, 2026-12-07): the
// back, the five linemen on the line of scrimmage, and an arrow for each of the four run concepts, zone runs to
// the left and gap runs to the right, inside runs through the line and outside runs around it. A picture of the
// four concepts, not of which side he ran to. Two readings, like the route tree:
//   success: how often the carry was a success ("47 of 74"), coloured by where that sits among the charted RBs;
//   share:   how much of his carries the concept is ("74 carries"), a thicker arrow for a bigger share.
// Drawn as one SVG so it scales with its card; no client code.
import type { RBConcept, SharedRBReport } from "../../../lib/scouting/sharedPlayer";
import { ARROW, CHIP, Chip, SHARE_ARROW, SHARE_CHIP, formatRate, shareWidth } from "./chartChip";

const CHIP_W = 132;

/** Each concept's label (top-left corner), its arrowhead's tip, and its path: a sweep (an SVG path) or a line from the back. */
const FAN: Record<RBConcept, { label: string; chip: [number, number]; tip: [number, number]; sweep?: string; from?: [number, number] }> = {
  outside_zone:    { label: "Outside zone", chip: [2, 62],    tip: [68, 116],  sweep: "M 206 430 C 130 430 68 392 68 312 L 68 128" },
  inside_zone:     { label: "Inside zone",  chip: [80, 150],  tip: [186, 204], from: [213, 424] },
  inside_man_gap:  { label: "Inside gap",   chip: [224, 150], tip: [250, 204], from: [223, 424] },
  outside_man_gap: { label: "Outside gap",  chip: [302, 62],  tip: [368, 116], sweep: "M 230 430 C 306 430 368 392 368 312 L 368 128" },
};
export const RUN_CONCEPT_LABEL: Record<RBConcept, string> = {
  outside_zone: "Outside zone", inside_zone: "Inside zone", inside_man_gap: "Inside gap", outside_man_gap: "Outside gap",
};

/** An arrowhead with its tip at (tx, ty) pointing along (dx, dy), and where the shaft should stop. */
function arrowHead(tx: number, ty: number, dx: number, dy: number) {
  const len = 12, half = 6;
  const m = Math.hypot(dx, dy) || 1, ux = dx / m, uy = dy / m, bx = tx - ux * len, by = ty - uy * len;
  const r = (v: number) => Number(v.toFixed(1));
  return { points: `${r(tx)},${r(ty)} ${r(bx - uy * half)},${r(by + ux * half)} ${r(bx + uy * half)},${r(by - ux * half)}`, bx: r(bx), by: r(by) };
}

const carries = (n: number) => `${n} ${n === 1 ? "carry" : "carries"}`;

export default function RunConceptChart({ rows, total, kind, label }: {
  rows: SharedRBReport["conceptRows"];
  /** Every carry, for the shares. */
  total: number;
  kind: "success" | "share";
  /** What the chart is, for screen readers (the numbers are in the page's tables too). */
  label: string;
}) {
  const maxShare = Math.max(...rows.map((r) => (total > 0 ? r.n / total : 0)), 0.01);
  return (
    <svg viewBox="0 20 436 440" role="img" aria-label={label} className="mx-auto block w-full max-w-[480px]">
      <text x={6} y={46} fontSize={11.5} letterSpacing="0.07em" className="fill-ink-3 font-bold uppercase">Zone runs</text>
      <text x={430} y={46} fontSize={11.5} letterSpacing="0.07em" textAnchor="end" className="fill-ink-3 font-bold uppercase">Gap runs</text>
      <line x1={40} y1={300} x2={396} y2={300} strokeWidth={2} strokeDasharray="4 5" className="stroke-line-strong" />
      {rows.map((r) => {
        if (r.n === 0) return null;
        const g = FAN[r.concept];
        const [tx, ty] = g.tip;
        const head = g.sweep ? arrowHead(tx, ty, 0, -1) : arrowHead(tx, ty, tx - g.from![0], ty - g.from![1]);
        const width = kind === "success" ? 4 : shareWidth(total > 0 ? r.n / total : 0, maxShare);
        return (
          <g key={r.concept} strokeLinecap="round" strokeLinejoin="round" className={kind === "success" ? ARROW[r.tier] : SHARE_ARROW}>
            {g.sweep
              ? <path d={g.sweep} strokeWidth={width} fill="none" />
              : <line x1={g.from![0]} y1={g.from![1]} x2={head.bx} y2={head.by} strokeWidth={width} />}
            <polygon points={head.points} strokeWidth={kind === "success" ? 4 : 2} />
          </g>
        );
      })}
      {/* The line: two guards and two tackles around the center. */}
      {[138, 178, 258, 298].map((x) => <circle key={x} cx={x} cy={300} r={9} strokeWidth={2} className="fill-card stroke-line-strong" />)}
      <rect x={209} y={291} width={18} height={18} rx={3} strokeWidth={2} className="fill-card stroke-line-strong" />
      <circle cx={218} cy={436} r={7} className="fill-ink-2" />
      {rows.map((r) => {
        const g = FAN[r.concept];
        const [x, y] = g.chip;
        const value = kind === "success" ? formatRate(r.open, r.n) : formatRate(r.n, r.n > 0 ? total : 0);
        const count = r.n === 0 ? "0 carries" : kind === "success" ? `${r.open} of ${r.n}` : carries(r.n);
        const cls = r.n === 0 ? (kind === "success" ? CHIP.none : SHARE_CHIP.none) : kind === "success" ? CHIP[r.tier] : SHARE_CHIP[r.shareTier];
        return <Chip key={r.concept} x={x} y={y} name={g.label} value={value} count={count} className={cls} width={CHIP_W} />;
      })}
    </svg>
  );
}
