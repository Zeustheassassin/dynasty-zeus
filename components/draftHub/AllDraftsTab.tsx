"use client";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import PushAlertsCard from "./PushAlertsCard";
// Draft Hub → All My Drafts (stage 5 of the 2026-11-27 positional value plan).
// The user (H-2, 11/27): about 36 rookie drafts, all slow, many at once; one
// list for draft week. Each of the user's rookie drafts in the leagues the app
// lists: where it stands, who's on the clock and for how long, the user's own
// picks left, and the first three on their board in that league's order (the
// Rookie Big Board's "Order for" order) not drafted there yet.
//
// Sleeper: hooks/useMyDrafts.ts, 1 call every 2 minutes for every draft's status plus
// each draft with a new pick (lib/helpers/myDrafts.ts does the pick order).
// Team names and rosters come from the League Overview the app already loads.
// Off in Weeks 1–17 like the Live Draft Board: no Sleeper calls then.
//
// Startups (startup draft plan S1, 2026-12-09) are listed too, marked
// "Startup": the pick order and who holds each pick after the trades made
// during the draft (the draft's own traded picks), the user's picks left and
// the clock. They open in Sleeper's draft room (the Live Draft Board is a
// rookie board); "Startup Board" under the league's name opens the board for
// that league (S5, 2026-12-10: Draft → Startup Board, the blend of the model
// and FantasyCalc and the three best left).
//
// Kicker picks (S2, 2026-12-10): a startup's last column says what it takes
// (lib/helpers/startupClass.ts): kickers that stand for the rookie draft's
// picks (the Nth kicker taken = pick N), rookies of the class (the season's
// only draft); every startup the user is in is one of the two. With
// kickers: how many are taken, the pick the next one stands for, the user's
// and which kicker is which pick. A switch sets it by hand, saved to the
// account (AppSettings.startupCalls).
//
// Who holds a kicker pick (S3, 2026-12-10; the user: "If a kicker is traded
// during the startup assume that the pick follows him"): whoever holds the
// kicker, as the league's pick pool reads it (lib/helpers/kickerPicks.ts), so
// "Yours" here and the picks on the league's roster are the same ones. Once
// the commissioner has put the kicker picks into the rookie draft the cell
// says the picks are Sleeper's own.
//
// Practice drafts (practice draft plan P4, 2026-12-12): the practices the
// app follows (kept on this device, moved within a day) are listed first,
// under their own heading, in Weeks 1-17 too: where each stands, who is up,
// his picks left and, for a rookie practice, the best left on his board and
// what his next pick is worth. The league's name opens the practice's board;
// there is no Sleeper link and no "Counts as" switch (nothing is written for
// a practice).

import { useMemo } from "react";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { CURRENT_YEAR, FANTASY_CHAMPIONSHIP_WEEK, isDraftBoardDormant } from "../../lib/helpers/season";
import type { LeagueOverviewEntry, SleeperLeague, SleeperNFLState, SleeperUser } from "../../lib/types";
import {
  bestAvailable, clockText, isStartupDraft, myDraftRow, sleeperDraftUrl, sortMyDrafts, type MyDraftGroup, type MyDraftRow,
} from "../../lib/helpers/myDrafts";
import { tierScore, type DraftBoardProspect } from "../../lib/helpers/draftBoard";
import { nflDraftOver } from "../../lib/helpers/draftClass";
import { leagueBoardRows, pickValueCurve } from "../../lib/helpers/leagueBoard";
import { useLeaguePositionalValues } from "../../hooks/useLeaguePositionalValues";
import { MY_DRAFTS_POLL_MS, useMyDrafts } from "../../hooks/useMyDrafts";
import { posColor } from "./shared";
import { useDraftNightState, useRealLeagueDraftNight } from "../../lib/DraftNightContext";
import { shareText, type LeagueDraftNight } from "../../lib/helpers/draftNight/draftNight";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import { withStartupCall } from "../../lib/settings/appSettings";
import { readStartup, STARTUP_CLASSES, isStartupClass, type StartupClass, type StartupRead } from "../../lib/helpers/startupClass";
import { kickerHolders } from "../../lib/helpers/kickerPicks";

