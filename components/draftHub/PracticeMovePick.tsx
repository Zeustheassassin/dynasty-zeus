"use client";
// ============================================================
// Move a pick in a practice draft (practice draft plan P4, 2026-12-12).
// ============================================================
// The user trades startup picks "galore": a practice lets a pick still to
// come change teams by hand, as a pick trade would. Shared by the Startup
// Board's practice (components/draftHub/PracticeStartup.tsx's bar) and the
// Live Draft Board's (PracticeRookie.tsx). The move lives in the practice
// only: nothing is logged, saved or sent. A trade of startup picks valued in
// Trade → Calculator can be made in the practice from there too.
// ============================================================
import { useState } from "react";
import Button from "../ui/Button";

export interface MovablePick {
  pickNo: number;
  slot: string;
  /** Who holds it now. */
  holder: number;
}

export interface MovedPick {
  slot: string;
  /** The team whose column it is, and who holds it now. */
  from: number;
  to: number;
}

const SELECT_CLASS = "h-11 rounded-[9px] border border-line-strong bg-ground px-2 text-[13px] text-ink sm:h-8";

export function PracticeMovePick({ picks, teams, moved, teamName, onMove }: {
  /** The picks still to come, in order. */
  picks: readonly MovablePick[];
  /** Every team in the practice. */
  teams: readonly number[];
  /** The picks held by a team other than the one whose column they are (moved here, or traded in the real draft). */
  moved: readonly MovedPick[];
  teamName: (rosterId: number) => string;
  /** Returns why not, or null when moved. */
  onMove: (pickNo: number, toRosterId: number) => string | null;
}) {
  const [pickNo, setPickNo] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const chosen = picks.find((p) => p.pickNo === pickNo) ?? picks[0] ?? null;
  const targets = teams.filter((t) => t !== chosen?.holder);
  const toTeam = to != null && targets.includes(to) ? to : targets[0] ?? null;
  return (
    <details className="mt-3 text-[13px]">
      <summary className="cursor-pointer text-ink-2 hover:text-white">
        Move a pick{moved.length ? ` (${moved.length} changed hands)` : ""}
      </summary>
      <div className="mt-2 space-y-2">
        <p className="text-[12px] text-ink-3">
          As a trade of it would: the pick changes teams in this practice only. Back, Undo and Start over keep it; move it back to undo it.
        </p>
        {chosen ? (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5">
              <span className="text-ink-3">Pick</span>
              <select aria-label="Pick to move" className={SELECT_CLASS} value={chosen.pickNo}
                onChange={(e) => { setPickNo(Number(e.target.value)); setNote(null); }}>
                {picks.map((p) => <option key={p.pickNo} value={p.pickNo}>{p.slot} · {teamName(p.holder)}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-ink-3">to</span>
              <select aria-label="Team to move it to" className={SELECT_CLASS} value={toTeam ?? ""}
                onChange={(e) => { setTo(Number(e.target.value)); setNote(null); }}>
                {targets.map((t) => <option key={t} value={t}>{teamName(t)}</option>)}
              </select>
            </label>
            <Button size="sm" disabled={toTeam == null} onClick={() => {
              if (toTeam == null) return;
              const why = onMove(chosen.pickNo, toTeam);
              setNote(why ?? `${chosen.slot} is ${teamName(toTeam) === "You" ? "yours" : `${teamName(toTeam)}'s`} now.`);
            }}>
              Move it
            </Button>
          </div>
        ) : (
          <p className="text-[12px] text-ink-3">Every pick is made.</p>
        )}
        {note && <p role="status" className="text-[12px] text-ink-2">{note}</p>}
        {moved.length > 0 && (
          <ul className="text-[12px] text-ink-3">
            {moved.map((m) => (
              <li key={m.slot}>{m.slot}: {teamName(m.from)} → {teamName(m.to)}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
