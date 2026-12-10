// A roster, shown one way everywhere (2026-12-06): a card per room (QB, RB, WR, TE) with its rank in the league in
// Barlow, a hairline per player, and a Picks card banded by season. Built for the shared roster page in follow-up
// F6 and moved here so the League page's own roster, another owner's roster and User Scout read the same as the
// page a friend opens. The share page passes plain names and nothing else; the app's rosters add what is the
// user's own (contract chips, Danger, the stance and hold pills).
import type { ReactNode } from "react";
import { CARD } from "../scouting/shared/look";

/** The rooms and the picks side by side: five across on a wide screen, down to one on a phone. */
export const ROSTER_GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5";

/** Where a player sits on the roster, in the order the app's rosters list them. */
export type RosterRole = "starter" | "bench" | "ir" | "taxi";
export const ROSTER_ROLE_ORDER: Readonly<Record<RosterRole, number>> = { starter: 0, bench: 1, ir: 2, taxi: 3 };
const ROLE_BAND: Readonly<Record<RosterRole, string>> = { starter: "Starters", bench: "Bench", ir: "IR", taxi: "Taxi" };
const ROLES = (Object.keys(ROSTER_ROLE_ORDER) as RosterRole[]).sort((a, b) => ROSTER_ROLE_ORDER[a] - ROSTER_ROLE_ORDER[b]);
/** The band over a group of rows (a role in a room, a season of picks). */
const BAND = "flex items-baseline justify-between gap-2 border-t border-line bg-raised/40 px-4 py-1.5 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3";

/** A player's spot on a Sleeper roster (a starter on IR or taxi can't happen: Sleeper keeps the lists apart). */
export function rosterRole(roster: { starters?: readonly string[] | null; reserve?: readonly string[] | null; taxi?: readonly string[] | null }, id: string): RosterRole {
  if (roster.starters?.includes(id)) return "starter";
  if (roster.reserve?.includes(id)) return "ir";
  if (roster.taxi?.includes(id)) return "taxi";
  return "bench";
}

