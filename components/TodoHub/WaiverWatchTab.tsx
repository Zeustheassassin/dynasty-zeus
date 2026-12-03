"use client";
import { useMemo } from "react";
import type { LeagueOverviewEntry, SleeperLeague, SleeperPlayer, SleeperUser } from "../../lib/types";
import type { ActionAppTab } from "../../lib/helpers/actionQueue";
import {
  buildWaiverWatch, WAIVER_FOCUS_LABEL, type DropCandidate, type WaiverBreakout, type WaiverFocus, type WaiverRiser,
} from "../../lib/helpers/waiverWatch";
import { useWeeklyValueRisers } from "../../hooks/useWeeklyValueRisers";
import { useModelJumps } from "../../hooks/useModelJumps";
import { hubSeason } from "../../lib/projections/hubRows";
import { baseWeeksLabel, type ModelJump } from "../../lib/projections/modelJumps";
import { POS_COLOR, STATUS_CLASSES } from "../../lib/uiTheme";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import PlayoffOddsBadge from "../ui/PlayoffOddsBadge";
import SleeperLink from "./SleeperLink";

// ============================================================
// To-Do hub → Waiver Watch: one card per league, the two free agents whose
// value rose most this week beside the user's two lowest-value players
// (lib/helpers/waiverWatch.ts), in the user's Sleeper league order. A pickup
// worth more than the lowest player is highlighted, and each league shows the
// user's playoff odds. Read-only — no Done marks. Stage 17 (prediction
// model): a Breakout badge on a riser the model sees breaking out, and up to
// two more free agents it sees breaking out (useModelJumps), in season.
// Site revamp R15b: each league's list follows the user's Direction there
// (points now / young players only / both, shown on the card), and a young
// player the user's scouting grade likes never shows under "Your lowest".
// ============================================================

interface WaiverWatchTabProps {
  user: SleeperUser;
  leagues: SleeperLeague[];
  players: Record<string, SleeperPlayer>;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** The user's playoff odds per league (null = never simulated). */
  playoffOdds: Record<string, number | null>;
  overviewLoaded: boolean;
  /** A regular-season week is under way or ahead: the model's breakouts are read. */
  isInSeason: boolean;
  onOpenInApp: (leagueId: string, tab: ActionAppTab) => void;
  /** League id → what its list looks for, from the user's Direction there (R15b); a league left out is a mix. */
  focus?: Record<string, WaiverFocus>;
  /** Young players the user's scouting grade likes: never under "Your lowest". */
  keepIds?: ReadonlySet<string>;
}

const FOCUS_TITLE: Record<WaiverFocus, string> = {
  production: "You're pushing here: only free agents the model sees scoring more now",
  youth: "You're building, selling or tanking here: young players only (first three seasons, or 24 or younger)",
  mix: "Rising value and breakouts both",
};

const jumpTitle = (jump: ModelJump) =>
  `The model's line for him: ${jump.from.toFixed(1)} a game over ${baseWeeksLabel(jump.baseWeeks)} → ${jump.to.toFixed(1)} for week ${jump.week} (default scoring, given he plays)`;

function BreakoutBadge({ jump }: { jump: ModelJump }) {
  return (
    <span className={`shrink-0 text-[12px] font-semibold border rounded px-1.5 py-px ${STATUS_CLASSES.good}`} title={jumpTitle(jump)}>
      Breakout
    </span>
  );
}

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function PlayerLabel({ player, id }: { player: SleeperPlayer | undefined; id: string }) {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      {player && <span className={`text-[12px] font-bold ${POS_COLOR[player.position] ?? "text-slate-400"}`}>{player.position}</span>}
      <span className="truncate text-sm text-slate-100">{player?.full_name ?? id}</span>
      <span className="shrink-0 text-[12px] text-slate-500">{player?.team || "FA"}</span>
    </span>
  );
}

