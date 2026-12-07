// The label every chart of the shared player page ends a branch or fills a box with (/player/{token}): what it is,
// its rate, and the count behind the rate. One look for the WR / TE route tree, the QB field and the RB run concepts.
import type { RadarTier } from "../../../lib/scouting/radarTier";

export const CHIP_W = 122, CHIP_H = 46;

/** A label coloured by where his rate sits among the charted prospects at his position. */
export const CHIP: Record<RadarTier, string> = {
  top: "fill-good/15 stroke-good",
  mid: "fill-gold/15 stroke-gold",
  bot: "fill-bad/15 stroke-bad",
  none: "fill-raised stroke-line-strong",
};
export const ARROW: Record<RadarTier, string> = {
  top: "fill-good stroke-good",
  mid: "fill-gold stroke-gold",
  bot: "fill-bad stroke-bad",
  none: "fill-slate-500 stroke-slate-500",
};
/** A share's label: one colour, since doing something a lot is neither good nor bad; blue when he does it more than most. */
export const SHARE_CHIP: Record<RadarTier, string> = {
  top: "fill-hue-sky/20 stroke-hue-sky",
  mid: "fill-raised stroke-line-strong",
  bot: "fill-card stroke-line-strong [stroke-dasharray:3_3]",
  none: "fill-card stroke-line-strong [stroke-dasharray:3_3]",
};
export const SHARE_ARROW = "fill-hue-sky stroke-hue-sky";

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
export function countFontSize(value: string, count: string, width: number = CHIP_W): number {
  const valueWidth = [...value].reduce((w, ch) => w + (ch === "." ? 4.6 : ch === "%" ? 13.2 : ch === "—" ? 11 : 9.7), 0);
  const room = width - 19 - valueWidth - 6;
  return Number(Math.max(8, Math.min(11, (11 * room) / (count.length * 5.7))).toFixed(1));
}

/** 2px for the smallest share up to 8px for his biggest. */
export const shareWidth = (share: number, maxShare: number): number => Number((2 + (maxShare > 0 ? share / maxShare : 0) * 6).toFixed(1));

export function Chip({ x, y, name, value, count, className, width = CHIP_W }: {
  x: number; y: number; name: string; value: string; count: string; className: string; width?: number;
}) {
  return (
    <g>
      <rect x={x} y={y} width={width} height={CHIP_H} rx={8} className={className} />
      <text x={x + 10} y={y + 17} fontSize={11.5} letterSpacing="0.07em" className="fill-ink-2 font-bold uppercase">{name}</text>
      <text x={x + 10} y={y + 38} fontSize={22} className="fill-ink font-display font-bold">{value}</text>
      <text x={x + width - 9} y={y + 37} fontSize={countFontSize(value, count, width)} textAnchor="end" className="fill-ink-2 font-medium">{count}</text>
    </g>
  );
}
