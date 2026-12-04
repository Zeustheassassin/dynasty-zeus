"use client";
// The pieces Gameday's two tabs share (F3, 2026-12-04): the board of the user's matchups and the League tab draw
// counts, rows and opened lineups the same way. Moved here from GamedayBoard.tsx unchanged.
import React from "react";
import type { GamedayLineupRow, GamedayReserveRow, GamedayTeamView } from "../../lib/types";
import { starterPhase } from "../../lib/helpers/gamedayBoard";
import { lineupSlotLabel } from "../../lib/helpers/lineup";

export const pts = (n: number) => n.toFixed(1);

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" className={`shrink-0 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function CountCard({ label, value, tone, note }: { label: string; value: string | number; tone?: string; note?: string }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border border-line bg-card px-[18px] py-4">
      <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{label}</span>
      <span className={`font-display text-[38px] font-semibold leading-none tabular-nums ${tone ?? ""}`}>{value}</span>
      {note && <span className="-mt-1 truncate text-[12px] text-ink-3" title={note}>{note}</span>}
    </div>
  );
}

/** "2 live · 3 to play", or "Done" once a side's starters have all played. */
export function stillToPlay(team: GamedayTeamView): string {
  const parts: string[] = [];
  if (team.liveStarters > 0) parts.push(`${team.liveStarters} live`);
  if (team.upcomingStarters > 0) parts.push(`${team.upcomingStarters} to play`);
  return parts.length ? parts.join(" · ") : "Done";
}

/** A bench or taxi player: the starters' row, his position where a starter shows his slot. */
function ReserveRows({ label, rows, openPlayer }: { label: string; rows: GamedayReserveRow[]; openPlayer: (id: string) => void }) {
  if (rows.length === 0) return null;
  return (
    <>
      <div className="border-t border-line pb-1.5 pt-3 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{label}</div>
      {rows.map((row, i) => {
        const started = row.gameState === "Live" || row.gameState === "Final";
        return (
          <div key={`${label}-${row.playerId || i}`} className="grid grid-cols-[44px_minmax(0,1fr)_52px] items-center gap-x-2.5 border-t border-line py-2 text-[13px] sm:grid-cols-[48px_minmax(0,1fr)_auto_52px]">
            <span className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{row.player?.position ?? ""}</span>
            <span className="min-w-0">
              {row.player ? (
                <button type="button" onClick={() => openPlayer(row.playerId)} className="block max-w-full truncate text-left text-ink-2 hover:text-white">
                  {row.player.full_name}
                </button>
              ) : (
                <span className="text-ink-3">Unknown player</span>
              )}
              {row.player && (
                <span className={`block truncate text-[12px] sm:hidden ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>{starterPhase(row)}</span>
              )}
            </span>
            <span className={`hidden max-w-[150px] truncate text-[12px] sm:block ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>
              {row.player ? starterPhase(row) : ""}
            </span>
            <span className="text-right tabular-nums text-ink-2" title={started ? `Projected final ${pts(row.projectedFinal)}` : `Projected ${pts(row.projectedFinal)}`}>
              {started ? pts(row.actualPoints) : <span className="text-ink-3">{row.player && row.gameState !== "No game" ? pts(row.projectedFinal) : "–"}</span>}
            </span>
          </div>
        );
      })}
    </>
  );
}

/** One side's starting lineup (and its bench and taxi, when asked). */
export function LineupCard({ title, team, openPlayer, benches }: { title: string; team: GamedayTeamView; openPlayer: (id: string) => void; benches: boolean }) {
  return (
    <div className="rounded-[14px] border border-line bg-card px-[18px] py-4">
      <div className="mb-2.5 flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
        <span className="font-display text-[22px] font-semibold tabular-nums">{pts(team.actualPoints)}</span>
        <span className="text-[12px] text-ink-3">proj {team.projectedFinal.toFixed(0)}</span>
      </div>
      {team.starterRows.map((row: GamedayLineupRow, i) => {
        const started = row.gameState === "Live" || row.gameState === "Final";
        return (
          <div key={`${row.slot}-${row.playerId || i}`} className="grid grid-cols-[44px_minmax(0,1fr)_52px] items-center gap-x-2.5 border-t border-line py-2 text-[13px] sm:grid-cols-[48px_minmax(0,1fr)_auto_52px]">
            <span className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{lineupSlotLabel(row.slot)}</span>
            <span className="min-w-0">
              {row.player ? (
                <button type="button" onClick={() => openPlayer(row.playerId)} className="block max-w-full truncate text-left hover:text-white">
                  {row.player.full_name}
                </button>
              ) : (
                <span className="text-ink-3">Empty</span>
              )}
              {/* Phone: the game under the name, so the name keeps its room. */}
              {row.player && (
                <span className={`block truncate text-[12px] sm:hidden ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>{starterPhase(row)}</span>
              )}
            </span>
            <span className={`hidden max-w-[150px] truncate text-[12px] sm:block ${row.gameState === "Live" ? "font-semibold text-ink" : "text-ink-3"}`}>
              {row.player ? starterPhase(row) : ""}
            </span>
            <span className="text-right font-semibold tabular-nums" title={started ? `Projected final ${pts(row.projectedFinal)}` : `Projected ${pts(row.projectedFinal)}`}>
              {started ? pts(row.actualPoints) : <span className="font-normal text-ink-3">{row.player && row.gameState !== "No game" ? pts(row.projectedFinal) : "–"}</span>}
            </span>
          </div>
        );
      })}
      {benches && (
        <>
          <ReserveRows label="Bench" rows={team.benchRows} openPlayer={openPlayer} />
          <ReserveRows label="Taxi" rows={team.taxiRows} openPlayer={openPlayer} />
          {team.benchRows.length === 0 && team.taxiRows.length === 0 && (
            <p className="border-t border-line pt-3 text-[12px] text-ink-3">No bench players.</p>
          )}
        </>
      )}
    </div>
  );
}

/** An opened matchup: both lineups side by side, and both benches on request. */
export function OpenedMatchup({ titleA, a, titleB, b, openPlayer, children }: {
  titleA: string;
  a: GamedayTeamView;
  titleB: string;
  b: GamedayTeamView;
  openPlayer: (id: string) => void;
  /** Extra links after "Show the benches" (the board's "The whole league"). */
  children?: React.ReactNode;
}) {
  const [benches, setBenches] = React.useState(false);
  return (
    <div className="border-t border-line bg-ground p-5">
      <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr))]">
        <LineupCard title={titleA} team={a} openPlayer={openPlayer} benches={benches} />
        <LineupCard title={titleB} team={b} openPlayer={openPlayer} benches={benches} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <button type="button" aria-expanded={benches} onClick={() => setBenches((v) => !v)} className="text-[13px] font-semibold text-ink-2 hover:text-white">
          {benches ? "Hide the benches" : "Show the benches"}
        </button>
        {children}
      </div>
    </div>
  );
}
