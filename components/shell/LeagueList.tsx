"use client";
// The list of leagues (site revamp R1): the PC sidebar and the phone's league picker both show it.
// "All leagues" first, then every league in Sleeper order: avatar, name, a crown where the user
// is commissioner, a gold dot when there is a lineup to set there (12/03), and the league's grade.
// In the playoffs (12/16) a green trophy where the user is still alive (gold once champion), and the
// avatar and name dimmed where they missed the playoffs or have been knocked out.
import type { ShellLeague } from "./useShellLeagues";
import { myPlayoffTitle as playoffTitle } from "../../lib/helpers/playoffBracket";
import GradeBadge from "../ui/GradeBadge";
import { CrownIcon, TrophyIcon } from "./icons";
import { Avatar } from "../ui/Media";

const ROW = "flex w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[13px] transition-colors";

export default function LeagueList({
  leagues, selectedId, allSelected, disabled, onSelectAll, onSelect, rowHeight = "min-h-10",
}: {
  leagues: readonly ShellLeague[];
  /** The selected league (highlighted unless an all-leagues view is open). */
  selectedId: string | null;
  allSelected: boolean;
  disabled: boolean;
  onSelectAll: () => void;
  onSelect: (leagueId: string) => void;
  /** Row height: 40px on a computer, 44px on a phone. */
  rowHeight?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <button
        type="button"
        onClick={onSelectAll}
        disabled={disabled}
        aria-current={allSelected ? "page" : undefined}
        className={`${ROW} ${rowHeight} ${allSelected ? "bg-selected font-semibold text-white" : "text-ink-2 hover:bg-raised"} disabled:cursor-not-allowed disabled:opacity-40`}
      >
        <span className={`grid size-[26px] shrink-0 place-items-center rounded-lg text-[12px] font-semibold text-ink-2 ${allSelected ? "bg-line-strong" : "bg-selected"}`} aria-hidden="true">All</span>
        <span className="min-w-0 flex-1 truncate">All leagues</span>
        <span className="h-[22px] min-w-[22px] rounded-full bg-selected px-[7px] text-center font-display text-[14px] font-bold leading-[22px] text-ink-2">{leagues.length}</span>
      </button>
      <div className="px-2.5 pb-2 pt-3.5 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">Sleeper order</div>
      <nav aria-label="Leagues" className="flex flex-col gap-0.5">
        {leagues.map((league) => {
          const on = !allSelected && league.id === selectedId;
          // Playoffs (12/16): out of the title (or never in it) dims the avatar and name; still alive gets a trophy.
          const playoff = league.playoff;
          const out = playoff?.kind === "out" || playoff?.kind === "missed";
          const playoffWords = playoff ? playoffTitle(playoff) : null;
          return (
            <button
              key={league.id}
              type="button"
              onClick={() => onSelect(league.id)}
              disabled={disabled}
              aria-current={on ? "page" : undefined}
              className={`${ROW} ${rowHeight} ${on ? "bg-selected font-semibold text-white" : "text-ink-2 hover:bg-raised"} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <span className={`flex shrink-0 ${out ? "opacity-40 grayscale" : ""}`}>
                <Avatar avatar={league.avatar} name={league.name} size={26} />
              </span>
              <span className={`min-w-0 flex-1 truncate ${out && !on ? "text-ink-3" : ""}`} title={playoffWords ? `${league.name} · ${playoffWords}` : league.name}>
                {league.name}
                {out && <span className="sr-only">, {playoffWords}</span>}
              </span>
              {(playoff?.kind === "alive" || playoff?.kind === "champion") && (
                <span
                  className={`shrink-0 ${playoff.kind === "champion" ? "text-gold" : "text-good"}`}
                  role="img"
                  aria-label={playoffWords ?? undefined}
                  title={playoffWords ?? undefined}
                >
                  <TrophyIcon />
                </span>
              )}
              {league.awaitingRenewal && (
                <span className="shrink-0 text-[12px] font-normal text-ink-3" title="Last season's league: it hasn't renewed for the new season yet">Not renewed</span>
              )}
              {league.commissioner && (
                <span className="shrink-0 text-gold" title="You are commissioner" aria-label="You are commissioner" role="img"><CrownIcon /></span>
              )}
              {league.needsDoing > 0 && (
                <span
                  className="size-2 shrink-0 rounded-full bg-gold"
                  role="img"
                  aria-label={league.needsDoingTitle}
                  title={league.needsDoingTitle}
                />
              )}
              <GradeBadge grade={league.grade} title={league.gradeTitle} />
            </button>
          );
        })}
      </nav>
    </div>
  );
}
