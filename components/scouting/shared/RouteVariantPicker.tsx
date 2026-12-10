"use client";
import type { RouteType } from "../../../lib/types";
import { routeVariantSpec, routeVariantsFor, type RouteVariantBoard } from "../../../lib/scouting/routeVariants";
import { ROUTE_LABELS } from "./chartingConstants";
import type { UseRouteVariantReturn } from "./hooks/useRouteVariant";
import { Choice } from "./boardParts";

// Every board: a choice made is green (the user, 2026-12-03); the buttons are boardParts.tsx's Choice (F5).

interface Props {
  route: RouteType | null;
  variant: UseRouteVariantReturn;
  /** Which board it's on: a few sub-routes are one board's only (Scramble Drill, QB). */
  board: RouteVariantBoard;
  /** Kept for the callers: both accents are green. */
  accent: "blue" | "green";
  /** Full-height (40px) buttons, to match a logger whose other buttons are; otherwise the dense 36px. */
  tall?: boolean;
  /** Called with the sub-route clicked, after it is set (the WR, TE and RB boards: Love of the Game sets Got Open to No). */
  onPick?: (key: string) => void;
}

/**
 * The sub-route row under the route buttons (lib/scouting/routeVariants.ts):
 * the route's default is already lit, so a typical route needs no extra
 * click. Other starts unpicked and is outlined in amber until a pick.
 * Depth sub-routes show PFF's yard band.
 */
export default function RouteVariantPicker({ route, variant, board, tall = false, onPick }: Props) {
  if (!route) return null;
  const specs = routeVariantsFor(route, board);
  const unpicked = variant.missing(route);
  const name = ROUTE_LABELS[route];
  return (
    <div role="group" aria-label={`${name} type`} className="mt-2 flex flex-wrap items-center gap-1.5">
      <span className={`mr-1 text-[13px] ${unpicked ? "text-gold" : "text-ink-3"}`}>{name} type</span>
      {specs.map((spec) => {
        const on = variant.value === spec.key;
        return (
          <Choice key={spec.key} on={on} dense={!tall} needed={unpicked} onClick={() => { variant.set(spec.key); onPick?.(spec.key); }}
            title={spec.yards ? `${spec.label}: ${spec.yards} yards (PFF depth)` : spec.label}>
            {spec.label}
            {spec.yards && <span className={`ml-1 text-[12px] font-normal ${on ? "text-white/80" : "text-ink-3"}`}>{spec.yards}</span>}
          </Choice>
        );
      })}
      {unpicked && <span className="text-[12px] text-gold">pick one to log</span>}
      {variant.legacy && variant.value === null && (
        <span className="text-[12px] text-ink-3">charted before sub-routes · optional</span>
      )}
    </div>
  );
}

/** Play-list mark: the route's sub-route, short. Nothing for a route charted before sub-routes. */
export function RouteVariantMark({ route, variant }: { route: RouteType | null; variant: string | null | undefined }) {
  const spec = routeVariantSpec(route, variant);
  if (!spec) return null;
  return <span className="whitespace-nowrap text-ink-3" title={`${spec.label}${spec.yards ? ` (${spec.yards} yds)` : ""}`}>{spec.short}</span>;
}
