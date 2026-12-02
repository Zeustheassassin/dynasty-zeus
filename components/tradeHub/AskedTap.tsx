"use client";
// ============================================================
// "He asked about him": one tap on a piece of the user's, on a Finder card
// or in the Calculator, notes that this owner asked about it (stage 28a of
// the 2026-11-30 Trade Finder rework plan; the user on V6: an owner asking
// what a pick would cost is worth logging). It is the same note the Owners
// tab keeps (hooks/useOwnerBook.ts useOwnerAsks, kind "asked", 45 days): the
// tap just saves the trip there. A second tap takes it off.
// ============================================================

export interface AskedTaps {
  /** Has this owner asked about this piece of the user's (a player's id, or a pick's label)? */
  asked: (rosterId: number, ref: string) => boolean;
  toggle: (rosterId: number, ref: string) => void;
}

export function AskedTap({ asked, onToggle, name, oppName }: { asked: boolean; onToggle: () => void; name: string; oppName: string }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      aria-pressed={asked}
      title={asked ? `Noted: ${oppName} asked about ${name}. Tap to take the note off.` : `Note that ${oppName} asked about ${name} (kept 45 days on the Owners tab)`}
      className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[12px] font-semibold transition ${asked
        ? "border-violet-500/60 bg-violet-500/15 text-violet-200"
        : "border-slate-700 text-slate-500 hover:border-violet-500/60 hover:text-violet-300"}`}
    >
      {asked ? "✓ He asked" : "He asked?"}
    </button>
  );
}
