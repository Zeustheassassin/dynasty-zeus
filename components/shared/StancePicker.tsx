"use client";
// ============================================================
// The user's stance on a player (Want / Avoid / Selling / Keep), the same in
// every league: one compact control for trade cards and roster rows (stage
// 25 of the 2026-11-30 Trade Finder rework plan; lib/helpers/generator/
// stances.ts holds what each one does). It replaced the per-league tag and
// No Interest pickers.
// ============================================================
import {
  STANCE_HINT, STANCE_LABEL, stanceDaysLeft, type Stance, type StanceEntry,
} from "../../lib/helpers/generator/stances";

const STANCE_TONE: Readonly<Record<Stance, string>> = {
  want: "text-emerald-300 border-emerald-800",
  avoid: "text-red-300 border-red-800",
  selling: "text-orange-300 border-orange-800",
  keep: "text-sky-300 border-sky-800",
  risk: "text-amber-300 border-amber-800",
  hold30: "text-sky-300 border-sky-700",
  holdseason: "text-sky-300 border-sky-700",
  holddraft: "text-sky-300 border-sky-700",
  holdnext: "text-sky-300 border-sky-700",
  low: "text-rose-300 border-rose-800",
};

interface StancePickerProps {
  /** The stance on him while it holds. */
  entry: StanceEntry | null;
  /** The stances offered here (a player on another roster: Want and Avoid). */
  options: readonly Stance[];
  /** null takes the stance off. */
  onChange: (stance: Stance | null) => void;
  playerName?: string;
}

export function StancePicker({ entry, options, onChange, playerName }: StancePickerProps) {
  const current = entry?.stance ?? null;
  // A stance set where another list applied (Keep, on a player since traded away) still shows, so it can be changed.
  const shown = current && !options.includes(current) ? [current, ...options] : options;
  const days = entry ? stanceDaysLeft(entry) : null;
  return (
    <select
      value={current ?? ""}
      onChange={(e) => onChange(e.target.value ? (e.target.value as Stance) : null)}
      aria-label={playerName ? `Your stance on ${playerName}` : "Your stance on this player"}
      title={current ? `${STANCE_HINT[current]}${days != null ? ` ${days} days left.` : ""}` : "Your stance on this player, in every league"}
      className={`shrink-0 max-w-full bg-slate-900 border rounded px-1 py-0.5 text-[12px] font-semibold focus:outline-none focus:border-blue-500 ${current ? STANCE_TONE[current] : "border-slate-700 text-slate-500"}`}
    >
      <option value="" className="text-slate-400">{current ? "No stance" : "Stance…"}</option>
      {shown.map((s) => (
        <option key={s} value={s} title={STANCE_HINT[s]} className="text-slate-200">
          {STANCE_LABEL[s]}{s === current && days != null ? ` · ${days}d` : ""}
        </option>
      ))}
    </select>
  );
}
