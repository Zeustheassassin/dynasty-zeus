"use client";
import { memo } from "react";
import type { InjuryReportPlayer } from "./alertsPageHelpers";
import { POS_COLOR, injuryStatusStyle } from "./alertsPageHelpers";
import EmptyState from "../ui/EmptyState";
import InjurySummaryPanel from "./InjurySummaryPanel";

type InjuryTabProps = {
  injuryReportPlayers: InjuryReportPlayer[];
  currentNFLWeek: number;
  expandedInjuryId: string | null;
  setExpandedInjuryId: (id: string | null) => void;
  /** Players with a To-Do move still open — their rows link to the To-Do hub's By player view.
   *  The statuses shown here are untouched. */
  todoPlayerIds?: Set<string>;
  onSeeTodoMoves?: (playerId: string) => void;
};

function InjuryTab({
  injuryReportPlayers, currentNFLWeek, expandedInjuryId, setExpandedInjuryId, todoPlayerIds, onSeeTodoMoves,
}: InjuryTabProps) {
  return (
    <div>
      {injuryReportPlayers.length === 0 ? (
        <EmptyState>Load your leagues to see injury statuses here.</EmptyState>
      ) : (
        <div className="space-y-1.5">
          {injuryReportPlayers.map(({ player, playerId, leagues, startingLeagues, irLeagues, irEligibleLeagues }) => {
            const { cls: statusCls, label: statusLabel, title: statusTitle } = injuryStatusStyle(player);
            const byeWeek = Number(player.bye_week || 0);
            const byeWeeksOut = currentNFLWeek && byeWeek ? byeWeek - currentNFLWeek : null;
            const showBye = byeWeeksOut === 1 || byeWeeksOut === 2;
            const isExpanded = expandedInjuryId === playerId;
            const benchLeagues = leagues.filter(
              (l) => !startingLeagues.some((s) => s.id === l.id) && !irLeagues.some((s) => s.id === l.id)
            );
            // Leagues where the player isn't on IR yet but could be added right
            // now — used to ring the starting/bench chip red without touching
            // its starting/bench fill color.
            const irEligibleIds = new Set(irEligibleLeagues.map((l) => l.id));
            const hasMoves = !!onSeeTodoMoves && !!todoPlayerIds?.has(playerId);

            return (
              <div key={playerId} className="rounded-2xl border border-slate-800 overflow-hidden">
                <div className="flex items-stretch bg-slate-950/40">
                  <button
                    type="button"
                    onClick={() => setExpandedInjuryId(isExpanded ? null : playerId)}
                    aria-expanded={isExpanded}
                    className="min-w-0 flex-1 text-left px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:flex-nowrap hover:bg-slate-800/40 transition"
                  >
                    <span className={`w-6 text-[12px] font-bold shrink-0 ${POS_COLOR[player.position] ?? "text-slate-400"}`}>
                      {player.position}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white truncate">{player.full_name}</div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs text-slate-400">{player.team || "FA"}</span>
                        {startingLeagues.length > 0 && (
                          <span className="text-[12px] text-emerald-500">
                            Starting in {startingLeagues.length} {startingLeagues.length === 1 ? "league" : "leagues"}
                          </span>
                        )}
                      </div>
                    </div>
                    {/* On a phone the badges take a second line under the name, so the name isn't cut to a few letters. */}
                    <div className="flex w-full flex-wrap items-center gap-2 pl-9 sm:w-auto sm:shrink-0 sm:flex-nowrap sm:pl-0">
                      {showBye && (
                        <span className="text-[12px] font-semibold border border-purple-700 bg-purple-900/30 text-purple-300 px-2 py-0.5 rounded-lg">
                          Bye Wk {byeWeek}
                        </span>
                      )}
                      {leagues.length > 0 && (
                        <span className="text-[12px] font-semibold border border-slate-600 bg-slate-800/60 text-slate-300 px-2 py-0.5 rounded-lg whitespace-nowrap">
                          {startingLeagues.length > 0
                            ? `Starting ${startingLeagues.length}/${leagues.length}`
                            : `Owned ${leagues.length}`}
                        </span>
                      )}
                      {irEligibleLeagues.length > 0 && (
                        <span
                          className="text-[12px] font-semibold border border-red-800 bg-red-950/40 text-red-300 px-2 py-0.5 rounded-lg whitespace-nowrap"
                          title="Leagues on IR / leagues where this player is currently IR-eligible (excludes taxi squads, leagues whose settings don't allow their current status on IR, leagues whose IR is already full, and every league once his game this week has kicked off — Sleeper locks him until the week turns over)"
                        >
                          IR {irLeagues.length}/{irEligibleLeagues.length}
                        </span>
                      )}
                      <span className={`text-[12px] font-semibold border px-2 py-0.5 rounded-lg ${statusCls}`} title={statusTitle}>
                        {statusLabel}
                      </span>
                      <span aria-hidden="true" className={`ml-auto inline-block transition-transform duration-150 text-slate-600 text-xs sm:ml-0 ${isExpanded ? "rotate-180" : ""}`}>▼</span>
                    </div>
                  </button>
                  {hasMoves && (
                    <button
                      type="button"
                      onClick={() => onSeeTodoMoves?.(playerId)}
                      aria-label={`See moves for ${player.full_name} in To-Do`}
                      className="shrink-0 border-l border-slate-800 px-2.5 text-[12px] font-semibold text-blue-400 hover:bg-slate-800/40 hover:text-blue-300 transition whitespace-nowrap"
                    >
                      See moves
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <div className="border-t border-slate-800 bg-slate-900/60 px-4 py-3 space-y-2.5">
                    <InjurySummaryPanel player={player} />
                    {leagues.length === 0 ? (
                      <p className="text-xs text-slate-500">Not on any of your rosters.</p>
                    ) : (
                      <>
                        {startingLeagues.length > 0 && (
                          <div>
                            <div className="text-[12px] font-semibold uppercase tracking-[0.18em] text-emerald-500 mb-1.5">
                              In starting lineup
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {startingLeagues.map((l) => (
                                <span
                                  key={l.id}
                                  className={`text-xs border bg-emerald-950/40 text-emerald-300 px-2.5 py-1 rounded-xl ${
                                    irEligibleIds.has(l.id) ? "border-red-500" : "border-emerald-800/60"
                                  }`}
                                  title={irEligibleIds.has(l.id) ? "Eligible to be placed on IR in this league" : undefined}
                                >
                                  {l.name}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {benchLeagues.length > 0 && (
                          <div>
                            <div className="text-[12px] font-semibold uppercase tracking-[0.18em] text-slate-500 mb-1.5">
                              On bench
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {benchLeagues.map((l) => (
                                <span
                                  key={l.id}
                                  className={`text-xs border bg-slate-800/40 text-slate-400 px-2.5 py-1 rounded-xl ${
                                    irEligibleIds.has(l.id) ? "border-red-500" : "border-slate-700"
                                  }`}
                                  title={irEligibleIds.has(l.id) ? "Eligible to be placed on IR in this league" : undefined}
                                >
                                  {l.name}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {irLeagues.length > 0 && (
                          <div>
                            <div className="text-[12px] font-semibold uppercase tracking-[0.18em] text-red-500 mb-1.5">
                              On IR
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {irLeagues.map((l) => (
                                <span
                                  key={l.id}
                                  className="text-xs border border-red-800/60 bg-red-950/40 text-red-300 px-2.5 py-1 rounded-xl"
                                >
                                  {l.name}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default memo(InjuryTab);
