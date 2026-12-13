"use client";
// ============================================================
// Draft night's banner (stage 29 of the 2026-11-30 Trade Finder rework
// plan): on every screen while the user is on the clock in a rookie draft
// (the user's F6: every draft here is a slow draft, and the flag matters
// most on the clock). One line a draft: the pick, how long the clock has
// run, the top of the user's board there and what the pick is worth to them
// next to its price, with the draft's board and the Trade Finder one tap
// away. Reads the app's one watch (lib/DraftNightContext.tsx); nothing in
// Weeks 1–17, and nothing when the user isn't on the clock anywhere.
// A startup (startup draft plan S1) shows too, marked "Startup", with its
// Startup Board (S6: the live startup board) in place of the Live Draft Board
// (a rookie board) and Sleeper's draft room beside it.
// A practice draft he is on the clock in (practice draft plan P4) shows after
// the real ones, marked "Practice", with its board and no Sleeper link.
// ============================================================
import { useDraftNightState } from "../lib/DraftNightContext";
import { shareText } from "../lib/helpers/draftNight/draftNight";
import { clockText, sleeperDraftUrl } from "../lib/helpers/myDrafts";

/** Drafts listed before the rest fold into "and N more". */
const SHOWN = 3;

export default function DraftNightBanner({
  onOpenDraft, onOpenStartup, onOpenTrades, onOpenAllDrafts,
}: {
  onOpenDraft: (leagueId: string) => void;
  /** A startup's line: its league's Startup Board. */
  onOpenStartup?: (leagueId: string) => void;
  onOpenTrades: (leagueId: string) => void;
  onOpenAllDrafts: () => void;
}) {
  const { clock: real, practiceClock, live, watch } = useDraftNightState();
  const clock = [...real, ...practiceClock];
  if (clock.length === 0) return null;
  const now = watch.check?.checkedAt ?? 0;
  const others = live - real.length;
  const onlyPractice = real.length === 0;
  return (
    <section role="status" aria-label="Drafts you are on the clock in" className="mx-auto max-w-4xl px-4 pt-3">
      <div className="rounded-xl border border-emerald-600/70 bg-emerald-950/30 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[12px] font-bold uppercase tracking-wider text-emerald-300">
            On the clock{clock.length > 1 ? ` in ${clock.length} drafts` : onlyPractice ? " in a practice" : ""}
          </h2>
          <button onClick={onOpenAllDrafts} className="shrink-0 text-[12px] text-slate-400 transition hover:text-white">
            All my drafts{others > 0 ? ` (${others} more under way)` : ""} →
          </button>
        </div>
        <ul className="mt-1 space-y-1.5">
          {clock.slice(0, SHOWN).map((night) => {
            const { row } = night;
            const read = row.current ? night.reads.get(row.current.pickNo) ?? null : null;
            const waited = row.onClockSince ? ` · ${clockText(now - row.onClockSince)}` : "";
            return (
              <li key={row.draftId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="min-w-0 text-xs text-slate-200">
                  {row.practice && <span className="mr-1 rounded-full border border-amber-500/60 px-1.5 text-[11px] font-semibold text-amber-300">Practice</span>}
                  <span className="font-semibold text-white">{row.leagueName}</span>
                  {row.kind === "startup" && <span className="text-slate-400"> · Startup</span>}
                  {row.current ? ` · pick ${row.current.slot}` : ""}{waited}
                  {read && read.targets.length > 0 && (
                    <span className="text-slate-400"> · top of your board: {read.targets.slice(0, 3).map((t) => t.name).join(", ")}</span>
                  )}
                  {read && read.share !== 0 && (
                    <span className={read.share > 0 ? "text-emerald-300" : "text-amber-300"}> · {shareText(read.share)}</span>
                  )}
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {row.kind === "startup" && onOpenStartup && (
                    <button
                      onClick={() => onOpenStartup(row.leagueId)}
                      className="rounded-full border border-emerald-700 px-2 py-0.5 text-[12px] font-semibold text-emerald-200 transition hover:border-emerald-400 hover:text-white"
                    >
                      Startup Board
                    </button>
                  )}
                  {row.practice ? (
                    row.kind === "rookie" && (
                      <button
                        onClick={() => onOpenDraft(row.leagueId)}
                        className="rounded-full border border-emerald-700 px-2 py-0.5 text-[12px] font-semibold text-emerald-200 transition hover:border-emerald-400 hover:text-white"
                      >
                        Draft board
                      </button>
                    )
                  ) : row.kind === "startup" ? (
                    <a
                      href={sleeperDraftUrl(row.draftId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-full border border-emerald-700 px-2 py-0.5 text-[12px] font-semibold text-emerald-200 transition hover:border-emerald-400 hover:text-white"
                    >
                      Open in Sleeper ↗
                    </a>
                  ) : (
                    <button
                      onClick={() => onOpenDraft(row.leagueId)}
                      className="rounded-full border border-emerald-700 px-2 py-0.5 text-[12px] font-semibold text-emerald-200 transition hover:border-emerald-400 hover:text-white"
                    >
                      Draft board
                    </button>
                  )}
                  <button
                    onClick={() => onOpenTrades(row.leagueId)}
                    className="rounded-full border border-slate-600 px-2 py-0.5 text-[12px] font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
                  >
                    Trades
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        {clock.length > SHOWN && <p className="mt-1 text-[12px] text-slate-400">And {clock.length - SHOWN} more: All my drafts lists them.</p>}
      </div>
    </section>
  );
}
