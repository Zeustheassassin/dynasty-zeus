"use client";
// Outlook on the one-league page (site revamp R5): the standings with each team's odds and a power column, and the
// Season Simulator opening inside it. Takes the place of the Standings and Season Simulator tabs; Power Rankings'
// own tab retired in R3 and its read is the Power column here (L-13).
//
// Order: the league's standings, teams under the playoff line ranked by Max PF (lib/helpers/standings.ts). When the
// user is out of it (under 1% to make the playoffs), every team is listed by Max PF, lowest first (L-17: "anywhere
// standings show, if the user is out of playoff contention list by reverse Max PF").
import { useMemo } from "react";
import DataTable, { type Column } from "../../ui/DataTable";
import { Avatar } from "../../ui/Media";
import { Chip, SubRow } from "./Bars";
import { orderStandingsForDisplay } from "../../../lib/helpers/standings";
import { ordinal } from "../../../lib/helpers";
import Button from "../../ui/Button";
import Note from "../../ui/Note";
import { simAgeLabel, simScheduleText, simStaleAfterMs } from "../../../lib/helpers/simSchedule";
import { useMinuteClock } from "../../../lib/hooks/useMinuteClock";
import type { SimOdds } from "../../../lib/helpers/direction/appDirections";
import type { TeamDirection } from "../../../lib/helpers/direction/teamDirection";
import type { StandingRow } from "../leagueHubTypes";

export interface OutlookRow {
  rosterId: number;
  ownerId: string;
  name: string;
  avatar: string | null;
  wins: number;
  losses: number;
  ties: number;
  pf: number;
  maxPf: number;
  /** Where the team's lineup ranks for the season in play (the projection model, via Direction). */
  power: number | null;
  playoff: number | null;
  title: number | null;
  direction: TeamDirection | null;
  mine: boolean;
}

/** Under this playoff chance (percent) the user is out of it, and the standings go by Max PF, lowest first. */
export const OUT_OF_IT_ODDS = 1;

export function outlookRows({
  standings, playoffTeams, names, avatars, odds, directions, myRosterId,
}: {
  standings: readonly StandingRow[];
  playoffTeams: number;
  names: Record<string, string>;
  avatars: Record<string, string | null>;
  odds: SimOdds | null;
  directions: Map<number, TeamDirection> | null;
  myRosterId: number | null;
}): { rows: OutlookRow[]; outOfIt: boolean } {
  const mine = myRosterId != null ? odds?.odds.get(myRosterId)?.playoff ?? null : null;
  const outOfIt = mine != null && mine < OUT_OF_IT_ODDS;
  const ordered = outOfIt
    ? [...standings].sort((a, b) => (Number(a.max_pf) || 0) - (Number(b.max_pf) || 0))
    : orderStandingsForDisplay([...standings], playoffTeams);
  const rows = ordered.map((s): OutlookRow => {
    const rid = Number(s.roster_id);
    const o = odds?.odds.get(rid);
    const d = directions?.get(rid) ?? null;
    return {
      rosterId: rid,
      ownerId: String(s.owner_id ?? ""),
      name: names[s.owner_id] || names[String(rid)] || `Team ${rid}`,
      avatar: avatars[s.owner_id] ?? null,
      wins: Number(s.wins) || 0,
      losses: Number(s.losses) || 0,
      ties: Number(s.ties) || 0,
      pf: Number(s.fpts) || 0,
      maxPf: Number(s.max_pf) || 0,
      power: d?.years?.[0]?.rank ?? null,
      playoff: o ? o.playoff : null,
      title: o ? o.title : null,
      direction: d,
      mine: rid === myRosterId,
    };
  });
  return { rows, outOfIt };
}

const pct = (x: number | null) => (x == null ? "–" : x >= 99.5 ? "99%+" : x > 0 && x < 1 ? "<1%" : `${Math.round(x)}%`);
const record = (r: OutlookRow) => `${r.wins}–${r.losses}${r.ties ? `–${r.ties}` : ""}`;

export function outlookSummary(rows: readonly OutlookRow[], outOfIt: boolean): string {
  const i = rows.findIndex((r) => r.mine);
  const me = rows[i];
  if (!me) return rows.length ? `${rows.length} teams` : "";
  const parts = [outOfIt ? `Out of it at ${record(me)}` : `${ordinal(i + 1)} at ${record(me)}`];
  if (me.playoff != null && !outOfIt) parts.push(`${pct(me.playoff)} to make the playoffs`);
  if (me.power != null) parts.push(`power ${ordinal(me.power)}`);
  return parts.join(" · ");
}