interface Props {
  user: SleeperUser | null;
  leagues: readonly SleeperLeague[];
  /** The League Overview's per-league data: rosters and team names. */
  leagueOverviewData: Readonly<Record<string, LeagueOverviewEntry>>;
  /** The user's draft board (Scouting prospects in OVR order), as the Live Draft Board gets it. */
  prospects: readonly DraftBoardProspect[];
  nflState: SleeperNFLState | null;
  /** Opens that league's draft on the Live Draft Board. */
  onOpenLiveDraft: (leagueId: string) => void;
  /** Opens the Startup Board on that league (a startup's row). */
  onOpenStartupBoard: (leagueId: string) => void;
}

const BEST_COUNT = 3;

const GROUPS: { key: MyDraftGroup; title: string }[] = [
  { key: "clock", title: "You're on the clock" },
  { key: "drafting", title: "Drafting" },
  { key: "pre", title: "Not started" },
  { key: "done", title: "Done" },
];

const ordinalRound = (r: number) => `R${r}`;

/** "30 seconds", "minute", "2 minutes". */
const pollText = (ms: number) =>
  ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : ms === 60_000 ? "minute" : `${Math.round(ms / 60_000)} minutes`;

/** "R1 ×2 · R3" from per-round counts; "No picks" when there are none. */
function roundCountsText(counts: readonly number[]): string {
  const parts = counts.flatMap((n, i) => (n > 0 ? [`${ordinalRound(i + 1)}${n > 1 ? ` ×${n}` : ""}`] : []));
  return parts.length ? parts.join(" · ") : "No picks";
}

/** A startup's picks before its order is set: "29 picks" and the rounds traded off the one-a-round line, e.g.
 *  { main: "29 picks", rest: "R3 ×2 · none in R7, R9" }. */
function startupCountsText(counts: readonly number[]): { main: string; rest: string | null } {
  const total = counts.reduce((a, n) => a + n, 0);
  if (!total) return { main: "No picks", rest: null };
  const extra = counts.flatMap((n, i) => (n > 1 ? [`${ordinalRound(i + 1)} ×${n}`] : []));
  const none = counts.flatMap((n, i) => (n === 0 ? [ordinalRound(i + 1)] : []));
  const parts = [...extra, ...(none.length ? [`none in ${none.join(", ")}`] : [])];
  return { main: `${total} pick${total === 1 ? "" : "s"}`, rest: parts.length ? parts.join(" · ") : null };
}

/** A startup's later picks listed before "+N more". */
const STARTUP_PICKS_SHOWN = 4;

const CLASS_LABEL: Record<StartupClass, string> = { kickers: "Kicker picks", rookies: "Rookies" };

/** The user's kicker picks listed before "+N more". */
const KICKER_PICKS_SHOWN = 5;

/** Who holds each kicker pick of a startup (kicker number → roster), and whether Sleeper's own picks have taken over. */
interface StartupHold { holders: ReadonlyMap<number, number>; carried: boolean }

