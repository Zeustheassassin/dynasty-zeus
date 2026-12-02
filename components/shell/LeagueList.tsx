"use client";
// The list of leagues (site revamp R1): the PC sidebar and the phone's league picker both show it.
// "All leagues" first, then every league in Sleeper order: avatar, name, a crown where the user
// is commissioner, a gold dot when something needs doing there, and the league's grade.
import type { ShellLeague } from "./useShellLeagues";
import GradeBadge from "../ui/GradeBadge";
import { CrownIcon } from "./icons";

const leagueAvatarUrl = (avatar: string) => `https://sleepercdn.com/avatars/thumbs/${encodeURIComponent(avatar)}`;

function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
}

function Avatar({ league, on }: { league: ShellLeague; on: boolean }) {
  if (league.avatar) {
    // eslint-disable-next-line @next/next/no-img-element -- the app renders every image with a plain <img> (next.config.ts images.unoptimized)
    return <img src={leagueAvatarUrl(league.avatar)} alt="" width={26} height={26} loading="lazy" className="size-[26px] shrink-0 rounded-lg object-cover" />;
  }
  return (
    <span className={`grid size-[26px] shrink-0 place-items-center rounded-lg text-[12px] font-semibold text-ink-2 ${on ? "bg-line-strong" : "bg-selected"}`} aria-hidden="true">
      {initials(league.name)}
    </span>
  );
}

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
          return (
            <button
              key={league.id}
              type="button"
              onClick={() => onSelect(league.id)}
              disabled={disabled}
              aria-current={on ? "page" : undefined}
              className={`${ROW} ${rowHeight} ${on ? "bg-selected font-semibold text-white" : "text-ink-2 hover:bg-raised"} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <Avatar league={league} on={on} />
              <span className="min-w-0 flex-1 truncate" title={league.name}>{league.name}</span>
              {league.commissioner && (
                <span className="shrink-0 text-gold" title="You are commissioner" aria-label="You are commissioner" role="img"><CrownIcon /></span>
              )}
              {league.needsDoing > 0 && (
                <span
                  className="size-2 shrink-0 rounded-full bg-gold"
                  role="img"
                  aria-label={`${league.needsDoing} thing${league.needsDoing === 1 ? "" : "s"} to do`}
                  title={`${league.needsDoing} thing${league.needsDoing === 1 ? "" : "s"} to do`}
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