function ordinalRank(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/** One room's card (or the picks'): the title with its rank in the league, then its rows under a hairline each. */
export function RoomCard({ label, title, rank, teamCount, facts, children, heading: Heading = "h3" }: {
  label: string;
  title: string;
  /** The title's level: h2 on a page whose only heading above is the page title. */
  heading?: "h2" | "h3";
  /** 1 = the most value at this position in the league; 0 or less = no rank. Left out: no rank shown (the picks). */
  rank?: number | null;
  teamCount?: number;
  facts: ReactNode;
  children: ReactNode;
}) {
  const ranked = rank != null && rank > 0;
  return (
    <section aria-label={label} className={`${CARD} flex min-w-0 flex-col overflow-hidden`}>
      <div className="px-4 pb-3 pt-3.5">
        <div className="flex items-baseline justify-between gap-3">
          <Heading className="text-[16px] font-semibold text-ink">{title}</Heading>
          {rank !== undefined && (
            <span
              className="whitespace-nowrap text-[12px] text-ink-3"
              title={ranked ? `${ordinalRank(rank)} most ${title} value${teamCount ? ` of ${teamCount} teams` : ""}` : "No rank"}
            >
              <span className="font-display text-[22px] font-bold leading-none tabular-nums text-ink">{ranked ? `#${rank}` : "—"}</span>
              {ranked && teamCount ? <> of {teamCount}</> : null}
            </span>
          )}
        </div>
        <div className="mt-1 text-[12px] text-ink-3">{facts}</div>
      </div>
      {children}
    </section>
  );
}

/** A room's "Value 18,387 · Age 24.6" line. */
export function RoomFacts({ totalValue, avgAge }: { totalValue: number; avgAge: number | null }) {
  return (
    <>
      Value <span className="font-medium tabular-nums text-ink-2">{totalValue.toLocaleString()}</span>
      {avgAge != null && <> · Age <span className="font-medium tabular-nums text-ink-2">{avgAge.toFixed(1)}</span></>}
    </>
  );
}

/** The rows of a room. */
export function RosterRows({ children }: { children: ReactNode }) {
  return <ol>{children}</ol>;
}

/** A room's players under a band per role (Starters, Bench, IR, Taxi), each band in the order given. The app's
 *  rosters read this way; the shared page lists a room by value with the role under each name. */
export function RoleGroups<T extends { role: RosterRole }>({ players, children }: {
  players: readonly T[];
  children: (player: T) => ReactNode;
}) {
  return (
    <>
      {ROLES.map((role) => {
        const group = players.filter((p) => p.role === role);
        if (group.length === 0) return null;
        return (
          <div key={role}>
            <div className={BAND}>
              <span>{ROLE_BAND[role]}</span>
              <span className="font-medium tabular-nums">{group.length}</span>
            </div>
            <ol aria-label={ROLE_BAND[role]}>{group.map(children)}</ol>
          </div>
        );
      })}
    </>
  );
}

/** One player: his name and value, then what there is to say about him on one line: where he sits (the shared
 *  page), or the app's chips with its pills pushed to the right (onto their own line when the card is too narrow). */
export function RosterRow({ name, role, value, chips, controls }: {
  name: ReactNode;
  /** "Starter" / "Bench" / …, where the rows aren't under a band that says it. */
  role?: string;
  value: number;
  /** Contract chips, Danger. */
  chips?: ReactNode;
  /** The stance and hold pills. */
  controls?: ReactNode;
}) {
  return (
    <li className="flex min-h-11 flex-col justify-center border-t border-line px-4 py-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] font-medium text-ink">{name}</span>
        <span className="whitespace-nowrap text-[13px] tabular-nums text-ink-2">{value.toLocaleString()}</span>
      </div>
      {/* Nothing to say (no deal on file, a read-only view): the line isn't there. */}
      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 empty:hidden">
        {role && <span className="text-[12px] text-ink-3">{role}</span>}
        {chips}
        {controls && <span className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">{controls}</span>}
      </div>
    </li>
  );
}

/** A room or a draft with nothing in it. */
export function RosterEmpty({ children }: { children: ReactNode }) {
  return <div className="border-t border-line px-4 py-3 text-[13px] text-ink-3">{children}</div>;
}

/** On the Roster Crunch list: has to be cut or traded before next season. Sized like the contract chips beside it. */
export function DangerChip() {
  return (
    <span
      title="On this league's Roster Crunch list: has to be cut or traded before next season"
      className="shrink-0 whitespace-nowrap rounded border border-bad/40 bg-bad/[.13] px-1 text-[12px] font-semibold text-bad"
    >
      Danger
    </span>
  );
}

export interface RosterPickLine {
  key: string;
  /** "1.04" for a pick whose slot is known, else "1st" / "2nd" / … */
  label: string;
  /** Whose pick it was first; null = the team's own. */
  from: string | null;
  /** A kicker pick (startup draft plan S3): the kicker who stands for it, shown in place of whose it was. */
  kicker?: string | null;
}

/** The team's picks, a band per season. */
export function PicksCard({ count, years, heading }: {
  count: number;
  years: ReadonlyArray<{ year: string; picks: readonly RosterPickLine[] }>;
  heading?: "h2" | "h3";
}) {
  return (
    <RoomCard
      label="Draft picks"
      title="Picks"
      heading={heading}
      facts={<><span className="font-medium tabular-nums text-ink-2">{count}</span> pick{count === 1 ? "" : "s"} owned</>}
    >
      {years.length === 0 ? (
        <RosterEmpty>No picks</RosterEmpty>
      ) : (
        years.map(({ year, picks }) => (
          <div key={year}>
            <div className={BAND}>{year}</div>
            <ul>
              {picks.map((pick) => (
                <li key={pick.key} className="flex min-h-9 items-center justify-between gap-2 border-t border-line px-4 py-1">
                  <span className="whitespace-nowrap text-[13px] font-medium tabular-nums text-ink">{pick.label}</span>
                  <span className="truncate text-[12px] text-ink-3">{pick.kicker ? `K ${pick.kicker}` : pick.from ? `via ${pick.from}` : "Own"}</span>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </RoomCard>
  );
}