/** The line under the standings: when the odds were run, and a Re-run (site revamp R6: the sims run on their own). */
export function OddsRunLine({ oddsAt, inSeason, rerunning, rerunFailed, onRerun }: {
  oddsAt: number | null;
  inSeason: boolean;
  rerunning: boolean;
  rerunFailed: boolean;
  onRerun: (() => void) | null;
}) {
  const now = useMinuteClock();
  const stale = oddsAt != null && now - oddsAt > simStaleAfterMs(inSeason);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-[13px] text-ink-3 sm:px-5">
      <span className="inline-flex items-center gap-1">
        {rerunning
          ? "Running this league's sim…"
          : oddsAt == null
            ? "Live odds until this league's first saved run (it runs on its own within the hour)."
            : <>Odds from the sim run <span className={stale ? "font-semibold text-bad" : "text-ink-2"}>{simAgeLabel(oddsAt, now)}</span>{rerunFailed ? <span className="text-bad"> · the re-run didn&apos;t finish</span> : null}</>}
        <Note label="When the sims run" heading="When the sims run">{simScheduleText(inSeason)} Re-run runs this league now.</Note>
      </span>
      {onRerun && (
        <Button size="sm" variant="secondary" onClick={onRerun} disabled={rerunning}>{rerunning ? "Running…" : "Re-run"}</Button>
      )}
    </div>
  );
}

export default function OutlookSection({
  rows, outOfIt, playoffTeams, simOpen, onToggleSim, simulator, simSummary, runLine, yearsRow,
}: {
  rows: readonly OutlookRow[];
  outOfIt: boolean;
  playoffTeams: number;
  simOpen: boolean;
  onToggleSim: () => void;
  simulator: React.ReactNode;
  simSummary: string;
  /** When the odds were run, with the Re-run (OddsRunLine). */
  runLine?: React.ReactNode;
  /** Three years out (stage W7), a row of its own above the Season Simulator. */
  yearsRow?: React.ReactNode;
}) {
  const columns = useMemo((): Column<OutlookRow & { place: number }>[] => [
    {
      id: "team", label: "Team",
      render: (r) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="w-5 shrink-0 text-right tabular-nums text-ink-3">{r.place}</span>
          <Avatar avatar={r.avatar} name={r.name} size={26} round />
          <span className="min-w-0 truncate font-semibold text-ink">{r.mine ? `${r.name} (you)` : r.name}</span>
        </span>
      ),
      sortValue: (r) => r.place, firstDir: "asc",
    },
    { id: "dir", label: "Direction", core: false, render: (r) => (r.direction ? <Chip>{r.direction.label}{r.direction.chasing ? " · chasing" : ""}</Chip> : <span className="text-ink-3">–</span>) },
    { id: "rec", label: "Record", align: "right", render: (r) => record(r), sortValue: (r) => r.wins + r.ties / 2 },
    { id: "pf", label: "PF", align: "right", render: (r) => Math.round(r.pf).toLocaleString("en-US"), sortValue: (r) => r.pf },
    {
      id: "max", label: "Max PF", align: "right", render: (r) => Math.round(r.maxPf).toLocaleString("en-US"), sortValue: (r) => r.maxPf,
      note: "The most points the team could have scored with its best lineup every week. Teams under the playoff line are ranked by it, since their record has stopped mattering.",
    },
    {
      id: "power", label: "Power", align: "right", render: (r) => (r.power != null ? ordinal(r.power) : "–"), sortValue: (r) => r.power, firstDir: "asc",
      note: "Where the team's lineup ranks in the league for the season in play, from the projection model (rest of this season in season, next season after it), the bench counted for the weeks a starter is out.",
    },
    { id: "po", label: "Playoffs", align: "right", render: (r) => <span className="font-semibold">{pct(r.playoff)}</span>, sortValue: (r) => r.playoff },
    { id: "ti", label: "Title", align: "right", render: (r) => pct(r.title), sortValue: (r) => r.title },
  ], []);

  const placed = useMemo(() => rows.map((r, i) => ({ ...r, place: i + 1 })), [rows]);
  const cut = Math.min(playoffTeams, rows.length);

  return (
    <div>
      <div className="px-1 pt-1 sm:px-3">
        <DataTable
          id="league-outlook"
          label="Standings"
          columns={columns}
          rows={placed}
          rowKey={(r) => String(r.rosterId)}
          isMine={(r) => r.mine}
          rowClass={(r) => (!outOfIt && r.place === cut && cut < rows.length ? "border-b-2 border-b-gold/60" : "")}
          sortedNote={outOfIt ? "You're out of it: by Max PF, lowest first" : `Standings · the gold line is the playoff cut (${cut} teams)`}
          emptyText="The standings load with the league."
        />
      </div>
      {runLine}
      <div className="border-t border-line">
        {yearsRow}
        <SubRow id="sim" title="Season Simulator" summary={simSummary} open={simOpen} onToggle={onToggleSim}>
          {simulator}
        </SubRow>
      </div>
    </div>
  );
}
