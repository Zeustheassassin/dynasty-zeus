// The field of a QB's shared player page (/player/{token}; the user's approved mock-up, 2026-12-07): three depths
// by three sides, deep at the top and the line of scrimmage at the bottom, each box his on-target rate there with
// the count under it, coloured by where it sits among the charted QBs. Each depth's own total sits above its row.
// Drawn as one SVG so it scales with its card; no client code.
import { QB_SIDES, type QBDepth, type SharedQBReport } from "../../../lib/scouting/sharedPlayer";
import { CHIP, SHARE_CHIP, formatRate } from "./chartChip";

const X = [12, 152, 292], BOX_W = 132, BOX_H = 92;
const SIDE_LABEL = ["Left", "Middle", "Right"];
/** Top row first. */
const ROWS: { depth: QBDepth; label: string }[] = [
  { depth: "deep", label: "Deep · 20+ yards" },
  { depth: "mid", label: "Intermediate · 10–20" },
  { depth: "short", label: "Short · under 10" },
];

export default function FieldChart({ field, depthRows, label }: {
  field: SharedQBReport["field"];
  depthRows: SharedQBReport["depthRows"];
  /** What the chart is, for screen readers (the numbers are in the page's tables too). */
  label: string;
}) {
  const box = new Map(field.map((f) => [f.zone, f]));
  const depth = new Map(depthRows.map((d) => [d.depth, d]));
  return (
    <svg viewBox="0 0 436 460" role="img" aria-label={label} className="mx-auto block w-full max-w-[480px]">
      {SIDE_LABEL.map((t, i) => (
        <text key={t} x={X[i] + BOX_W / 2} y={20} fontSize={11.5} letterSpacing="0.07em" textAnchor="middle" className="fill-ink-3 font-bold uppercase">{t}</text>
      ))}
      {ROWS.map(({ depth: d, label: name }, r) => {
        const y = 54 + r * 132;
        const total = depth.get(d);
        return (
          <g key={d}>
            <text x={12} y={y - 9} fontSize={11.5} letterSpacing="0.07em" className="fill-ink-2 font-bold uppercase">{name}</text>
            <text x={424} y={y - 9} fontSize={11} textAnchor="end" className="fill-ink-2 font-medium">
              {total && total.n > 0 ? `${formatRate(total.open, total.n)} · ${total.open} of ${total.n}` : "0 throws"}
            </text>
            {QB_SIDES.map((side, i) => {
              const c = box.get(`${d}_${side}`) ?? { n: 0, open: 0, tier: "none" as const };
              return (
                <g key={side}>
                  <rect x={X[i]} y={y} width={BOX_W} height={BOX_H} rx={8} className={c.n === 0 ? SHARE_CHIP.none : CHIP[c.tier]} />
                  <text x={X[i] + BOX_W / 2} y={y + 47} fontSize={28} textAnchor="middle" className="fill-ink font-display font-bold">{formatRate(c.open, c.n)}</text>
                  <text x={X[i] + BOX_W / 2} y={y + 69} fontSize={12} textAnchor="middle" className="fill-ink-2 font-medium">{c.n > 0 ? `${c.open} of ${c.n}` : "0 throws"}</text>
                </g>
              );
            })}
          </g>
        );
      })}
      <line x1={12} y1={428} x2={424} y2={428} strokeWidth={2} strokeDasharray="4 5" className="stroke-line-strong" />
      <circle cx={218} cy={446} r={5} className="fill-ink-2" />
      <text x={232} y={450} fontSize={11.5} letterSpacing="0.07em" className="fill-ink-3 font-bold uppercase">Line of scrimmage</text>
    </svg>
  );
}
