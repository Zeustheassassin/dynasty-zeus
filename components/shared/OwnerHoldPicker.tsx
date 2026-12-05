"use client";
// ============================================================
// An owner's hold on one of his players, in this league (the user,
// 2026-12-05; lib/helpers/generator/holds.ts): he won't trade him now (30
// days), this season, until after the NFL draft, or ever ("Don't bother").
// While it holds the Finder never asks him for that player in this league.
// Shown beside the stance on another owner's player on a Finder card and on
// his roster.
// ============================================================
import { holdDaysLeft, OWNER_HOLD_HINT, OWNER_HOLD_LABEL, OWNER_HOLDS, type OwnerHold, type OwnerHoldEntry } from "../../lib/helpers/generator/holds";

interface OwnerHoldPickerProps {
  /** His hold on the player while it holds. */
  entry: OwnerHoldEntry | null;
  /** null takes the hold off. */
  onChange: (hold: OwnerHold | null) => void;
  playerName?: string;
  ownerName?: string;
  /** The clock the days left are read on (the screen's own, read once). */
  now: number;
}

export function OwnerHoldPicker({ entry, onChange, playerName, ownerName, now }: OwnerHoldPickerProps) {
  const current = entry?.hold ?? null;
  const days = entry ? holdDaysLeft(entry.until, now) : null;
  const who = ownerName ?? "The owner";
  return (
    <select
      value={current ?? ""}
      onChange={(e) => onChange(e.target.value ? (e.target.value as OwnerHold) : null)}
      aria-label={playerName ? `${who}'s hold on ${playerName}` : `${who}'s hold on this player`}
      title={current
        ? `${OWNER_HOLD_HINT[current]}${days != null ? ` ${days} days left.` : ""}`
        : `Mark how ${who} sees this player: the Finder stops asking him for him in this league while it holds`}
      className={`shrink-0 max-w-full bg-slate-900 border rounded px-1 py-0.5 text-[12px] font-semibold focus:outline-none focus:border-blue-500 ${current ? "text-violet-300 border-violet-800" : "border-slate-700 text-slate-500"}`}
    >
      <option value="" className="text-slate-400">{current ? "No hold" : "His hold…"}</option>
      {OWNER_HOLDS.map((h) => (
        <option key={h} value={h} title={OWNER_HOLD_HINT[h]} className="text-slate-200">
          {OWNER_HOLD_LABEL[h]}{h === current && days != null ? ` · ${days}d` : ""}
        </option>
      ))}
    </select>
  );
}