function RiserRow({ riser, player, lowestName }: { riser: WaiverRiser; player: SleeperPlayer | undefined; lowestName: string | null }) {
  return (
    <li className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${riser.beatsLowest ? "border border-emerald-800/80 bg-emerald-950/30" : ""}`}>
      <div className="min-w-0 flex-1 space-y-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <PlayerLabel player={player} id={riser.playerId} />
          {riser.breakout && <BreakoutBadge jump={riser.breakout} />}
        </span>
        {riser.beatsLowest && lowestName && (
          <div className="text-[12px] font-semibold text-emerald-300">Worth more than {lowestName}</div>
        )}
      </div>
      <div className="shrink-0 text-right">
        <div className="font-mono text-xs text-slate-200">{riser.value.toLocaleString()}</div>
        <div className="font-mono text-[12px] font-semibold text-emerald-400" title={`${riser.from.toLocaleString()} → ${riser.to.toLocaleString()}`}>
          +{riser.gain.toLocaleString()}
        </div>
      </div>
    </li>
  );
}

function BreakoutRow({ breakout, player }: { breakout: WaiverBreakout; player: SleeperPlayer | undefined }) {
  const { jump } = breakout;
  return (
    <li className="flex items-center gap-2 rounded-lg px-2 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <PlayerLabel player={player} id={breakout.playerId} />
        <BreakoutBadge jump={jump} />
      </div>
      <div className="shrink-0 text-right">
        <div className="font-mono text-xs text-slate-200" title={breakout.value > 0 ? undefined : "Not on FantasyCalc's list"}>
          {breakout.value > 0 ? breakout.value.toLocaleString() : "—"}
        </div>
        <div className="font-mono text-[12px] font-semibold text-emerald-400" title={jumpTitle(jump)}>
          {jump.from.toFixed(1)} → {jump.to.toFixed(1)}
        </div>
      </div>
    </li>
  );
}

function LowestRow({ candidate, player }: { candidate: DropCandidate; player: SleeperPlayer | undefined }) {
  return (
    <li className="flex items-center gap-2 px-2 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <PlayerLabel player={player} id={candidate.playerId} />
        {candidate.onIr && (
          <span
            className={`shrink-0 text-[12px] font-semibold border rounded px-1.5 py-px ${STATUS_CLASSES.serious}`}
            title="On IR, but you have more IR-eligible players than IR slots"
          >
            IR
          </span>
        )}
      </div>
      <div
        className="shrink-0 font-mono text-xs text-slate-300"
        title={candidate.value > 0 ? undefined : "Not on FantasyCalc's list"}
      >
        {candidate.value > 0 ? candidate.value.toLocaleString() : "—"}
      </div>
    </li>
  );
}

export default function WaiverWatchTab({
  user, leagues, players, leagueOverviewData, playoffOdds, overviewLoaded, isInSeason, onOpenInApp, focus, keepIds,
}: WaiverWatchTabProps) {
  const { data, error, loading, retry } = useWeeklyValueRisers(true);
  const jumps = useModelJumps(hubSeason(), isInSeason);
  const jumpsById = jumps.data?.byId ?? null;

  const rows = useMemo(
    () => (overviewLoaded
      ? buildWaiverWatch({ leagues, leagueOverviewData, userId: user.user_id, players, risers: data?.risers ?? [], jumps: jumpsById, focus, keep: keepIds })
      : []),
    [overviewLoaded, leagues, leagueOverviewData, user.user_id, players, data, jumpsById, focus, keepIds]
  );
  const upgrades = rows.filter((r) => r.upgrade != null).length;
  const nameOf = (id: string) => players[id]?.full_name ?? id;

  if (!overviewLoaded) return <p className="text-sm text-blue-400">Loading your leagues…</p>;

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        {data && (
          <p className="text-xs text-slate-300">
            {upgrades > 0
              ? `${plural(upgrades, "league")} ${upgrades === 1 ? "has" : "have"} a rising free agent worth more than your lowest player.`
              : "No rising free agent is worth more than your lowest player right now."}
          </p>
        )}
        <p className="text-[12px] text-slate-500">
          {data
            ? `Rising: biggest FantasyCalc value gain ${shortDate(data.baseDate)} → ${shortDate(data.latestDate)} among players no one in the league rosters. `
            : ""}
          {jumps.data
            ? `Breakout: the model's weekly line for him rose 3+ points and 30% from ${baseWeeksLabel(jumps.data.jumps[0]?.baseWeeks ?? [])} to week ${jumps.data.week} (default scoring). `
            : ""}
          Each league follows your Direction there: pushing = points now, building or selling = young players only, retooling = both.
          Your lowest leaves out taxi, K/DEF, IR (IR players count when you have more IR-eligible players than IR slots) and
          the young players you graded Rotational or better, through their second season.
          Values are FantasyCalc superflex, so QBs read high in 1QB leagues.
        </p>
      </div>

      {loading && <p className="text-[12px] text-blue-400">Loading this week&apos;s value changes…</p>}
      {error && (
        <div className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs ${STATUS_CLASSES.warning}`}>
          <span>Couldn&apos;t load this week&apos;s value changes — rising free agents are missing.</span>
          <Button variant="link" size="none" className="text-xs" onClick={retry}>Retry</Button>
        </div>
      )}
      {!loading && !error && !data && (
        <p className="text-[12px] text-slate-500">Rising free agents need a week of value history — check back once it has built up.</p>
      )}

      {rows.length === 0 ? (
        <EmptyState>No rosters loaded yet.</EmptyState>
      ) : (
        rows.map((row) => {
          const id = row.league.league_id;
          const lowestName = row.lowest[0] ? nameOf(row.lowest[0].playerId) : null;
          return (
            <section
              key={id}
              aria-label={row.league.name}
              className={`rounded-xl border bg-slate-900 ${row.upgrade != null ? "border-emerald-800/80" : "border-slate-800"}`}
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-slate-800 px-3 py-2">
                <h3 className="min-w-0 basis-full truncate text-sm font-semibold text-slate-100 sm:basis-0 sm:flex-1">
                  {row.league.name}
                </h3>
                <div className="mr-auto flex items-center gap-1.5 sm:mr-0">
                  <span className="rounded-full border border-line-strong px-2 py-px text-[12px] text-ink-2" title={FOCUS_TITLE[row.focus]}>
                    {WAIVER_FOCUS_LABEL[row.focus]}
                  </span>
                  {id in playoffOdds && <PlayoffOddsBadge odds={playoffOdds[id]} />}
                  {row.upgrade != null && (
                    <span className={`text-[12px] font-semibold border rounded px-1.5 py-px ${STATUS_CLASSES.good}`}>
                      Upgrade +{row.upgrade.toLocaleString()}
                    </span>
                  )}
                </div>
                <SleeperLink leagueId={id} />
                <Button variant="ghost" size="sm" onClick={() => onOpenInApp(id, "ROSTERS")}>
                  Open in app
                </Button>
              </div>
              <div className="grid divide-y divide-slate-800 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <div className="px-1.5 py-2">
                  <h4 className="px-2 pb-1 text-[12px] uppercase tracking-wide text-slate-500">Rising free agents</h4>
                  {row.risers.length === 0 ? (
                    <p className="px-2 py-1.5 text-xs text-slate-500">
                      {!data ? "—" : row.focus === "production" ? "No riser the model also sees scoring more" : row.focus === "youth" ? "No young player rising this week" : "None rising this week"}
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {row.risers.map((riser) => (
                        <RiserRow key={riser.playerId} riser={riser} player={players[riser.playerId]} lowestName={lowestName} />
                      ))}
                    </ul>
                  )}
                  {row.breakouts.length > 0 && (
                    <>
                      <h4 className="px-2 pb-1 pt-2 text-[12px] uppercase tracking-wide text-slate-500">Breaking out (model)</h4>
                      <ul className="space-y-1">
                        {row.breakouts.map((b) => <BreakoutRow key={b.playerId} breakout={b} player={players[b.playerId]} />)}
                      </ul>
                    </>
                  )}
                </div>
                <div className="px-1.5 py-2">
                  <h4 className="px-2 pb-1 text-[12px] uppercase tracking-wide text-slate-500">Your lowest</h4>
                  {row.lowest.length === 0 ? (
                    <p className="px-2 py-1.5 text-xs text-slate-500">No one to drop</p>
                  ) : (
                    <ul className="space-y-1">
                      {row.lowest.map((c) => (
                        <LowestRow key={c.playerId} candidate={c} player={players[c.playerId]} />
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
