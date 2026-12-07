"use client";
// ============================================================
// The user's stance on a player (Want / Avoid / Lower than market / the holds), the same in
// every league: one compact control for trade cards and roster rows (stage
// 25 of the 2026-11-30 Trade Finder rework plan; lib/helpers/generator/
// stances.ts holds what each one does). It replaced the per-league tag and
// No Interest pickers.
// ============================================================
import {
  STANCE_HINT, STANCE_LABEL, stanceDaysLeft, stanceHintFor, type Stance, type StanceEntry,
} from "../../lib/helpers/generator/stances";
import { PickerPill, PILL_TONE } from "./PickerPill";

// Want is good for you and Avoid / Lower than market bad (the site's three colours); a hold is neither.
const STANCE_TONE: Readonly<Record<Stance, keyof typeof PILL_TONE>> = {
  want: "good",
  avoid: "bad",
  low: "bad",
  hold30: "set",
  holdseason: "set",
  holddraft: "set",
  holdnext: "set",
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
  // A stance set where another list applied (a hold, on a player since traded away) still shows, so it can be changed.
  const shown = current && !options.includes(current) ? [current, ...options] : options;
  const days = entry ? stanceDaysLeft(entry) : null;
  const left = days != null ? ` · ${days}d` : "";
  return (
    <PickerPill
      value={current ?? ""}
      onChange={(v) => onChange(v ? (v as Stance) : null)}
      text={current ? `${STANCE_LABEL[current]}${left}` : "Stance"}
      tone={current ? STANCE_TONE[current] : "empty"}
      label={playerName ? `Your stance on ${playerName}` : "Your stance on this player"}
      title={entry ? stanceHintFor(entry) : "Your stance on this player, in every league"}
    >
      <option value="">{current ? "No stance" : "Stance…"}</option>
      {shown.map((s) => (
        <option key={s} value={s} title={STANCE_HINT[s]}>
          {STANCE_LABEL[s]}{s === current ? left : ""}
        </option>
      ))}
    </PickerPill>
  );
}
