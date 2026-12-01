"use client";
// ============================================================
// The rebuilt Direction, shown (Finder rework stage 20). DirectionBadge is the
// label on a row or a tile; DirectionCard is the full read: what the team is,
// the lane, the three seasons, why the app chose it (the user's D9: the why
// comes before any way to disagree), and, on the user's own team, the lane
// they would rather run for the next 30 days.
// ============================================================
import { ordinal } from "../../lib/helpers/math";
import {
  directionColor, directionShort, directionText, LANE_LABEL, LANE_NOTE,
  type DirectionLane, type TeamDirection,
} from "../../lib/helpers/direction/teamDirection";

const LANES: readonly DirectionLane[] = ["push", "retool", "build", "sell"];
const pctText = (x: number): string => (x >= 10 || x === 0 ? `${Math.round(x)}%` : `${Math.round(x * 10) / 10}%`);

export function DirectionBadge({ direction, className = "" }: { direction: Pick<TeamDirection, "label" | "chasing" | "headline">; className?: string }) {
  return (
    <span
      title={direction.headline}
      className={`inline-flex max-w-full truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold ${directionColor(direction.label)} ${className}`}
    >
      {directionText(direction)}
    </span>
  );
}

interface DirectionCardProps {
  direction: TeamDirection;
  /** "market": the model's saves couldn't be read, so the lines are the market stand-in. */
  source?: "model" | "market";
  /** The user's own team: choosing a lane holds it for 30 days; null goes back to the app's read. */
  onChooseLane?: (lane: DirectionLane | null) => void;
  title?: string;
}

export function DirectionCard({ direction: d, source, onChooseLane, title = "Direction" }: DirectionCardProps) {
  const until = d.override?.until ? new Date(d.override.until).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{title}</div>
          <div className="mt-1 text-sm text-slate-200">{d.headline}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <DirectionBadge direction={d} className="py-1" />
          <span className="text-[11px] font-semibold text-slate-300">{directionShort(d)}</span>
        </div>
      </div>
      <p className="mt-1 text-[11px] text-slate-400">{LANE_NOTE[d.lane]}</p>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {d.years.map((y, k) => (
          <div key={y.season} className={`rounded-lg border px-2 py-1.5 ${y.season === d.targetYear ? "border-blue-700 bg-blue-950/30" : "border-slate-800 bg-slate-900/50"}`}>
            <div className="flex items-baseline justify-between gap-1">
              <span className="text-[11px] font-semibold text-slate-200">{y.season}</span>
              <span className="text-[10px] text-slate-500" title="How much this season counts when a trade is judged for this team">counts {d.weights[k]}%</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300">{ordinal(y.rank)} of {d.n}</div>
            <div className="text-[10px] text-slate-500" title={y.titleSource === "sim" ? "The Simulator's title odds" : "The title share this lineup strength projects to"}>
              {pctText(y.title)} {y.titleSource === "sim" ? "title odds" : "title share"}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {d.actions.map((action) => (
          <span key={action} className="rounded-full border border-blue-800 bg-blue-950/40 px-3 py-1 text-[11px] text-blue-200">{action}</span>
        ))}
      </div>

      <div className="mt-3">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Why</div>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-slate-400">
          {d.why.map((line) => <li key={line}>{line}</li>)}
          {source === "market" && <li>The model&apos;s saves couldn&apos;t be read, so lineup strength here comes from market values.</li>}
        </ul>
      </div>

      {onChooseLane && (
        <div className="mt-3 border-t border-slate-800 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              {d.override ? "Your call" : "Disagree? Pick the lane"}
            </div>
            <div className="flex gap-1.5">
              {LANES.map((lane) => (
                <button
                  key={lane}
                  type="button"
                  aria-pressed={d.lane === lane}
                  title={LANE_NOTE[lane]}
                  onClick={() => { if (lane !== d.lane) onChooseLane(d.override && lane === d.override.autoLane ? null : lane); }}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    d.lane === lane
                      ? "border-blue-500 bg-blue-950/50 text-blue-200"
                      : "border-slate-700 bg-slate-900/40 text-slate-400 hover:border-slate-500 hover:text-slate-300"
                  }`}
                >
                  {LANE_LABEL[lane]}
                </button>
              ))}
            </div>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {d.override
              ? <>Holds until {until ?? "you change it"}. The app reads {LANE_LABEL[d.override.autoLane]}.{" "}
                  <button type="button" onClick={() => onChooseLane(null)} className="text-blue-400 underline-offset-2 hover:underline">Use the app&apos;s read</button></>
              : "Your pick holds for 30 days in this league, then the app's read comes back."}
          </p>
        </div>
      )}
    </div>
  );
}