/** What a startup takes, why the app reads it so, the user's kicker picks, and the switch. */
function StartupCell({
  read, done, myRosterIds, teamOf, onCall, hold,
}: {
  read: StartupRead;
  done: boolean;
  myRosterIds: readonly number[];
  teamOf: (rosterId: number) => string;
  onCall: (call: StartupClass | null) => void;
  hold: StartupHold | null;
}) {
  const slots = read.teams * read.rookieRounds;
  const lastSlot = slots ? `${read.rookieRounds}.${String(read.teams).padStart(2, "0")}` : null;
  const counted = read.kickers.filter((k) => k.slot);
  const holderOf = (k: { n: number; takenBy: number }) => hold?.holders.get(k.n) ?? k.takenBy;
  const myIds = new Set(myRosterIds);
  const mine = counted.filter((k) => myIds.has(holderOf(k)));
  const shownMine = mine.slice(0, KICKER_PICKS_SHOWN);
  const why = read.call
    ? `Your call${read.call !== read.auto ? `; the picks read ${CLASS_LABEL[read.auto].toLowerCase()}` : ""}`
    : read.basis === "kickers" ? `In the order taken: kicker 1 is 1.01 of the rookie draft, kicker ${read.teams + 1} is 2.01`
      : read.basis === "rookies" ? `${read.rookiesTaken} rookie${read.rookiesTaken === 1 ? "" : "s"} of the class taken`
          : read.auto === "kickers" ? "Guess until a kicker or rookie goes: before the NFL draft, no K slot"
            : read.kSlot ? "Guess until a kicker or rookie goes: the lineup has a K slot"
              : "Guess until a kicker or rookie goes: after the NFL draft";
  return (
    <div className="min-w-0 space-y-0.5">
      {read.kind === "kickers" ? (
        <>
          <div className="text-sm text-slate-200">
            Kickers = rookie picks · {Math.min(counted.length, slots)} of {slots} taken
          </div>
          {!done && read.nextSlot && <div className="text-xs text-slate-300">Next kicker taken = {read.nextSlot}</div>}
          {hold?.carried ? (
            <div className="text-xs text-slate-400">The rookie draft has them now: the league&apos;s picks are Sleeper&apos;s own</div>
          ) : mine.length > 0 ? (
            <div className="text-xs text-emerald-300">
              Yours: {shownMine.map((k) => k.slot).join(", ")}{mine.length > shownMine.length ? ` +${mine.length - shownMine.length} more` : ""}
            </div>
          ) : counted.length > 0 ? (
            <div className="text-xs text-slate-500">None of yours yet</div>
          ) : null}
          {read.extraKickers > 0 && lastSlot && (
            <div className="text-xs text-slate-500">
              {read.extraKickers} kicker{read.extraKickers === 1 ? "" : "s"} past {lastSlot}: no pick
            </div>
          )}
        </>
      ) : (
        <div className="text-sm text-slate-200">Rookies taken here: the season&apos;s only draft</div>
      )}
      <div className="text-[12px] text-slate-500">{why}</div>
      <label className="flex items-center gap-1.5 text-[12px] text-slate-400">
        <span>Counts as</span>
        <select
          aria-label="What this startup takes"
          className="rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[12px] text-slate-200"
          value={read.call ?? ""}
          onChange={(e) => onCall(isStartupClass(e.target.value) ? e.target.value : null)}
        >
          <option value="">From the picks ({CLASS_LABEL[read.auto]})</option>
          {STARTUP_CLASSES.map((c) => <option key={c} value={c}>{CLASS_LABEL[c]}</option>)}
        </select>
      </label>
      {read.kind === "kickers" && read.kickers.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-slate-400 hover:text-slate-200">Which kicker is which pick</summary>
          <ol className="mt-1 max-h-64 space-y-0.5 overflow-y-auto pr-1">
            {read.kickers.map((k) => (
              <li key={k.playerId + k.startupPickNo} className={`flex items-baseline gap-1.5 ${k.slot ? "" : "text-slate-600"}`}>
                <span className="w-9 shrink-0 tabular-nums text-slate-300">{k.slot ?? "none"}</span>
                <span className="truncate text-slate-200">{k.name}</span>
                <span className="shrink-0 text-slate-500">
                  {k.startupSlot} · {teamOf(k.takenBy)}{k.slot && !hold?.carried && holderOf(k) !== k.takenBy ? ` → ${teamOf(holderOf(k))}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

const timeFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** Where the draft stands, one line. */
function standing(r: MyDraftRow, now: number): string {
  const lead = r.kind === "startup" ? `Startup · ${r.rounds} rounds · ` : "";
  return lead + standingText(r, now);
}

function standingText(r: MyDraftRow, now: number): string {
  if (r.group === "done") return `Done · ${r.made} picks`;
  if (r.status === "pre_draft") {
    if (!r.startTime) return "No start time set";
    return r.startTime > now ? `Starts ${timeFmt.format(r.startTime)}` : `Was set to start ${timeFmt.format(r.startTime)}`;
  }
  const at = r.current ? `pick ${r.current.slot}` : "the next pick";
  return `${r.status === "paused" ? "Paused at" : "On"} ${at} · ${r.made} of ${r.total} made`;
}

/** Who's on the clock and for how long; who's up when paused or before the draft. */
function clockLine(r: MyDraftRow, now: number): { text: string; tone: string } {
  if (r.group === "done") return { text: "—", tone: "text-slate-600" };
  if (r.auction) return { text: "Auction: no pick order", tone: "text-slate-500" };
  if (!r.current || !r.currentTeam) {
    return { text: r.status === "pre_draft" ? "Order not set yet" : "Order unknown", tone: "text-slate-500" };
  }
  const you = r.currentTeam === "You";
  if (r.status === "pre_draft") return { text: `${r.currentTeam} pick${you ? "" : "s"} first`, tone: you ? "text-emerald-300" : "text-slate-300" };
  if (r.status === "paused") return { text: `Paused · ${you ? "you're" : `${r.currentTeam} is`} up`, tone: "text-amber-300" };
  const clock = r.pickTimerS ? ` (${clockText(r.pickTimerS * 1000)} clock)` : "";
  const since = r.onClockSince ? ` · ${clockText(now - r.onClockSince)}${clock}` : "";
  return { text: `${you ? "You" : r.currentTeam}${since}`, tone: you ? "text-emerald-300 font-semibold" : "text-slate-300" };
}

/** The user's own picks: the next one and how far off, then the rest; per round before the order is set. */
function myPicksLine(r: MyDraftRow): { main: string; rest: string | null } {
  if (r.group === "done") return { main: "—", rest: null };
  if (r.mine.length) {
    const [next, ...rest] = r.mine;
    const when = r.myNextIn === 0 ? "now" : `in ${r.myNextIn} pick${r.myNextIn === 1 ? "" : "s"}`;
    const lead = r.status === "pre_draft" ? `First: ${next.slot}` : `Next: ${next.slot} · ${when}`;
    // A startup holds 25 to 35 picks: the next few, then how many more.
    const shown = r.kind === "startup" ? rest.slice(0, STARTUP_PICKS_SHOWN) : rest;
    const more = rest.length - shown.length;
    return { main: lead, rest: rest.length ? `then ${shown.map((p) => p.slot).join(", ")}${more ? ` +${more} more` : ""}` : null };
  }
  if (r.status === "pre_draft" && !r.orderKnown && r.myRoundCounts.length) {
    if (r.kind === "startup") {
      const c = startupCountsText(r.myRoundCounts);
      return { main: c.main, rest: [c.rest, "slots once the order is set"].filter(Boolean).join(" · ") };
    }
    return { main: roundCountsText(r.myRoundCounts), rest: "slots once the order is set" };
  }
  return { main: r.myRoundCounts.length || r.orderKnown ? "No picks left" : "—", rest: null };
}

function DraftRow({
  row, now, best, bestInLeague, onOpen, onOpenBoard, startupRead, startupHold, teamOf, onStartupCall, practiceNight = null,
}: {
  row: MyDraftRow;
  now: number;
  best: DraftBoardProspect[];
  bestInLeague: boolean;
  onOpen: () => void;
  /** A startup: opens the Startup Board on its league. */
  onOpenBoard: () => void;
  /** A startup's read of what it takes (S2); null for a rookie draft. */
  startupRead: StartupRead | null;
  /** Who holds its kicker picks (S3); null for a rookie draft. */
  startupHold: StartupHold | null;
  teamOf: (rosterId: number) => string;
  onStartupCall: (call: StartupClass | null) => void;
  /** P4: a practice's own read (its row is `row.practice`). */
  practiceNight?: LeagueDraftNight | null;
}) {
  const clock = clockLine(row, now);
  const mine = myPicksLine(row);
  const startup = row.kind === "startup";
  // Draft night (Finder rework stage 29): what the user's next pick is worth to them next to its price. The league's
  // read is its rookie draft's, never a startup's; a practice's is its own.
  const realNight = useRealLeagueDraftNight(row.leagueId);
  const leagueNight = row.practice ? practiceNight : realNight;
  const nextRead = !startup ? leagueNight?.next ?? null : null;
  // Shown in every unfinished draft, a pick of the user's or not: with none left it says whether a
  // pick is worth trading for (the user, 2026-11-28).
  const showBest = row.group !== "done";
  const border = row.group === "clock" ? "border-emerald-600/70 bg-emerald-950/20" : "border-slate-800 bg-slate-900";
  return (
    <li className={`rounded-xl border px-4 py-3 ${border} ${row.group === "done" ? "opacity-70" : ""}`}>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(11rem,1.3fr)_minmax(9rem,1fr)_minmax(9rem,1fr)_minmax(12rem,1.4fr)] md:gap-4">
        <div className="min-w-0">
          {row.practice ? (
            <button
              onClick={startup ? onOpenBoard : onOpen}
              className="block max-w-full truncate text-left text-sm font-semibold text-blue-300 hover:text-blue-200"
              title={`Open the practice on ${startup ? "the Startup Board" : "the Live Draft Board"}`}
            >
              {row.leagueName}
            </button>
          ) : startup ? (
            <a
              href={sleeperDraftUrl(row.draftId)}
              target="_blank"
              rel="noopener noreferrer"
              className="block max-w-full truncate text-left text-sm font-semibold text-blue-300 hover:text-blue-200"
              title={`Open ${row.leagueName}'s startup in Sleeper's draft room`}
            >
              {row.leagueName}
            </a>
          ) : (
            <button
              onClick={onOpen}
              className="block max-w-full truncate text-left text-sm font-semibold text-blue-300 hover:text-blue-200"
              title={`Open ${row.leagueName}'s draft on the Live Draft Board`}
            >
              {row.leagueName}
            </button>
          )}
          <div className="text-xs text-slate-400">
            {row.practice && <span className="mr-1 rounded-full border border-amber-500/60 px-1.5 text-[11px] font-semibold text-amber-300">Practice</span>}
            {standing(row, now)}
          </div>
          {!row.practice && startup && row.group !== "done" && (
            <button
              onClick={onOpenBoard}
              className="mr-3 text-[12px] font-semibold text-emerald-300 hover:text-emerald-200"
              title={`The best left in ${row.leagueName}'s startup by the blend of your model and FantasyCalc`}
            >
              Startup Board
            </button>
          )}
          {!row.practice && (
            <a
              href={sleeperDraftUrl(row.draftId)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[12px] text-slate-500 hover:text-slate-300"
            >
              Open in Sleeper ↗
            </a>
          )}
        </div>
        <div className="min-w-0">
          <div className="text-[12px] font-bold uppercase tracking-wider text-slate-500 md:hidden">On the clock</div>
          <div className={`text-sm ${clock.tone}`}>{clock.text}</div>
        </div>
        <div className="min-w-0">
          <div className="text-[12px] font-bold uppercase tracking-wider text-slate-500 md:hidden">Your picks</div>
          <div className={`text-sm ${row.myNextIn === 0 && row.status === "drafting" ? "text-emerald-300 font-semibold" : "text-slate-200"}`}>{mine.main}</div>
          {mine.rest && <div className="text-xs text-slate-500">{mine.rest}</div>}
          {row.group !== "done" && nextRead && nextRead.share !== 0 && (
            <div
              className={`text-xs ${nextRead.share > 0 ? "text-emerald-300" : "text-amber-300"}`}
              title="By your board against the market's order: who should still be there when the pick comes up. The Trade Finder counts it on offers for or of this pick."
            >
              {row.mine[0]?.slot}: {shareText(nextRead.share)}
            </div>
          )}
        </div>
        <div className="min-w-0">
          <div className="text-[12px] font-bold uppercase tracking-wider text-slate-500 md:hidden">
            {startup ? "What it takes" : `Best on your board here${bestInLeague ? "" : " (OVR)"}`}
          </div>
          {row.practice && startup ? (
            <div className="text-sm text-slate-400">A practice startup on this device only: its board is Draft → Startup Board</div>
          ) : startup && startupRead ? (
            <StartupCell read={startupRead} done={row.group === "done"} myRosterIds={row.myRosterIds} teamOf={teamOf} onCall={onStartupCall} hold={startupHold} />
          ) : !showBest ? (
            <div className="text-sm text-slate-600">—</div>
          ) : startup ? (
            <div className="text-sm text-slate-500">Startup: its board is Draft → Startup Board</div>
          ) : best.length === 0 ? (
            <div className="text-sm text-slate-500">Everyone on your board is gone</div>
          ) : (
            <ol className="space-y-0.5">
              {best.map((p, i) => (
                <li key={p.id} className="flex items-baseline gap-1.5 text-sm">
                  <span className="w-3 shrink-0 text-right text-[12px] tabular-nums text-slate-500">{i + 1}</span>
                  <span className="truncate text-white">{p.name}</span>
                  <span className={`shrink-0 text-[12px] ${posColor[p.position] || "text-slate-400"}`}>{p.position}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </li>
  );
}

export default function AllDraftsTab({ user, leagues, leagueOverviewData, prospects, nflState, onOpenLiveDraft, onOpenStartupBoard }: Props) {
  const players = usePlayers();
  const { pickFcValues } = useValues();
  const { settings, updateSettings } = useAppSettingsContext();
  const startupCalls = settings.startupCalls;
  const dormant = isDraftBoardDormant(nflState);
  const enabled = nflState != null && !dormant && !!user;
  // The leagues the app lists are one season's; their drafts are that season's.
  const season = leagues.find((l) => l.season)?.season ?? CURRENT_YEAR;
  const { check, error, refreshing, refresh } = useMyDrafts(user?.user_id ?? null, season, leagues, enabled);
  const drafts = check?.drafts;
  // The top bar's refresh (site revamp R2).
  useRefreshSpot({
    id: "all-drafts",
    label: "Read every unfinished draft again, straight from Sleeper (picks traded since the last pick show up then)",
    updatedAt: check?.checkedAt ?? null,
    busy: refreshing,
    disabled: !check,
    disabledNote: "Still reading your drafts",
    onRefresh: refresh,
  });
  // P4: the practices the app follows (on this device, moved within a day), listed first.
  const { practices: practiceNights } = useDraftNightState();
  const pv = useLeaguePositionalValues(leagues, (enabled && !!drafts?.length) || practiceNights.some((n) => n.row.kind === "rookie"));

  const rows = useMemo(() => {
    if (!check || !user) return [];
    const index = new Map(leagues.map((l, i) => [l.league_id, i]));
    const built = check.drafts.map((d) => {
      const ov = leagueOverviewData[d.league_id];
      const entry = check.entries.get(d.draft_id);
      return myDraftRow({
        draft: d,
        leagueName: leagues.find((l) => l.league_id === d.league_id)?.name ?? ov?.league.name ?? "League",
        userId: user.user_id,
        rosters: ov?.rosters ?? [],
        userMap: ov?.userMap ?? {},
        // A startup's trades are the draft's own (draftTradesSource): never the league's list, a rookie draft's.
        tradedPicks: entry?.tradedPicks ?? (isStartupDraft(d) ? [] : ov?.tradedPicks ?? []),
        picks: entry?.picks ?? [],
        fullNameOf: (id) => players[id]?.full_name,
      });
    });
    return sortMyDrafts(built, (id) => index.get(id) ?? Number.MAX_SAFE_INTEGER);
  }, [check, user, leagues, leagueOverviewData, players]);

  // What each startup takes (S2), with the user's call over the picks' read.
  const startupReads = useMemo(() => {
    const out = new Map<string, StartupRead>();
    if (!check) return out;
    for (const d of check.drafts) {
      if (!isStartupDraft(d)) continue;
      out.set(d.draft_id, readStartup({
        draft: d,
        picks: check.entries.get(d.draft_id)?.picks ?? [],
        league: leagues.find((l) => l.league_id === d.league_id) ?? leagueOverviewData[d.league_id]?.league ?? null,
        call: startupCalls[d.draft_id] ?? null,
        now: check.checkedAt,
      }));
    }
    return out;
  }, [check, leagues, leagueOverviewData, startupCalls]);

  // Who holds each kicker pick (S3): as the league's pick pool reads it when it has (it follows a kicker traded and
  // then dropped); else whoever rosters the kicker, else who took him.
  const startupHolds = useMemo(() => {
    const out = new Map<string, StartupHold>();
    if (!check) return out;
    for (const d of check.drafts) {
      const read = startupReads.get(d.draft_id);
      if (!read || read.kind !== "kickers") continue;
      const ov = leagueOverviewData[d.league_id];
      const live = ov?.startup?.live?.draftId === d.draft_id ? ov.startup.live : null;
      const held = live?.picks ?? kickerHolders(read.kickers, ov?.rosters ?? []);
      out.set(d.draft_id, {
        holders: new Map(held.map((k) => [k.n, k.holder])),
        // Sleeper's own picks have taken over: the pool read it so, or the season's rookie draft is finished.
        carried: (!!ov?.startup && !ov.startup.live && ov.startup.kickerSeasons.includes(String(d.season)))
          || (ov?.drafts ?? []).some((x) => String(x.season) === String(d.season) && !isStartupDraft(x) && x.status === "complete"),
      });
    }
    return out;
  }, [check, startupReads, leagueOverviewData]);

  // Each league's order of the board, as Rookie Big Board → Order for shows it; OVR until it can be read.
  const classYear = prospects.length ? prospects[0].draft_class_year : null;
  const curve = useMemo(() => (classYear != null ? pickValueCurve(pickFcValues, classYear) : null), [pickFcValues, classYear]);
  const plus = useMemo(() => classYear != null && nflDraftOver(classYear, new Date()), [classYear]);
  const boards = useMemo(() => {
    const out = new Map<string, { rows: readonly DraftBoardProspect[]; inLeague: boolean }>();
    for (const id of new Set([...rows, ...practiceNights.map((n) => n.row)].map((r) => r.leagueId))) {
      const value = pv.values?.byLeague.get(id);
      const lb = value && curve ? leagueBoardRows(prospects, (p) => tierScore(p, plus), value.mult, curve) : null;
      out.set(id, lb ? { rows: lb.rows, inLeague: true } : { rows: prospects, inLeague: false });
    }
    return out;
  }, [rows, practiceNights, pv.values, curve, prospects, plus]);

  /** "You", the owner's team name, or "Team 7". */
  const teamOf = (r: MyDraftRow, rid: number): string => {
    if (r.myRosterIds.includes(rid)) return "You";
    const ov = leagueOverviewData[r.leagueId];
    const owner = ov?.rosters.find((x) => x.roster_id === rid)?.owner_id;
    return (owner && ov?.userMap[owner]) || `Team ${rid}`;
  };
  const practiceList = practiceNights.length > 0 && (
    <section aria-label="Practice drafts">
      <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-amber-300">Practice drafts ({practiceNights.length})</h3>
      <p className="mb-2 text-xs text-slate-500">
        Kept on this device only, and followed by the rest of the app (the banner, To-Do, the Alerts feed, the Trade Finder) while you keep
        moving them: one left alone a day drops off here and stays on its board. Nothing about a practice is saved, sent or pushed.
      </p>
      <ul className="space-y-2">
        {practiceNights.map((n) => {
          const r = n.row;
          const board = boards.get(r.leagueId);
          return (
            <DraftRow
              key={r.draftId}
              row={r}
              now={0}
              best={board && r.kind === "rookie" ? bestAvailable(board.rows, r.drafted, BEST_COUNT) : []}
              bestInLeague={!!board?.inLeague}
              onOpen={() => onOpenLiveDraft(r.leagueId)}
              onOpenBoard={() => onOpenStartupBoard(r.leagueId)}
              startupRead={null}
              startupHold={null}
              teamOf={(rid) => teamOf(r, rid)}
              onStartupCall={() => {}}
              practiceNight={n}
            />
          );
        })}
      </ul>
    </section>
  );

  // The phone alerts (site revamp R14b) show in season too, so they can be set up before the drafts.
  if (dormant) {
    return (
      <div className="space-y-4">
        <PushAlertsCard />
        {practiceList}
        <div role="status" className="max-w-xl mx-auto mt-8 rounded-xl border border-slate-700 bg-slate-800/50 p-6 text-center">
          <div className="text-sm font-semibold text-slate-200">Rookie drafts are done for the season</div>
          <p className="mt-2 text-xs text-slate-400">
            All My Drafts is off through Week {FANTASY_CHAMPIONSHIP_WEEK}, like the Live Draft Board, and comes back after it
            for next year&apos;s drafts.
          </p>
        </div>
      </div>
    );
  }
  if (!user) return <div className="text-sm text-slate-400">Connect your Sleeper account to see your drafts.</div>;

  const now = check?.checkedAt ?? 0;
  const counts = Object.fromEntries(GROUPS.map((g) => [g.key, rows.filter((r) => r.group === g.key).length])) as Record<MyDraftGroup, number>;
  const anyOvr = rows.some((r) => r.group !== "done" && r.kind === "rookie" && !boards.get(r.leagueId)?.inLeague);
  const anyStartup = rows.some((r) => r.kind === "startup");

  return (
    <div className="space-y-4">
      <PushAlertsCard />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">All My Drafts</h2>
          <p className="text-sm text-slate-400">
            Your {season} drafts on Sleeper{anyStartup ? ": rookie drafts and startups" : ""}.{" "}
            {check && rows.length > 0 && (
              <span className="text-slate-300">
                {GROUPS.filter((g) => counts[g.key]).map((g) => `${g.key === "clock" ? "On the clock" : g.title} ${counts[g.key]}`).join(" · ")}.
              </span>
            )}
          </p>
          <p className="text-xs text-slate-500">
            {check ? `Checked ${clockFmt.format(check.checkedAt)}. ` : ""}
            Checks again every {pollText(MY_DRAFTS_POLL_MS)} while this tab is open: one Sleeper call for every draft,
            plus each draft with a new pick. Best on your board = the first {BEST_COUNT} not drafted there yet, in that
            league&apos;s order (Rookie Big Board → Order for){anyOvr ? "; OVR where that can't be read yet" : ""}.
            {anyStartup
              ? " A startup counts the picks traded during the draft and opens in Sleeper's draft room; Startup Board opens the best left by the"
                + " blend of your model and FantasyCalc. Its last column says"
                + " what it takes: kickers standing for the rookie draft's picks (the first kicker taken is 1.01), rookies"
                + " (the season's only draft); set it by hand where the picks read it wrong."
              : ""}
          </p>
        </div>
      </div>

      {practiceList}

      {error && (
        <div role="alert" className="rounded-lg border border-rose-800/60 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
          {error} {check ? "Showing the last check; " : ""}trying again in {pollText(MY_DRAFTS_POLL_MS)}.
        </div>
      )}
      {check && check.failed.length > 0 && (
        <div className="rounded-lg border border-amber-800/60 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
          {check.failed.length} draft{check.failed.length === 1 ? "" : "s"} couldn&apos;t be read this time; trying again next check.
        </div>
      )}

      {!check && !error && <div className="text-sm text-slate-400">Checking your drafts…</div>}
      {check && rows.length === 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-400">
          No drafts in your {season} leagues yet. A league&apos;s rookie draft or startup shows up here once the league
          has renewed for (or started in) {season} and its commissioner has set the draft up on Sleeper.
        </div>
      )}

      {GROUPS.map(({ key, title }) => {
        const group = rows.filter((r) => r.group === key);
        if (!group.length) return null;
        const list = (
          <ul className="space-y-2">
            {group.map((r) => {
              const board = boards.get(r.leagueId);
              return (
                <DraftRow
                  key={r.draftId}
                  row={r}
                  now={now}
                  best={board && r.kind === "rookie" ? bestAvailable(board.rows, r.drafted, BEST_COUNT) : []}
                  bestInLeague={!!board?.inLeague}
                  onOpen={() => onOpenLiveDraft(r.leagueId)}
                  onOpenBoard={() => onOpenStartupBoard(r.leagueId)}
                  startupRead={startupReads.get(r.draftId) ?? null}
                  startupHold={startupHolds.get(r.draftId) ?? null}
                  teamOf={(rid) => teamOf(r, rid)}
                  onStartupCall={(call) => updateSettings((prev) => withStartupCall(prev, r.draftId, call))}
                />
              );
            })}
          </ul>
        );
        return (
          <section key={key} aria-label={title}>
            {key === "done" ? (
              <details>
                <summary className="cursor-pointer text-xs font-bold uppercase tracking-wider text-slate-500">
                  {title} ({group.length})
                </summary>
                <div className="mt-2">{list}</div>
              </details>
            ) : (
              <>
                <h3 className={`mb-2 text-xs font-bold uppercase tracking-wider ${key === "clock" ? "text-emerald-300" : "text-slate-500"}`}>
                  {title} ({group.length})
                </h3>
                <div className="mb-1 hidden grid-cols-[minmax(11rem,1.3fr)_minmax(9rem,1fr)_minmax(9rem,1fr)_minmax(12rem,1.4fr)] gap-4 px-4 text-[12px] font-bold uppercase tracking-wider text-slate-600 md:grid">
                  <span>League</span><span>On the clock</span><span>Your picks</span><span>Best on your board here</span>
                </div>
                {list}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
