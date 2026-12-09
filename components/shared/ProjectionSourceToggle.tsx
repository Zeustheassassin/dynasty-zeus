"use client";
// ============================================================
// Consensus | Model — the lineup tools' projections (stage 12 of the
// 2026-11-29 prediction-model plan). One choice app-wide (the Lineup Coach,
// the Overview dot / To-Do, Gameday, the Simulator and its trade previews,
// User Scout), saved to the account since 2026-12-09 so every device and the
// server's saved odds follow it (the user: "If its set to Model in one
// location i want it to be model in all locations"); until the user picks,
// the switch rule picks (K4: the model once it matches the consensus over 4
// full live weeks, overall and at every position). The line under it says
// what's in use and how the two have graded on the live weeks.
// ============================================================
import { MATCH_TOLERANCE, MIN_LIVE_WEEKS, type LineupSource, type SwitchVerdict } from "../../lib/projections/lineupModel";
import type { LineupProjections } from "../../app/hooks/useLineupProjections";

const fmt = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(2));

/** What the pick reaches (the hover text beside the buttons). */
export const PICK_REACH = "Saved to your account, so it holds on every device. The lineup tools, the Simulator, its trade previews and your leagues' saved odds all read it; changing it re-runs your leagues' sims. The Trade Finder and Direction always read the model.";

/** One line on how the model and the consensus graded on the full live weeks, and what the rule says. */
export function verdictText(v: SwitchVerdict | null): string {
  if (!v) return "Reading the live grades…";
  const n = v.weeks.length;
  const score = n > 0 ? `Top-200 miss ${fmt(v.model.ALL)} model vs ${fmt(v.consensus.ALL)} consensus over ${n} full live week${n === 1 ? "" : "s"}` : "No full live week graded yet";
  if (v.passes) return `${score}: the model matches the consensus overall and at every position.`;
  if (n < MIN_LIVE_WEEKS) return `${score}; the switch rule waits for ${MIN_LIVE_WEEKS}.`;
  return `${score}; behind at ${v.behind.map((s) => (s === "ALL" ? "overall" : s)).join(", ")} (by more than ${MATCH_TOLERANCE}).`;
}

interface Props {
  lp: LineupProjections;
  /** One line under the buttons (default) or none. */
  compact?: boolean;
}

export default function ProjectionSourceToggle({ lp, compact = false }: Props) {
  if (!lp.enabled) return null;
  const pick = (s: LineupSource) => lp.setChoice(s === (lp.verdict?.passes ? "model" : "consensus") && lp.choice == null ? null : s);
  const status = lp.wanted === "model" && lp.active !== "model"
    ? lp.modelStatus === "loading" ? `Loading the model's week ${lp.week}… (consensus meanwhile)`
      : lp.modelStatus === "error" ? `Couldn't read the model's week ${lp.week} (${lp.modelError ?? "error"}): using the consensus.`
        : `The model hasn't saved week ${lp.week} yet: using the consensus.`
    : null;
  const savedAt = lp.active === "model" && lp.modelWeek?.takenAt
    ? new Date(lp.modelWeek.takenAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })
    : null;
  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] uppercase tracking-wide text-slate-500">Projections</span>
        <div className="flex rounded-full overflow-hidden border border-slate-700" role="radiogroup" aria-label="Projections the lineup tools use">
          {(["consensus", "model"] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={lp.wanted === s} onClick={() => pick(s)}
              className={`text-[12px] font-semibold px-2.5 py-0.5 transition ${lp.wanted === s
                ? s === "model" ? "bg-sky-900 text-sky-200" : "bg-slate-700 text-white"
                : "bg-slate-900 text-slate-500 hover:text-slate-300"}`}>
              {s === "model" ? "Model" : "Consensus"}
            </button>
          ))}
        </div>
        <span className="text-[12px] text-slate-500" title={PICK_REACH}>
          {lp.choice == null ? "default (switch rule)" : "your pick, on every device"}
          {lp.choice != null && (
            <button type="button" onClick={() => lp.setChoice(null)} className="ml-1 underline hover:text-slate-300">use the rule</button>
          )}
        </span>
      </div>
      {!compact && (
        <p className="text-[12px] text-slate-500">
          {status ?? (lp.active === "model"
            ? `Model + your calls, saved ${savedAt ?? "–"}; expected points = his line × his chance to play. `
            : "The app's consensus (RotoWire, FantasyPros, numberFire and ESPN, weighted). ")}
          {verdictText(lp.verdict)}
        </p>
      )}
    </div>
  );
}
