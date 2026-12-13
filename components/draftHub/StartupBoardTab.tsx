"use client";
// ============================================================
// Draft → Startup Board (startup draft plan S5, 2026-12-10).
// ============================================================
// The user, 12/09: "a blend that essentially shows the best players available
// based on my model and the actual fantasy calc value ... you need to take one
// of these 3 now because they are the best overall blend".
//
// One list of everything a startup in the selected league can take, best
// first by the blend (S4: lib/helpers/startupPool.ts through
// hooks/useStartupPool.ts): the model's value and FantasyCalc's side by side,
// the gap between them, tiers, and the three best still there
// (lib/helpers/startupBoard.ts). Nothing is worked out here.
//
// Which startup: the league's startup among the drafts the app's one watch
// already reads (lib/DraftNightContext.tsx → hooks/useMyDrafts.ts: a check
// every 2 minutes while a draft is under way), so the board marks who is taken
// without a Sleeper call of its own. With none (an older league, or Weeks 1–17
// when the watch is off) it shows what a startup held today would see: the
// draft board's class, and kickers or rookies by the date (startupClass.ts).
//
// The live startup (S6, 2026-12-10): while the league's startup is drafting or
// paused, its picks and its own traded picks are read every 30 seconds
// (hooks/useLiveStartupDraft.ts), so who is taken, the clock and who holds
// each pick move faster than the watch. Three views of it: best available
// (the board, with one row for the next kicker), the draft grid (every round,
// who took whom, the kicker picks), and the user's team by lineup slot with
// the rookie picks his kickers hold (lib/helpers/startupLive.ts). A kicker
// pick's row says where the user's own past kicker startups took that kicker
// (hooks/useKickerStartupHistory.ts).
//
// After the draft (S8, 2026-12-10): the Report view reads the startup's picks
// against this board (lib/helpers/startupReport.ts, drawn by StartupReport.tsx):
// the user's draft next to every other team's, each pick against what the
// board had left, and which order the room followed. "Report so far" while the
// startup is under way; a finished startup opens on it. These are today's
// values; the copy saved on its own (hooks/useAutoStartupSnapshots.ts →
// Draft → History → Saved startups) keeps the board as it stood.
//
// Who goes before the user's next pick (S9, 2026-12-10): the picks between now
// and his next few picks are played on the room's board, each team by its
// needs and lean (lib/helpers/startupRoom.ts, through useLeagueStartup). The
// board says the chance each player is still there at his next pick and what
// the teams picking between are likely to take.
//
// Who to take now (2026-12-13, lib/helpers/startupAdvice.ts). The user, after
// his first practice startup: the board "always lists the next top 3 in value
// and doesn't really care about need at all or about how the board should
// run". With a draft to read, the three are now the three best first picks of
// a plan over his next four picks: a player the room leaves for rounds reads
// "can wait" instead of sitting first. Under them: who can wait and until
// when, the positions he is short at against the room (with the next rookie
// pick as the answer when nobody left at the position is worth it), and the
// handcuffs of his backs with the chance each is about to go. With no draft to
// read (the "held today" board) the three are the first three of the blend.
//
// A practice draft (practice draft plan P2, 2026-12-12): "Practice this
// startup" plays the league's startup against a room of computer teams, kept
// on this device only (hooks/usePracticeStartup.ts). It stands in for the real
// startup at the top of useLeagueStartup, so everything above runs off it as
// it would off a live one; the board adds a Draft button while he is on the
// clock, the practice's steps (PracticeStartup.tsx) and the room's picks since
// his last one against what the board said before them. Offered when the
// league has no startup under way: none listed (and all of Weeks 1–17), one
// that hasn't started (its own order and pick trades), or one that is done.
// Marked Practice wherever it shows, and nothing of it is saved.
//
// P5 (2026-12-13): a finished startup of the league can be replayed (the other
// teams make their real picks: "Replay the real startup"), and under the
// practice controls "Does the advice win?" plays the draft many times with his
// seat drafted three ways (PracticeTrial.tsx, lib/helpers/practiceTrial.ts).
//
// The room's board (2026-12-12; the user: "can we make a toggle that turns it
// off and follows essentially fantasy calcs values"): a Sleeper ADP On | Off
// switch, kept on the account. Off, the other teams are read on FantasyCalc's
// order moved by position as his past rooms took players
// (lib/helpers/startupMarketBoard.ts): the forecast, the pick values, the
// Calculator and a practice room all follow it, the ADP column reads the
// room's pick instead, and "Where each position usually goes" lists where the
// Nth of a position went in his past startups.
// ============================================================
import { useCallback, useMemo, useState } from "react";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { useLeague } from "../../lib/LeagueContext";
import { usePlayers } from "../../lib/PlayersContext";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import { useRememberedState } from "../../lib/hooks/useRememberedState";
import { draftRounds, draftStage, ownsRoster, sleeperDraftUrl } from "../../lib/helpers/myDrafts";
import {
  practiceClock, practiceOrder, practicePool, practiceReplayAt, practiceReplayPicks, practiceRoomRun, practiceSetupForLeague, practiceSinceMine, realSeat,
  type PracticeSession,
} from "../../lib/helpers/practiceDraft";
import { trialDraftOf, trialRealTeam, trialSeeds } from "../../lib/helpers/practiceTrial";
import { isDraftBoardDormant } from "../../lib/helpers/season";
import {
  NEED_STEP, QB_AGE_LINE, QB_ESTABLISHED, QB_ROOM_GOAL, QB_ROOM_ROUND, REACH_MIN, WAIT_SAFE,
  type AdviceHandcuff, type AdviceNeed, type AdvicePick, type AdviceQbRoom, type StartupAdvice,
} from "../../lib/helpers/startupAdvice";
import { TIER_STEP, type StartupBoardRow } from "../../lib/helpers/startupBoard";
import { myKickerPicks, STARTUP_CLASSES, type StartupClass, type StartupRead } from "../../lib/helpers/startupClass";
import { MARKET_BOARD, marketShift, placeToPick, roomModelFor, slotCurves, slotOf, type RoomBoard } from "../../lib/helpers/startupMarketBoard";
import { KICKER_ROOM_WEAK_CLASSES, startupGrid, startupLineup, type LineupPlayer, type StartupGridCell, type StartupLineup } from "../../lib/helpers/startupLive";
import { STARTUP_DEPTH, roomSpread, type StartupChartPick, type StartupPickModel } from "../../lib/helpers/startupPicks";
import { reportPicksFromDraft, startupReport } from "../../lib/helpers/startupReport";
import { PEER_NEIGHBORS, type SleeperAdpKey } from "../../lib/helpers/startupPool";
import { ROOM_POSITIONS, STARTUP_ROOM_MODEL, roomSlots, type ForecastTeam, type StartupForecast } from "../../lib/helpers/startupRoom";
import { withStartupCall, withStartupRoomBoard } from "../../lib/settings/appSettings";
import type { SleeperLeague, SleeperNFLState, SleeperUser } from "../../lib/types";
import { useLeagueStartup } from "../../hooks/useLeagueStartup";
import { newPracticeSeed, usePracticeStartup } from "../../hooks/usePracticeStartup";
import { usePracticeTrial } from "../../hooks/usePracticeTrial";
import { STARTUP_LIVE_POLL_MS } from "../../hooks/useLiveStartupDraft";
import { MY_DRAFTS_POLL_MS } from "../../hooks/useMyDrafts";
import { Chip } from "../LeagueHub/page/Bars";
import { posColor } from "./shared";
import DataTable, { type Column } from "../ui/DataTable";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";
import { PlayerPhoto } from "../ui/Media";
import Segmented, { SEARCH_CLASS } from "../ui/Segmented";
import {
  PracticeBar, PracticeOffer, PracticeRoomRun, type BoardSaid, type PracticeBarReplay, type PracticeOfferChoice, type PracticeOfferReplay, type RoomRunPick,
} from "./PracticeStartup";
import { PracticeMovePick } from "./PracticeMovePick";
import { PracticeTrial } from "./PracticeTrial";
import StartupReport from "./StartupReport";

interface Props {
  /** The Sleeper user: his rosters in the startup, and his past startups (where rooms take each kicker). */
  user?: Pick<SleeperUser, "user_id"> | null;
  /** Every league the app lists (a rookie startup's board order is read against the usual format). */
  leagues: readonly SleeperLeague[];
  nflState: SleeperNFLState | null;
  /** Opens a player's card. */
  openPlayer: (id: string) => void;
  /** Makes another league the selected one (the board follows the selected league). */
  onSwitchLeague: (leagueId: string) => void;
  onOpenAllDrafts: () => void;
}

type PosFilter = "ALL" | "QB" | "RB" | "WR" | "TE" | "PICK";
type Show = "left" | "all";
type View = "board" | "grid" | "team" | "picks" | "report";

const PAGE = 150;
/** Tiers listed in the "left by tier" line. */
const TIERS_SHOWN = 8;

const CLASS_LABEL: Record<StartupClass, string> = { kickers: "Kicker picks", rookies: "Rookies" };
const ADP_LABEL: Record<SleeperAdpKey, string> = {
  adp_dynasty_2qb: "Superflex / 2QB dynasty", adp_dynasty_ppr: "dynasty, a point a catch",
  adp_dynasty_half_ppr: "dynasty, half a point a catch", adp_dynasty_std: "dynasty, no points a catch",
};

const BOARD_LABEL: Record<RoomBoard, string> = { adp: "On", market: "Off" };
/** The ranks the position table lists. */
const SLOT_ROWS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72];

const fmt = (v: number) => Math.round(v).toLocaleString();
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString()}`;
const gapTone = (v: number | null) => (v == null ? "text-ink-3" : v > 0 ? "text-good" : v < 0 ? "text-bad" : "text-ink-2");
const pctOf = (x: number) => `${Math.round(x * 100)}%`;
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Why the startup reads as taking kickers or rookies, in a few words. */
function kindWhy(read: StartupRead, hasDraft: boolean): string {
  if (read.call) return read.call !== read.auto ? `your call; ${hasDraft ? "the picks read" : "the date says"} ${CLASS_LABEL[read.auto].toLowerCase()}` : "your call";
  if (read.basis === "kickers") return `${read.kickers.length} kicker${read.kickers.length === 1 ? "" : "s"} taken, no K slot in the lineup`;
  if (read.basis === "rookies") return `${read.rookiesTaken} rookie${read.rookiesTaken === 1 ? "" : "s"} of the class taken`;
  if (read.auto === "kickers") return "by the date: before the NFL draft, no K slot in the lineup";
  return read.kSlot ? "the lineup has a K slot, so a kicker is a kicker" : "by the date: after the NFL draft";
}

/** The chance a row is still there at the pick the forecast looks to: the user's next pick, or the one after while he
 *  is on the clock. Null for a taken row. */
function thereAt(forecast: StartupForecast, r: StartupBoardRow): number | null {
  if (r.taken) return null;
  const t = forecast.there.get(r.key);
  if (!t) return null;
  return forecast.onClock && forecast.next ? t.next : t.mine;
}

/** One of the three to take now. With a draft to read (`advice`) it is one of the best first picks of his next few
 *  picks; without, one of the first three of the blend. */
function BestCard({ row: r, label, leftInTier, anyTaken, advice, pick, need, top, openPlayer, onDraft }: {
  row: StartupBoardRow; label: string; leftInTier: number; anyTaken: boolean; advice: StartupAdvice | null; pick: AdvicePick | null;
  /** The need this card answers, if it answers one. */
  need: AdviceNeed | null;
  /** The best of his board he could take at this pick: what the one to take is set against. */
  top: AdvicePick | null; openPlayer: (id: string) => void;
  /** A practice with the user on the clock: take him. */
  onDraft?: ((key: string) => void) | null;
}) {
  const isPick = r.kind === "pick";
  const mine = advice?.ahead[0] ?? null, next = advice?.ahead[1] ?? null;
  const until = advice && pick?.until != null ? advice.ahead[pick.until] : null;
  const first = !!advice && advice.take === r.key;
  return (
    <li className={`min-w-0 rounded-[14px] border bg-card p-4 ${first ? "border-gold/60" : "border-line"}`}>
      <div className="flex items-center justify-between gap-2 text-[12px] text-ink-3">
        <span className={`font-semibold uppercase tracking-[.06em] ${first ? "text-gold" : ""}`}>{label}</span>
        <span>#{r.rank}{r.tier != null ? ` · Tier ${r.tier}` : ""}</span>
      </div>
      <div className="mt-2 flex min-w-0 items-center gap-2.5">
        <PlayerPhoto playerId={r.playerId} name={r.name} size={40} />
        <div className="min-w-0">
          {r.playerId ? (
            <button type="button" onClick={() => openPlayer(r.playerId!)} className="block max-w-full truncate text-left text-[15px] font-semibold text-ink decoration-ink-3 underline-offset-2 hover:underline">
              {r.name}
            </button>
          ) : (
            <div className="truncate text-[15px] font-semibold text-ink">{r.name}</div>
          )}
          <div className="truncate text-[12px] text-ink-3">
            {isPick ? "The next kicker taken is this pick"
              : `${r.pos}${r.posRank} · ${r.team || "FA"}${r.age != null ? ` · ${Math.floor(r.age)}` : ""}${r.board ? ` · your board #${r.board.place}` : ""}`}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-[22px] font-semibold tabular-nums text-ink">{fmt(r.blend)}</span>
        <span className="text-[12px] text-ink-3">{r.basis === "own" ? "your Pick Values" : "blend"}</span>
      </div>
      <div className="mt-1 text-[12px] tabular-nums text-ink-2">
        {r.basis === "own" ? (
          <>FantasyCalc {r.market > 0 ? fmt(r.market) : "—"}{r.model != null ? ` · Model ${fmt(r.model)}` : ""}</>
        ) : (
          <>Model {r.model != null ? fmt(r.model) : "no line"} · FantasyCalc {r.market > 0 ? fmt(r.market) : "not listed"}</>
        )}
        {r.gap != null && <span className={`ml-1.5 ${gapTone(r.gap)}`}>{signed(r.gap)}</span>}
      </div>
      {pick && advice && (
        <p className="mt-2 text-[12px] text-ink-2">
          {pick.why === "qb" && advice.qbRoom ? `${qbRoomLine(advice.qbRoom, next?.slot ?? null)} `
            : pick.why === "need" ? null
            : first
              ? !next ? "The best left for your last pick. "
                : !top || top.key === pick.key ? `The best left on your board${pick.gone != null ? `; the room takes him before ${next.slot} ${pctOf(pick.gone)} of the time` : ""}. `
                  : top.until != null ? `${top.name} is higher on your board, but the room leaves him: still there at ${next.slot} ${pctOf(top.stay[1] ?? 0)} of the time. This one is gone by then ${pctOf(pick.gone ?? 0)} of the time. `
                    : `Worth more to your team over your next ${advice.ahead.length} picks than starting with ${top.name}. `
              : Number.isFinite(pick.behind) ? `Taking him first instead comes to about ${fmt(pick.behind)} less over your next ${advice.ahead.length} picks. ` : null}
          {need && (need.route === "pick"
            ? `You are short at ${need.pos} and nobody left there is worth this pick${need.best ? ` (the best: ${need.best.name}, ${fmt(need.best.blend)})` : ""}: take it and target a ${need.pos} in the rookie draft.`
            : need.route === "now" ? `You are short at ${need.pos}, and it drops off: the best ${need.pos} likely left at ${next?.slot ?? "your next pick"} is worth about ${fmt(need.later ?? 0)}.`
              : null)}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {r.tier != null && (
          <Chip tone={leftInTier <= 2 ? "gold" : "plain"}>
            {leftInTier === 1 ? `Last of tier ${r.tier}` : `${leftInTier} ${anyTaken ? "left " : ""}in tier ${r.tier}`}
          </Chip>
        )}
        {r.roomPick != null ? (r.kind !== "pick" && <Chip>Rooms take him near pick {r.roomPick}</Chip>) : r.adp != null && <Chip>ADP {r.adp.toFixed(1)}</Chip>}
        {r.usual && <Chip>Rooms take kicker {r.pick?.n} near {r.usual.slot}</Chip>}
        {r.basis === "peers" && <Chip>No model line</Chip>}
        {r.basis === "model" && <Chip>Not in FantasyCalc</Chip>}
        {pick && advice && !advice.onClock && mine && <Chip>There at {mine.slot}: {pctOf(pick.stay[0] ?? 0)}</Chip>}
        {pick && next && pick.gone != null && <Chip tone={pick.gone >= 0.5 ? "gold" : "plain"}>Gone before {next.slot}: {pctOf(pick.gone)}</Chip>}
        {pick && until && pick.until != null && pick.until > 1 && <Chip>Still there at {until.slot}: {pctOf(pick.stay[pick.until])}</Chip>}
        {pick && pick.qbRoom >= 0.02 && <Chip tone={pick.why === "qb" ? "gold" : "plain"}>QB room: +{pctOf(pick.qbRoom)}</Chip>}
        {pick && Math.abs(pick.need) >= 0.02 && (
          <Chip>{pick.need > 0 ? `Short at ${r.pos}: +${pctOf(pick.need)}` : `Deep at ${r.pos}: −${pctOf(-pick.need)}`}</Chip>
        )}
      </div>
      {onDraft && (
        <Button variant="primary" size="sm" className="mt-3" aria-label={`Draft ${r.name}`} onClick={() => onDraft(r.key)}>Draft</Button>
      )}
    </li>
  );
}

/** His QB room in a sentence (Q1, 12/13): what he holds of it, what is left, and whether to take one now. */
function qbRoomLine(q: AdviceQbRoom, nextSlot: string | null): string {
  const have = `You have ${q.held % 1 ? q.held.toFixed(1) : q.held} of the ${q.goal} established QBs you want by the end of round ${QB_ROOM_ROUND}`;
  const left = q.left[1];
  if (q.route === "met") return `${have}: your QB room is set.`;
  if (q.route === "past") return `${have}; round ${QB_ROOM_ROUND} is behind you.`;
  if (q.route === "gone") return `${have}, and none is left on the board.`;
  const picks = `${q.picksLeft} pick${q.picksLeft === 1 ? "" : "s"} left to it`;
  const later = left != null && nextSlot ? `; about ${left.toFixed(1)} likely still there at ${nextSlot}` : left == null && q.picksLeft <= 1 ? "; this is your last pick before it" : "";
  return `${have}, ${picks}${later}.${q.route === "now" ? " They are drying up: take one now." : " It holds for now."}`;
}

/** Under the three: who can wait and until when, the positions he is short at, and his backs' handcuffs. */
function AdviceNotes({ advice, rowOf, openPlayer, onDraft }: {
  advice: StartupAdvice; rowOf: (key: string) => StartupBoardRow | null; openPlayer: (id: string) => void; onDraft?: ((key: string) => void) | null;
}) {
  const { ahead } = advice;
  const next = ahead[1] ?? null;
  const name = (key: string, text: string) => {
    const id = rowOf(key)?.playerId;
    return id ? <button type="button" onClick={() => openPlayer(id)} className="font-semibold text-ink decoration-ink-3 underline-offset-2 hover:underline">{text}</button>
      : <span className="font-semibold text-ink">{text}</span>;
  };
  const lasts = (stay: readonly number[]) => ahead.slice(1).map((a, i) => `${a.slot} ${pctOf(stay[i + 1] ?? 0)}`).join(" · ");
  const cuffLine = (h: AdviceHandcuff) => (
    <li key={h.key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>
        {name(h.key, h.name)} backs up {h.starter} ({h.team}).{" "}
        {h.gone == null ? "This is your last pick."
          : h.soon ? <span className="font-semibold text-gold">About to go: the room takes him before {next?.slot} {pctOf(h.gone)} of the time. If you want your handcuff, take him now.</span>
            : `He can wait: gone before ${next?.slot} ${pctOf(h.gone)} of the time (still there at ${lasts(h.stay)}).`}
      </span>
      {onDraft && h.soon && <Button size="sm" variant="ghost" aria-label={`Draft ${h.name}`} onClick={() => onDraft(h.key)}>Draft</Button>}
    </li>
  );
  const qb = advice.qbRoom && advice.qbRoom.route !== "past" ? advice.qbRoom : null;
  if (advice.wait.length === 0 && advice.needs.length === 0 && advice.handcuffs.length === 0 && !qb) return null;
  return (
    <div className="mt-3 space-y-2 rounded-[14px] border border-line bg-card p-4 text-[13px] text-ink-2">
      {advice.wait.length > 0 && next && (
        <div>
          <h4 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Higher on your board, and they can wait</h4>
          <ul className="mt-1 space-y-0.5">
            {advice.wait.map((p) => (
              <li key={p.key}>
                {name(p.key, p.name)} <span className="tabular-nums">({fmt(p.blend)})</span>: still there at <span className="tabular-nums">{lasts(p.stay)}</span>.
                {p.until != null && ` The room leaves him to ${ahead[p.until].slot} at least.`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {qb && (
        <div>
          <h4 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Your QB room</h4>
          <p className="mt-1">
            <span className={qb.route === "now" ? "font-semibold text-gold" : ""}>{qbRoomLine(qb, next?.slot ?? null)}</span>{" "}
            {qb.heldNames.length > 0 && <>Held: {qb.heldNames.map((h, i) => <span key={h.key}>{i > 0 ? ", " : ""}{name(h.key, h.name)}{h.weight < 1 ? ` (counts ${h.weight.toFixed(1)})` : ""}</span>)}. </>}
            {qb.route !== "met" && qb.best && <>The best left: {name(qb.best.key, qb.best.name)} <span className="tabular-nums">({fmt(qb.best.blend)})</span>. </>}
            <span className="text-ink-3">Established: top {QB_ESTABLISHED} QB on your board (21st to 24th count part), under {QB_AGE_LINE} on January 1; goal {QB_ROOM_GOAL} by the end of round {QB_ROOM_ROUND}.</span>
          </p>
        </div>
      )}
      {advice.needs.length > 0 && (
        <div>
          <h4 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">What your team is short of</h4>
          <ul className="mt-1 space-y-0.5">
            {advice.needs.map((n) => (
              <li key={n.pos}>
                <span className="font-semibold text-ink">{n.pos}</span>: you have {n.mine}, the other teams {n.room.toFixed(1)} each
                {n.held >= 0.5 ? ` (${n.held.toFixed(n.held % 1 ? 1 : 0)} of your rookie picks counted against it)` : ""}.{" "}
                {n.best ? <>The best left is {name(n.best.key, n.best.name)} <span className="tabular-nums">({fmt(n.best.blend)})</span>{n.later != null && next ? `; by ${next.slot} the best likely left is worth about ${fmt(n.later)}` : ""}. </> : "Nobody is left there. "}
                {n.route === "pick" ? <span className="font-semibold text-gold">The next rookie pick is worth more than any of them: take it and target a {n.pos} in the rookie draft.</span>
                  : n.route === "now" ? <span className="font-semibold text-gold">It drops off before your next pick: take one now.</span>
                    : "It holds: no need to take one this pick."}
              </li>
            ))}
          </ul>
        </div>
      )}
      {advice.handcuffs.length > 0 && (
        <div>
          <h4 className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Handcuffs</h4>
          <ul className="mt-1 space-y-1">{advice.handcuffs.map(cuffLine)}</ul>
        </div>
      )}
    </div>
  );
}

/** A grid cell's player, short: "J. Chase". */
const shortName = (name: string): string => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(" ")}` : name;
};

/** Every pick of the startup by round and board column (S6). */
function StartupGrid({ rounds, teamName, openPlayer }: {
  rounds: StartupGridCell[][]; teamName: (rosterId: number | null) => string; openPlayer: (id: string) => void;
}) {
  const columns = rounds[0] ?? [];
  return (
    <div className="overflow-x-auto rounded-[14px] border border-line">
      <table aria-label="Startup draft board" className="w-full border-collapse text-[12px]">
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-10 bg-card px-2 py-2 text-left font-semibold text-ink-3">Rd</th>
            {columns.map((c) => (
              <th key={c.draftSlot} scope="col" className="min-w-[7rem] px-1.5 py-2 text-center font-semibold text-ink-2">
                <span className="line-clamp-2">{teamName(c.original)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rounds.map((cells) => (
            <tr key={cells[0]?.round}>
              <th scope="row" className="sticky left-0 z-10 bg-card px-2 text-left font-semibold text-ink-3">{cells[0]?.round}</th>
              {cells.map((c) => (
                <td key={c.pickNo} className="p-0.5 align-top">
                  <div
                    aria-current={c.current ? "true" : undefined}
                    className={`relative h-[3.6rem] rounded-md border px-1.5 py-1 ${c.current ? "border-good ring-1 ring-good" : c.mine ? "border-gold/60 bg-raised" : "border-line bg-card"}`}
                  >
                    <span className="absolute right-1 top-0.5 text-[10px] tabular-nums text-ink-3">{c.slot}</span>
                    {c.made ? (
                      <>
                        <button type="button" onClick={() => openPlayer(c.made!.playerId)} title={c.made.name}
                          className="block max-w-full truncate pr-7 text-left font-medium text-ink hover:underline">
                          {shortName(c.made.name)}
                        </button>
                        {c.kicker ? (
                          <div className="truncate font-semibold text-gold">{c.kicker.slot ? `K → rookie ${c.kicker.slot}` : `K · kicker ${c.kicker.n}`}</div>
                        ) : (
                          <div className={`truncate ${posColor[c.made.pos] || "text-ink-3"}`}>{c.made.pos}{c.made.team ? ` · ${c.made.team}` : ""}</div>
                        )}
                        {c.traded && <div className="truncate text-[11px] text-ink-3">{c.mine ? "You" : teamName(c.holder)}</div>}
                      </>
                    ) : (
                      <div className="pt-3 text-ink-3">
                        {c.current && <div className="font-semibold text-good">On the clock</div>}
                        {(c.traded || (c.mine && !c.current)) && <div className="truncate">{c.mine ? "You" : `→ ${teamName(c.holder)}`}</div>}
                      </div>
                    )}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The user's team by lineup slot, and the rookie picks his kickers hold (S6). */
function YourTeam({ lineup, rookiePicks, openPlayer }: {
  lineup: StartupLineup; rookiePicks: { slot: string; kicker: string; value: number }[]; openPlayer: (id: string) => void;
}) {
  const name = (p: LineupPlayer) => p.playerId
    ? <button type="button" onClick={() => openPlayer(p.playerId!)} className="min-w-0 truncate text-left font-medium text-ink hover:underline">{p.name}</button>
    : <span className="min-w-0 truncate font-medium text-ink">{p.name}</span>;
  const starters = lineup.starters.reduce((s, x) => s + (x.player?.value ?? 0), 0);
  const bench = lineup.bench.reduce((s, p) => s + p.value, 0);
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <section aria-label="Your starters" className="rounded-[14px] border border-line bg-card p-4">
        <h3 className="mb-2 flex items-baseline justify-between text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
          <span>Starters</span><span className="tabular-nums normal-case tracking-normal">{fmt(starters)}</span>
        </h3>
        <ul className="space-y-1 text-[13px]">
          {lineup.starters.map((s, i) => (
            <li key={`${s.slot}-${i}`} className="flex items-center gap-2">
              <span className="w-10 shrink-0 text-[12px] font-semibold text-ink-3">{s.label}</span>
              {s.player ? (
                <>
                  <span className={`w-6 shrink-0 text-[12px] ${posColor[s.player.pos] || "text-ink-3"}`}>{s.player.pos}</span>
                  {name(s.player)}
                  <span className="ml-auto shrink-0 tabular-nums text-ink-2">{s.player.value > 0 ? fmt(s.player.value) : "—"}</span>
                </>
              ) : <span className="text-ink-3">Open</span>}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Your bench" className="rounded-[14px] border border-line bg-card p-4">
        <h3 className="mb-2 flex items-baseline justify-between text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
          <span>Bench</span><span className="tabular-nums normal-case tracking-normal">{fmt(bench)}</span>
        </h3>
        {lineup.bench.length === 0 ? <p className="text-[13px] text-ink-3">Nobody yet.</p> : (
          <ul className="space-y-1 text-[13px]">
            {lineup.bench.map((p) => (
              <li key={p.key} className="flex items-center gap-2">
                <span className={`w-6 shrink-0 text-[12px] ${posColor[p.pos] || "text-ink-3"}`}>{p.pos}</span>
                {name(p)}
                <span className="ml-auto shrink-0 tabular-nums text-ink-2">{p.value > 0 ? fmt(p.value) : "—"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Your rookie picks" className="rounded-[14px] border border-line bg-card p-4">
        <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Rookie picks</h3>
        {rookiePicks.length === 0 ? <p className="text-[13px] text-ink-3">None yet: each kicker you take is the rookie pick of his place.</p> : (
          <ul className="space-y-1 text-[13px]">
            {rookiePicks.map((p) => (
              <li key={p.slot} className="flex items-center gap-2">
                <span className="w-10 shrink-0 font-semibold text-gold">{p.slot}</span>
                <span className="min-w-0 truncate text-ink-2">K {p.kicker}</span>
                <span className="ml-auto shrink-0 tabular-nums text-ink-2">{p.value > 0 ? fmt(p.value) : "—"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** A team's lean in words: only said when its players run most of a year off the usual age. */
const leanText = (lean: number): string => (lean >= 0.75 ? `drafting older (+${lean.toFixed(1)} yr)` : lean <= -0.75 ? `drafting younger (−${Math.abs(lean).toFixed(1)} yr)` : "");

/** How many of the weighed first picks the table lists. */
const ADVICE_ROWS = 10;

/** Who goes before the user's next pick, and which of his best can wait (S9; the plan over his next picks 12/13). */
function RoomForecast({ forecast, advice, kickers, teamName, roomBoard }: {
  forecast: StartupForecast; advice: StartupAdvice | null; kickers: boolean; teamName: (rosterId: number | null) => string; roomBoard: RoomBoard;
}) {
  const { mine, next, onClock, ahead } = forecast;
  const take = advice?.picks.find((p) => p.key === advice.take) ?? null;
  const second = advice?.picks.find((p) => p.key !== advice.take) ?? null;
  const rows = advice ? [...advice.picks.slice(0, ADVICE_ROWS), ...advice.three.filter((p) => !advice.picks.slice(0, ADVICE_ROWS).some((x) => x.key === p.key))] : [];
  // The picks a "still there" column is shown for: every one of his picks the window was played to but the one he is on.
  const cols = ahead.map((a, i) => ({ ...a, i })).filter((a) => !(onClock && a.i === 0));
  const posLabel = (pos: string) => (pos === "PICK" ? "rookie pick" : pos);
  const teamLine = (t: ForecastTeam) => (
    <li key={`${t.rosterId}-${t.picks[0].pickNo}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="w-[4.5rem] shrink-0 font-semibold tabular-nums text-ink">{t.picks.map((p) => p.slot).join(", ")}</span>
      <span className="min-w-0 truncate text-ink-2">{teamName(t.rosterId)}</span>
      <span className="tabular-nums text-ink-3">
        QB {t.counts.QB} · RB {t.counts.RB} · WR {t.counts.WR} · TE {t.counts.TE}{kickers ? ` · K ${t.kickers}` : ""}{leanText(t.lean) ? ` · ${leanText(t.lean)}` : ""}
      </span>
      <span className="text-ink-2">
        → {t.takes.slice(0, 3).map((x) => `${posLabel(x.pos)} ${pctOf(x.chance)}`).join(" · ")}
        {t.likely.length > 0 && <span className="text-ink-3"> ({t.likely.map((l) => `${l.name} ${pctOf(l.chance)}`).join(", ")})</span>}
      </span>
    </li>
  );
  const before = forecast.teams.filter((t) => t.before), between = forecast.teams.filter((t) => !t.before);
  const verdict = (p: AdvicePick): string => {
    if (advice && p.key === advice.take) return onClock ? "take now" : "take";
    if (p.until != null) return `can wait to ${ahead[p.until].slot}`;
    if (p.gone != null && p.gone >= 0.5) return "won't last";
    return "";
  };
  return (
    <section aria-label="Before your next pick" className="rounded-[14px] border border-line bg-card p-4">
      <h3 className={`text-[12px] font-semibold uppercase tracking-[.06em] ${onClock ? "text-good" : "text-ink-3"}`}>
        {onClock ? "Who can wait" : `Before your pick ${mine.slot}`}
      </h3>
      <p className="mt-1 text-[13px] text-ink-2">
        {!next
          ? `${mine.slot} is your last pick${onClock ? "" : `, ${forecast.before} pick${forecast.before === 1 ? "" : "s"} away`}: take the best left on your board.`
          : take
            ? <>
              <span className="font-semibold text-ink">{onClock ? `Take ${take.name} now.` : `If he is there at ${mine.slot}, take ${take.name}.`}</span>{" "}
              {forecast.between === 0
                ? `You pick again at ${next.slot} with nobody between.`
                : `The room makes ${forecast.between} pick${forecast.between === 1 ? "" : "s"} before you pick again at ${next.slot}, and takes him ${pctOf(take.gone ?? 0)} of the time if you pass.`}{" "}
              {onClock
                ? `Read over your next ${ahead.length} picks (${ahead.map((a) => a.slot).join(", ")}): him first and then the best still there each time comes to about ${fmt(take.total)}`
                : `Read over your next ${ahead.length} picks (${ahead.map((a) => a.slot).join(", ")}), where he is there to take`}
              {second && Number.isFinite(second.behind) ? `${onClock ? "," : ": about"} ${fmt(second.behind)} more than starting with ${second.name}${second.behind < 0.01 * take.blend ? " (close enough that either is fine)" : ""}` : ""}.
            </>
            : `Nobody on your board is likely to reach ${mine.slot}.`}
        {!onClock && next ? ` ${forecast.before} pick${forecast.before === 1 ? "" : "s"} to go before ${mine.slot}.` : ""}
      </p>
      {next && rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table aria-label="The best on your board: take now or wait" className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="text-left text-[12px] text-ink-3">
                <th scope="col" className="py-1 pr-3 font-semibold">Player</th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">Blend</th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">Need</th>
                {cols.map((c) => <th key={c.pickNo} scope="col" className="px-2 py-1 text-right font-semibold">There at {c.slot}</th>)}
                <th scope="col" className="py-1 pl-2 text-right font-semibold">Taking him first</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.key} className="border-t border-line">
                  <th scope="row" className="py-1 pr-3 text-left font-medium text-ink">
                    <span className={`mr-1.5 text-[12px] ${posColor[p.pos] || "text-ink-3"}`}>{p.pos === "PICK" ? "PICK" : p.pos}</span>{p.name}
                    {verdict(p) && <span className={`ml-2 text-[12px] ${advice && p.key === advice.take ? "font-semibold text-gold" : "text-ink-3"}`}>{verdict(p)}</span>}
                  </th>
                  <td className="px-2 py-1 text-right tabular-nums text-ink">{fmt(p.blend)}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-ink-2">{Math.abs(p.need + p.qbRoom) >= 0.005 ? `${p.need + p.qbRoom > 0 ? "+" : "−"}${pctOf(Math.abs(p.need + p.qbRoom))}` : "—"}</td>
                  {cols.map((c) => {
                    const v = p.stay[c.i] ?? 0;
                    return <td key={c.pickNo} className={`px-2 py-1 text-right tabular-nums ${v < 0.35 ? "text-bad" : v >= WAIT_SAFE ? "text-good" : "text-ink-2"}`}>{pctOf(v)}</td>;
                  })}
                  <td className={`py-1 pl-2 text-right tabular-nums ${p.behind >= 0.5 ? "text-bad" : "text-ink-3"}`}>{p.behind < 0.5 ? "best" : Number.isFinite(p.behind) ? `−${fmt(p.behind)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {before.length > 0 && (
        <div className="mt-3">
          <h4 className="text-[12px] font-semibold text-ink-3">Picking before you at {mine.slot}: what each has, and what it is likely to take</h4>
          <ul className="mt-1 space-y-1 text-[12px]">{before.map(teamLine)}</ul>
        </div>
      )}
      {between.length > 0 && next && (
        <div className="mt-3">
          <h4 className="text-[12px] font-semibold text-ink-3">Picking between {mine.slot} and {next.slot}</h4>
          <ul className="mt-1 space-y-1 text-[12px]">{between.map(teamLine)}</ul>
        </div>
      )}
      <p className="mt-3 text-[12px] text-ink-3">
        The other teams don&apos;t draft from your blend: their picks are played {forecast.sims.toLocaleString()} times on the room&apos;s board
        ({roomBoard === "market"
          ? "Sleeper's ADP is off: FantasyCalc's order, with tight ends earlier and receivers later as your past rooms took them"
          : `${Math.round(STARTUP_ROOM_MODEL.adpShare * 100)}% Sleeper's ADP, the rest FantasyCalc's order`}), each team by what it still needs
        and how old it is drafting, as far as your next {ahead.length} pick{ahead.length === 1 ? "" : "s"}. What is left is then read on your blend. &quot;Taking him
        first&quot; plays each player as your pick now with the best still there at each pick after, so a player the room leaves for rounds
        comes out behind the one it is about to take: &quot;can wait&quot; is still there {pctOf(WAIT_SAFE)} of the time or more. Need is
        your count at a position against what the other teams hold of it: {pctOf(NEED_STEP)} of a player&apos;s value for each player you
        are short or over.
      </p>
    </section>
  );
}

/** What each pick still to make is worth (S7): the startup pick value chart. */
function PickValues({ model, ordered, teams, teamName, under, practice, roomBoard }: {
  model: StartupPickModel; ordered: boolean; teams: number; teamName: (rosterId: number | null) => string; under: boolean; practice: boolean;
  roomBoard: RoomBoard;
}) {
  const anyMine = model.picks.some((p) => p.mine);
  const [whose, setWhose] = useState<"all" | "mine">("all");
  const rows = useMemo(() => (whose === "mine" && anyMine ? model.picks.filter((p) => p.mine) : model.picks), [model, whose, anyMine]);
  const columns = useMemo((): Column<StartupChartPick>[] => [
    {
      id: "pick", label: "Pick", align: "left", firstDir: "asc", sortValue: (p) => p.pickNo,
      render: (p) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="w-11 shrink-0 font-semibold tabular-nums text-ink">{p.slot}</span>
          <span className="w-9 shrink-0 text-[12px] tabular-nums text-ink-3">#{p.pickNo}</span>
          {p.mine ? <Chip tone="gold">You</Chip> : p.holder != null ? <span className="truncate text-[12px] text-ink-2">{teamName(p.holder)}</span> : null}
          {p.traded && <span className="hidden truncate text-[12px] text-ink-3 sm:inline">from {teamName(p.original)}</span>}
        </span>
      ),
    },
    {
      id: "yours", label: "Yours", sortValue: (p) => p.yours,
      note: "What you are likely to take with it: the best of your board the room is likely to leave, with each of your own earlier picks taking its player first. For a pick you don't hold: if it were yours. Deep values are counted down as rooms trade them.",
      render: (p) => <span className="font-semibold text-ink">{fmt(p.yours)}</span>,
    },
    {
      id: "market", label: "Market", sortValue: (p) => p.market,
      note: "The room's price for the pick: the best still there on FantasyCalc's values when it comes, were the room to draft by them. What the other owner has in his head.",
      render: (p) => <span className="text-ink-2">{fmt(p.market)}</span>,
    },
    {
      id: "gap", label: "Gap", sortValue: (p) => p.gap,
      note: "Yours less the market's. Plus: the pick is worth more to you than rooms price it at.",
      render: (p) => <span className={gapTone(p.gap)}>{signed(p.gap)}</span>,
    },
    {
      id: "likely", label: "Likely there", align: "left",
      note: `Who the pick most likely takes off your board, with the chance of each: where rooms usually take a player (${roomBoard === "market" ? "FantasyCalc's order moved by position, Sleeper's ADP being off" : "Sleeper's ADP mixed with FantasyCalc's order"}; a kicker, your own past kicker startups) and how far one room strays from it, measured on your past startups.`,
      render: (p) => (
        <span className="block max-w-[28rem] truncate text-[12px] text-ink-2">
          {p.likely.length ? p.likely.map((l) => `${l.name} ${Math.round(l.chance * 100)}%`).join(" · ") : "—"}
        </span>
      ),
    },
    {
      id: "board", label: "Nth on your board", core: false, sortValue: (p) => p.board,
      note: "The least the pick is worth to you: what is left if every pick before it took the best of your own board.",
      render: (p) => <span className="text-ink-2">{fmt(p.board)}</span>,
    },
  ], [teamName, roomBoard]);
  return (
    <section aria-label="Startup pick values" className="space-y-2">
      <p className="text-[13px] text-ink-2">
        What each pick still to make is worth: the player it takes. <span className="text-ink">Yours</span> is the best of your board the room is
        likely to leave for it; <span className="text-ink">Market</span> is the room&apos;s price, the best still there on FantasyCalc&apos;s values.
        {model.floor > 0 ? ` Under ${fmt(model.floor)} (the market's value at the end of round ${STARTUP_DEPTH.round}) a value counts for less, as rooms trade depth.` : ""}{" "}
        {practice
          ? "These are the practice's picks: Trade → Calculator reads only a real startup's."
          : ordered
            ? `Trade → Calculator reads these: ${under ? "this startup's picks are" : "once the order is set, this startup's picks are"} on both sides there.`
            : "No draft order to read yet, so nobody holds a pick and each reads as if it were yours."}
      </p>
      <DataTable
        id="startup-picks"
        label="Startup pick values"
        columns={columns}
        rows={rows}
        rowKey={(p) => String(p.pickNo)}
        sortedNote="In pick order"
        pageSize={teams * 10 || 120}
        emptyText="No pick left to make."
        divider={(p, prev) => (p.round !== prev?.round ? `Round ${p.round}` : null)}
        toolbar={anyMine ? (
          <Segmented label="Whose picks" value={whose} onChange={setWhose}
            options={[{ id: "all" as const, label: "Every pick" }, { id: "mine" as const, label: `Yours (${model.picks.filter((p) => p.mine).length})` }]} />
        ) : undefined}
      />
      <p className="text-[12px] text-ink-3">
        A player&apos;s chance of being there is read from a curve {roomSpread(roomBoard)} × √pick picks wide around where rooms usually take him
        (checked on your startups since 2024{roomBoard === "market" ? "; wider than with Sleeper's ADP on, since a room strays further from FantasyCalc's order than from a real ADP" : ""}); the best of a board still there at pick 12 is usually its 7th or 8th, at pick 72 about its
        50th. For your next two picks the board&apos;s &quot;There at&quot; column plays the room team by team instead.
      </p>
    </section>
  );
}

/** Where the Nth of each position went in the user's past startups (his idea, 12/12: "typical WR7 goes bettween pick A
 *  and B"). To plan by; the room's board is not built from it. */
function PositionSlots({ kind, kickerPicks }: { kind: StartupClass; kickerPicks: readonly number[] }) {
  const curves = slotCurves(kind);
  const count = kind === "kickers" ? MARKET_BOARD.fitted.kickers : MARKET_BOARD.fitted.rookies;
  const rows = SLOT_ROWS.filter((n) => ROOM_POSITIONS.some((pos) => slotOf(curves[pos], n)));
  if (rows.length === 0 || !(count > 0)) return null;
  const at = (x: number) => placeToPick(Math.round(x), kickerPicks);
  return (
    <details className="text-[12px] text-ink-3">
      <summary className="cursor-pointer text-[13px] text-ink-2">Where each position usually goes</summary>
      <p className="mt-1">
        The pick where the 1st, 2nd, 3rd … of each position went in your {count} past Superflex startups that took {kind === "kickers" ? "kickers as rookie picks" : "the rookies themselves"}:
        the middle startup, and in brackets the middle half of them{kickerPicks.length > 0 ? " (counted with the rookie picks where your rooms usually take each kicker)" : ""}.
        To plan a position by: if you want one of the first {Math.min(12, curves.QB.mid.length)} quarterbacks, the last of them is usually gone by pick {at(slotOf(curves.QB, Math.min(12, curves.QB.mid.length))?.hi ?? 0)}.
        The room&apos;s board is not built from this table: laid on these slots, a value site&apos;s order was further from where your rooms took
        players than the site&apos;s own order, because it drops how far apart two players are priced.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table aria-label="Where the Nth of each position went" className="border-collapse text-[12px] tabular-nums">
          <thead>
            <tr className="text-left text-ink-3">
              <th scope="col" className="py-1 pr-4 font-semibold">Nth taken</th>
              {ROOM_POSITIONS.map((pos) => <th key={pos} scope="col" className="px-3 py-1 text-right font-semibold">{pos}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <tr key={n} className="border-t border-line">
                <th scope="row" className="py-1 pr-4 text-left font-medium text-ink-2">{n}</th>
                {ROOM_POSITIONS.map((pos) => {
                  const s = slotOf(curves[pos], n);
                  return (
                    <td key={pos} className="px-3 py-1 text-right text-ink-2">
                      {s ? <>pick <span className="font-semibold text-ink">{at(s.mid)}</span> <span className="text-ink-3">({at(s.lo)}–{at(s.hi)})</span></> : "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export default function StartupBoardTab({ user, leagues, nflState, openPlayer, onSwitchLeague, onOpenAllDrafts }: Props) {
  const { selectedLeague, rosters, users } = useLeague();
  const players = usePlayers();
  const night = useDraftNightState();
  const { updateSettings } = useAppSettingsContext();
  const leagueId = selectedLeague?.league_id ?? null;

  // With no draft to read, the user can still look at the league as either kind of startup (kept per league).
  const [preview, setPreview] = useState<{ leagueId: string; kind: StartupClass } | null>(null);
  // P2: the league's practice startup, if one is going (this device only).
  const practiceApi = usePracticeStartup(leagueId);
  const session: PracticeSession | null = practiceApi.session;
  // The league's startup, read once for this board and the Trade Calculator (hooks/useLeagueStartup.ts); a practice
  // stands in for it here.
  const {
    draft, realDraft, realTradedPicks, practice, stage, live, picks, checkedAt, checked, draftRow, myRosterIds, season, teams, read, pool, status,
    sources, history, board, order, pickModel, forecast, advice, kickerRoomOn, kickerRoomOf, roomBoard, qbAgeOn,
  } = useLeagueStartup({
    user, leagues, nflState, previewKind: preview && preview.leagueId === leagueId ? preview.kind : null, forecast: true, practice: session,
  });
  const realStage = realDraft ? draftStage(realDraft.status) : null;

  // The grid and the user's team (S6): every pick and who holds it, from the draft's own traded picks.
  const grid = useMemo(() => {
    if (!order) return null;
    return startupGrid({
      order, picks, myRosterIds, kickers: read?.kind === "kickers" ? read.kickers : [],
      currentPickNo: stage === "live" ? draftRow?.current?.pickNo ?? null : null,
    });
  }, [order, picks, myRosterIds, read, stage, draftRow]);
  const team = useMemo(() => {
    if (!draft || !board || !read || myRosterIds.size === 0) return null;
    const byKey = new Map(board.rows.map((r) => [r.key, r]));
    const kickerPicks = read.kind === "kickers" && !read.kSlot;
    const mine: LineupPlayer[] = [];
    for (const p of picks) {
      if (!p.player_id || !myRosterIds.has(Number(p.roster_id))) continue;
      const pos = String(p.metadata?.position ?? players[p.player_id]?.position ?? "");
      if (kickerPicks && pos === "K") continue;
      const name = [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || players[p.player_id]?.full_name || String(p.player_id);
      mine.push({ key: String(p.player_id), playerId: String(p.player_id), name, pos, value: byKey.get(String(p.player_id))?.blend ?? 0 });
    }
    return {
      lineup: startupLineup(selectedLeague?.roster_positions, mine),
      rookiePicks: kickerPicks
        ? myKickerPicks(read, myRosterIds).map((k) => ({ slot: k.slot!, kicker: k.name, value: byKey.get(`pick:${k.slot}`)?.blend ?? 0 }))
        : [],
    };
  }, [draft, board, read, myRosterIds, picks, players, selectedLeague]);
  // S8: the startup's picks read against this board.
  const report = useMemo(() => {
    if (!draft || !board || !pool || !read || rosters.length === 0) return null;
    const made = reportPicksFromDraft({
      picks, order, kickers: read.kind === "kickers" ? read.kickers : [], teams: read.teams || teams,
      nameOf: (id) => players[id]?.full_name ?? undefined, posOf: (id) => players[id]?.position ?? undefined,
    });
    if (made.length === 0) return null;
    return startupReport({
      rows: board.rows, picks: made, myRosterIds, rosterPositions: selectedLeague?.roster_positions, modelShare: pool.modelShare,
      teams: rosters.map((r) => ({ rosterId: r.roster_id, name: users[String(r.owner_id ?? "")] || `Team ${r.roster_id}` })),
    });
  }, [draft, board, pool, read, rosters, users, picks, order, teams, players, myRosterIds, selectedLeague]);
  // A finished startup opens on its report; one under way on the board.
  const [viewPick, setView] = useState<View | null>(null);
  const wanted: View = viewPick ?? (stage === "done" && report ? "report" : "board");
  const view: View = (wanted === "grid" && !grid) || (wanted === "team" && !team) || (wanted === "picks" && !pickModel) || (wanted === "report" && !report) ? "board" : wanted;
  const teamName = useCallback(
    (rid: number | null) => (rid == null ? "?" : myRosterIds.has(rid) ? "You" : users[String(rosters.find((r) => r.roster_id === rid)?.owner_id ?? "")] || `Team ${rid}`),
    [myRosterIds, users, rosters],
  );

  // P2: where the practice stands, his pick, and the room's picks since his last one against what the board said.
  const clock = useMemo(() => (session && practice ? practiceClock(session.state) : null), [session, practice]);
  const [practiceNote, setPracticeNote] = useState<string | null>(null);
  const [said, setSaid] = useState<{ seed: number; from: number; pickNo: number; slot: string; entries: { key: string; name: string; chance: number }[] } | null>(null);
  const takeNow = practiceApi.take;
  const onDraft = useCallback((key: string) => setPracticeNote(takeNow(key)), [takeNow]);
  const canDraft = !!clock && clock.mine && !clock.done;
  const runPractice = (to: "one" | "mine" | "end", seat: "user" | "room" = "user") => {
    setPracticeNote(null);
    // The first run after his pick: what the board says now about his best, to set against what the room does.
    if (session && forecast && !forecast.onClock && seat === "user" && board) {
      const from = practiceSinceMine(session.state.picks);
      if (session.state.picks.length === from) {
        // What the board is saying now: its three, who it says can wait, and the best of the blend.
        const told = advice ? [...advice.three, ...advice.wait, ...advice.picks.slice(0, 6)] : [];
        const keys = [...told.map((p) => p.key), ...board.best.map((b) => b.row.key)];
        const nameOf = new Map([...told.map((p) => [p.key, p.name] as const), ...board.best.map((b) => [b.row.key, b.row.name] as const)]);
        const entries = [...new Set(keys)]
          .map((key) => ({ key, name: nameOf.get(key) ?? key, chance: forecast.there.get(key)?.mine ?? null }))
          .filter((e): e is { key: string; name: string; chance: number } => e.chance != null);
        setSaid({ seed: session.state.setup.seed, from, pickNo: forecast.mine.pickNo, slot: forecast.mine.slot, entries });
      }
    }
    practiceApi.run(to, seat);
  };
  const roomRun = useMemo((): { picks: RoomRunPick[]; said: BoardSaid | null } | null => {
    if (!session || !practice) return null;
    const { state } = session;
    const slotOf = new Map((order ?? []).map((o) => [o.pickNo, o.slot]));
    const playerOf = new Map(session.pool.players.map((p) => [p.key, p]));
    const kickerOf = new Map(session.pool.kickers.map((k) => [k.key, k]));
    const realAt = practiceReplayAt(state.setup);
    const run = practiceRoomRun(state).map((p): RoomRunPick => {
      const pl = playerOf.get(p.key);
      return {
        pickNo: p.pickNo, slot: slotOf.get(p.pickNo) ?? `#${p.pickNo}`, team: teamName(p.rosterId),
        name: pl?.name ?? kickerOf.get(p.key)?.name ?? realAt?.get(p.pickNo)?.name ?? p.key,
        pos: pl?.pos ?? (kickerOf.has(p.key) ? "PICK" : realAt?.get(p.pickNo)?.pos ?? ""), place: p.place, far: p.far,
        ...(p.instead != null ? { instead: p.instead } : {}),
      };
    });
    const from = practiceSinceMine(state.picks);
    let boardSaid: BoardSaid | null = null;
    if (said && said.seed === state.setup.seed && said.from === from && state.picks.length >= from) {
      const after = state.picks.slice(from).filter((p) => p.pickNo < said.pickNo);
      const nowAt = practiceClock(state);
      boardSaid = {
        slot: said.slot, complete: nowAt.done || (nowAt.pick?.pickNo ?? 0) >= said.pickNo,
        entries: said.entries.map((e) => {
          const g = after.find((p) => p.key === e.key);
          return { ...e, gone: g ? { slot: slotOf.get(g.pickNo) ?? `#${g.pickNo}`, team: teamName(g.rosterId) } : null };
        }),
      };
    }
    return { picks: run, said: boardSaid };
  }, [session, practice, order, said, teamName]);

  // P4: Move a pick: the practice's picks still to come with who holds each, and the ones held away from their column.
  const moves = useMemo(() => {
    if (!session || !practice) return null;
    const all = practiceOrder(session.state.setup);
    const made = new Set(session.state.picks.map((p) => p.pickNo));
    return {
      picks: all.filter((p) => !made.has(p.pickNo) && p.ownerRosterId != null).map((p) => ({ pickNo: p.pickNo, slot: p.slot, holder: p.ownerRosterId! })),
      moved: all.filter((p) => p.originalRosterId != null && p.ownerRosterId != null && p.originalRosterId !== p.ownerRosterId)
        .map((p) => ({ slot: p.slot, from: p.originalRosterId!, to: p.ownerRosterId! })),
      teams: [...new Set(Object.values(session.state.setup.seats).map(Number))],
    };
  }, [session, practice]);

  // P2: who the user is in this league, and what a practice of it would be.
  const myRosterId = useMemo(() => (user?.user_id ? rosters.find((r) => ownsRoster(r, user.user_id))?.roster_id ?? null : null), [rosters, user]);
  const realPre = realDraft && realStage === "pre" ? realDraft : null;
  const offerReal = useMemo(() => {
    if (!realPre) return null;
    return {
      seat: realSeat(realPre, myRosterId), teams: Number(realPre.settings?.teams) || teams, rounds: Number(realPre.settings?.rounds ?? realPre.rounds) || 0,
      reversalRound: Number(realPre.settings?.reversal_round) || 0,
      trades: (realTradedPicks ?? []).filter((t) => String(t.season) === String(realPre.season) && Number(t.owner_id) !== Number(t.roster_id)).length,
    };
  }, [realPre, myRosterId, teams, realTradedPicks]);
  const offerWhy = !user?.user_id
    ? "A practice needs to know which team is yours: sign in with your Sleeper name."
    : myRosterId == null
      ? "You have no team in this league, so there is no seat to practice from."
      : rosters.length < 2
        ? "The league's teams aren't read yet."
        : read?.kind === "kickers" && history.status === "loading"
          ? "Reading your past kicker startups first (where rooms take each kicker)…"
          : null;
  const beginPractice = (c: PracticeOfferChoice) => {
    if (!selectedLeague || !read || !pool || myRosterId == null) return;
    const setup = practiceSetupForLeague({
      seed: newPracticeSeed(), leagueId: selectedLeague.league_id, season, kind: read.kind, slots: roomSlots(selectedLeague.roster_positions),
      rosterIds: rosters.map((r) => r.roster_id), myRosterId, teams: read.teams || teams, seat: c.seat, rounds: c.rounds,
      reversalRound: c.reversalRound, draft: realPre, tradedPicks: realTradedPicks, variance: c.variance, board: roomBoard, startedAt: 0,
    });
    practiceApi.begin(setup, practicePool(pool.rows, kickerRoomOf, roomBoard));
    setPracticeNote(null);
    setSaid(null);
    setView(null);
    setShowPick(null);
  };

  // P5: the league's finished startup can be replayed: the other teams make their real picks, he drafts his seat again.
  const realDone = realDraft && realStage === "done" ? realDraft : null;
  const offerReplay = useMemo((): PracticeOfferReplay | null => {
    if (!realDone || practice || myRosterId == null) return null;
    const made = picks.filter((p) => p.player_id);
    const mine = made.filter((p) => Number(p.roster_id) === myRosterId).length;
    if (made.length === 0 || mine === 0) return null;
    const last = Number(realDone.last_picked);
    // "Days ago" as of the read of the startup the board is showing.
    const at = Number(checkedAt);
    return { picks: made.length, mine, days: last > 0 && at > 0 ? Math.max(0, Math.floor((at - last) / 86_400_000)) : null };
  }, [realDone, practice, myRosterId, picks, checkedAt]);
  const beginReplay = () => {
    if (!selectedLeague || !read || !pool || myRosterId == null || !realDone) return;
    const roomPool = practicePool(pool.rows, kickerRoomOf, roomBoard);
    const last = Number(realDone.last_picked);
    const setup = practiceSetupForLeague({
      seed: newPracticeSeed(), leagueId: selectedLeague.league_id, season, kind: read.kind, slots: roomSlots(selectedLeague.roster_positions),
      rosterIds: rosters.map((r) => r.roster_id), myRosterId, teams: read.teams || teams, rounds: draftRounds(realDone) ?? 0,
      draft: realDone, tradedPicks: realTradedPicks, variance: "real", board: roomBoard, startedAt: 0,
      replay: {
        draftId: String(realDone.draft_id), finishedAt: last > 0 ? last : null,
        picks: practiceReplayPicks({ picks, kickers: read.kind === "kickers" && !read.kSlot ? read.kickers : [], pool: roomPool }),
      },
    });
    practiceApi.begin(setup, roomPool);
    setPracticeNote(null);
    setSaid(null);
    setView("board");
    setShowPick(null);
  };
  // What the bar says of a replay: how many of the other teams' picks were their real ones, and his real pick here.
  const barReplay = useMemo((): PracticeBarReplay | null => {
    if (!session || !practice || !clock) return null;
    const realAt = practiceReplayAt(session.state.setup);
    if (!realAt) return null;
    const room = session.state.picks.filter((p) => p.by === "room");
    const filled = room.filter((p) => p.instead != null).length;
    const mine = clock.mine && clock.pick ? realAt.get(clock.pick.pickNo) ?? null : null;
    return {
      real: room.length - filled, filled,
      mine: mine ? {
        name: mine.take === "kicker" ? `a rookie pick (${mine.name})` : mine.name, pos: mine.take === "kicker" ? "" : mine.pos,
        gone: mine.take === "player" && session.state.picks.some((p) => p.key === mine.key),
      } : null,
    };
  }, [session, practice, clock]);

  // P5: does the advice win? The practice's draft played many times with his seat drafted three ways.
  const trial = usePracticeTrial();
  const trialSig = useMemo(() => {
    if (!session) return "";
    const s = session.state.setup;
    return [s.leagueId, s.myRosterId, s.teams, s.rounds, s.reversalRound, s.kind, s.variance, s.board ?? "adp", s.replay?.draftId ?? "", JSON.stringify(s.seats), JSON.stringify(s.trades)].join("|");
  }, [session]);
  const trialRun = trial.run && trial.run.sig === trialSig ? trial.run : null;
  const startTrial = (rooms: number) => {
    if (!session || !board || !pool || !selectedLeague) return;
    const draft = { ...trialDraftOf(session.state.setup, session.pool), qbAgeOn };
    const ctx = {
      teams: rosters.map((r) => ({ rosterId: r.roster_id, name: teamName(r.roster_id) })), myRosterId: session.state.setup.myRosterId,
      rosterPositions: selectedLeague.roster_positions, modelShare: pool.modelShare,
    };
    trial.start({ sig: trialSig, draft, rows: board.rows, ctx, seeds: trialSeeds(newPracticeSeed(), rooms), real: trialRealTeam(draft, board.rows, ctx) });
  };

  // The top bar's refresh reads the startup again (a startup under way) and the user's unfinished drafts (the watch).
  const liveRefresh = live.refresh, watchRefresh = night.watch.refresh;
  const refreshBoth = useCallback(() => { liveRefresh(); watchRefresh(); }, [liveRefresh, watchRefresh]);
  useRefreshSpot(draft && !practice && stage !== "done" ? {
    id: "startup-board",
    label: stage === "live" ? "Read this startup's picks and trades again, straight from Sleeper" : "Read your unfinished drafts again, straight from Sleeper",
    updatedAt: checkedAt,
    busy: night.watch.refreshing || live.busy,
    onRefresh: refreshBoth,
  } : null);

  // Sleeper's ADP on or off (the account's; a practice under way moves with it: its room drafts off the new board from
  // the next pick on).
  const setBoardApi = practiceApi.setBoard;
  const setRoomBoard = useCallback((next: RoomBoard) => {
    updateSettings((prev) => withStartupRoomBoard(prev, next));
    if (practice && pool) { setBoardApi(next, practicePool(pool.rows, kickerRoomOf, next)); setSaid(null); }
  }, [updateSettings, practice, pool, kickerRoomOf, setBoardApi]);
  // Sleeper's list is of this year's drafts from about March to the season's start; before that it is last summer's or
  // a few early drafts (the user, 12/12: "It's always super sloppy till like March").
  const adpSeason = useMemo(() => { const m = new Date().getMonth(); return m >= 2 && m <= 7; }, []);
  // Where rooms usually take each kicker, in order: the picks the position table steps over.
  const kickerUsual = useMemo(() => {
    if (pool?.kind !== "kickers") return [];
    const out: number[] = [];
    for (let n = 1; n <= pool.counts.picks; n++) { const at = kickerRoomOf(n)?.pickNo; if (at != null) out.push(at); }
    return out;
  }, [pool, kickerRoomOf]);

  const [pos, setPos] = useRememberedState<PosFilter>("table:startup-board:pos", "ALL");
  const [showPick, setShowPick] = useState<Show | null>(null);
  const [search, setSearch] = useState("");
  const anyTaken = (board?.taken ?? 0) > 0;
  // A finished startup opens on everyone (who went where the board had him); one under way on who is left.
  const show: Show = !anyTaken ? "all" : showPick ?? (stage === "done" ? "all" : "left");
  const posShown: PosFilter = pos === "PICK" && pool?.kind !== "kickers" ? "ALL" : pos;

  // Who is left: one row for the next kicker (S6: the later picks can't be had until it goes), all of them under Picks.
  const leftRow = useCallback((r: StartupBoardRow, pickFilter: boolean) => !r.taken && (r.kind !== "pick" || r.open || pickFilter), []);
  const rows = useMemo((): StartupBoardRow[] => {
    if (!board) return [];
    const q = search.trim().toLowerCase();
    return board.rows.filter((r) =>
      (show === "all" || leftRow(r, posShown === "PICK")) && (posShown === "ALL" || r.pos === posShown) && (!q || r.name.toLowerCase().includes(q)));
  }, [board, show, posShown, search, leftRow]);
  const leftCount = useMemo(() => (board ? board.rows.filter((r) => leftRow(r, false)).length : 0), [board, leftRow]);

  const tierOfRow = useMemo(() => new Map((board?.tiers ?? []).map((t) => [t.tier, t])), [board]);

  // The three cards: with a draft to read, the three best first picks of his next few picks (the third a pressing
  // need's answer when it isn't among them); without, the first three of the blend.
  const rowByKey = useMemo(() => new Map((board?.rows ?? []).map((r) => [r.key, r])), [board]);
  const rowOf = useCallback((key: string) => rowByKey.get(key) ?? null, [rowByKey]);
  const threeCards = useMemo(() => {
    if (!board) return [];
    const leftIn = (r: StartupBoardRow) => (r.tier != null ? tierOfRow.get(r.tier)?.left ?? 0 : 0);
    if (!advice) {
      return board.best.map((b, i) => ({
        row: b.row, label: i === 0 ? "Best left" : i === 1 ? "Second" : "Third", leftInTier: b.leftInTier, pick: null as AdvicePick | null, need: null as AdviceNeed | null,
      }));
    }
    return advice.three.flatMap((p, i) => {
      const row = rowByKey.get(p.key);
      if (!row) return [];
      const need = advice.needs.find((n) => n.pick === p.key) ?? null;
      const label = p.why === "qb" ? "Your QB room" : need && p.why === "need" ? `Need: ${need.pos}` : i === 0 ? (advice.onClock ? "Take now" : `Take at ${advice.ahead[0].slot}`) : i === 1 ? "Second choice" : "Third choice";
      return [{ row, label, leftInTier: leftIn(row), pick: p as AdvicePick | null, need }];
    });
  }, [board, advice, rowByKey, tierOfRow]);
  // The best of his board he could take at the pick (while he waits for it: of those likely to be there).
  const topPick = useMemo((): AdvicePick | null => {
    if (!advice) return null;
    const reach = advice.picks.filter((p) => advice.onClock || p.pos === "PICK" || (p.stay[0] ?? 0) >= REACH_MIN);
    return reach.reduce<AdvicePick | null>((best, p) => (!best || p.blend > best.blend ? p : best), null);
  }, [advice]);

  const columns = useMemo((): Column<StartupBoardRow>[] => [
    ...(canDraft ? [{
      id: "draft", label: "Draft", name: "Draft (practice)", align: "left",
      render: (r: StartupBoardRow) => (!r.taken && (r.kind !== "pick" || r.pick?.next)
        ? <Button variant="primary" size="sm" aria-label={`Draft ${r.name}`} onClick={() => onDraft(r.key)}>Draft</Button>
        : null),
    } satisfies Column<StartupBoardRow>] : []),
    {
      id: "player", label: "Player", align: "left", sortValue: (r) => r.name, firstDir: "asc",
      render: (r) => (
        // On a phone this column stays put while the numbers slide, so it is kept narrow there: no photo, team or
        // tags (the tags that say a row can't be taken stay).
        <span className={`flex min-w-0 max-w-[11.5rem] items-center gap-2 sm:max-w-[26rem] ${r.taken ? "opacity-50" : ""}`}>
          <span className="w-6 shrink-0 text-right text-[12px] text-ink-3 sm:w-7">{r.rank}</span>
          <span className="hidden shrink-0 sm:block"><PlayerPhoto playerId={r.playerId} name={r.name} size={28} /></span>
          <span className="w-8 shrink-0 text-[12px] text-ink-3 sm:w-9">{r.kind === "pick" ? "PICK" : `${r.pos}${r.posRank}`}</span>
          {r.playerId ? (
            <button type="button" onClick={() => openPlayer(r.playerId!)} className={`min-w-0 truncate text-left font-medium text-ink decoration-ink-3 underline-offset-2 hover:underline ${r.taken ? "line-through" : ""}`}>{r.name}</button>
          ) : (
            <span className={`min-w-0 truncate font-medium text-ink ${r.taken ? "line-through" : ""}`}>{r.name}</span>
          )}
          {r.kind !== "pick" && <span className="hidden text-[12px] text-ink-3 sm:inline">{r.team || "FA"}{r.age != null ? ` · ${Math.floor(r.age)}` : ""}</span>}
          {r.taken && <Chip>Taken</Chip>}
          {!r.taken && r.pick?.next && <Chip tone="gold">Next kicker taken</Chip>}
          {!r.taken && r.pick && !r.pick.next && <span className="hidden text-[12px] text-ink-3 sm:inline">kicker {r.pick.n}</span>}
          {(r.board || r.basis === "peers" || r.basis === "model") && (
            <span className="hidden items-center gap-2 sm:flex">
              {r.board && <Chip>Your board #{r.board.place}</Chip>}
              {r.basis === "peers" && <Chip>No model line</Chip>}
              {r.basis === "model" && <Chip>Not in FantasyCalc</Chip>}
            </span>
          )}
        </span>
      ),
    },
    {
      id: "blend", label: "Blend", sortValue: (r) => r.blend,
      note: "What the board is ordered by. A veteran: half your model's value, half FantasyCalc's. A rookie pick or a rookie ranked on your board: your Pick Values.",
      render: (r) => <span className="font-semibold text-ink">{fmt(r.blend)}</span>,
    },
    {
      id: "tier", label: "Tier", firstDir: "asc", sortValue: (r) => r.tier,
      note: `Value brackets counted down from the best on the board: each tier's floor is ${Math.round(TIER_STEP * 100)}% of its ceiling. A tier is a real step down in value, and it doesn't move as players are taken.`,
      render: (r) => <span className="text-ink-2">{r.tier != null ? `T${r.tier}` : "—"}</span>,
    },
    {
      id: "model", label: "Model", sortValue: (r) => r.model,
      note: "Your model's dynasty value in this league's lineup, size and scoring, on the market's scale (the number Players → Model vs Market shows). None for a rookie pick, or for a player the model has no next-season line for.",
      render: (r) => <span className="text-ink">{r.model != null ? fmt(r.model) : "—"}</span>,
    },
    {
      id: "market", label: "FantasyCalc", sortValue: (r) => (r.market > 0 ? r.market : null),
      note: "FantasyCalc's value as this league prices it. For a rookie pick: FantasyCalc's own price for the pick.",
      render: (r) => <span className="text-ink-2">{r.market > 0 ? fmt(r.market) : "—"}</span>,
    },
    {
      id: "gap", label: "Gap", sortValue: (r) => r.gap,
      note: "Your side less FantasyCalc's: the model's value for a player, your Pick Values for a rookie pick or a rookie on your board. Plus: you have him higher than the market does.",
      render: (r) => <span className={gapTone(r.gap)}>{r.gap != null ? signed(r.gap) : "—"}</span>,
    },
    roomBoard === "market" ? {
      id: "adp", label: "Room pick", firstDir: "asc", sortValue: (r) => r.roomPick,
      note: "Sleeper's ADP is off, so this is the pick where the room's board has him go: FantasyCalc's order as this league prices it, with tight ends earlier and receivers later as your past rooms took players a value site has there. Beside the blend, never in it. A rookie pick: the pick where your own past kicker startups took that kicker.",
      render: (r) => {
        const shift = r.kind !== "pick" && r.marketRank != null ? marketShift(r.pos, r.marketRank) : 0;
        return (
          <span className="text-ink-2" title={Math.abs(shift) >= 0.02 ? `${r.pos}s FantasyCalc has about here go ${Math.round(Math.abs(Math.exp(shift) - 1) * 100)}% ${shift < 0 ? "earlier" : "later"} in your rooms` : undefined}>
            {r.roomPick != null ? `~${r.roomPick}` : "—"}
          </span>
        );
      },
    } : {
      id: "adp", label: "ADP", firstDir: "asc", sortValue: (r) => r.adp ?? r.usual?.pickNo ?? null,
      note: "Sleeper's dynasty ADP in this league's format: where rooms take him. Beside the blend, never in it. A rookie pick: the pick where your own past kicker startups took that kicker, in the middle (~), since Sleeper's kicker ADP is of leagues that start a kicker.",
      render: (r) => <span className="text-ink-2">{r.adp != null ? r.adp.toFixed(1) : r.usual ? `~${r.usual.pickNo}` : "—"}</span>,
    },
    ...(forecast ? [{
      id: "there", label: `There at ${(forecast.onClock && forecast.next ? forecast.next : forecast.mine).slot}`,
      sortValue: (r: StartupBoardRow) => thereAt(forecast, r),
      note: forecast.onClock && forecast.next
        ? "The chance he is still there at your pick after this one if you don't take him now: the room's picks between, played on the room's board with each team's needs and lean."
        : "The chance he is still there when your next pick comes: the room's picks before it, played on the room's board with each team's needs and lean.",
      render: (r: StartupBoardRow) => { const v = thereAt(forecast, r); return <span className={v == null ? "text-ink-3" : v < 0.35 ? "text-bad" : v > 0.75 ? "text-good" : "text-ink-2"}>{v != null ? pctOf(v) : "—"}</span>; },
    } satisfies Column<StartupBoardRow>] : []),
    {
      id: "room", label: "Room", core: false, sortValue: (r) => r.room,
      note: roomBoard === "market"
        ? "The pick where the room's board has him go (the Room pick column) less his place on this board. Plus: rooms usually take him later than the blend has him, so he may still be there a round on."
        : "Sleeper's ADP less his place among the players here (a rookie pick: where your past kicker startups took that kicker, less its place on this board). Plus: rooms usually take him later than the blend has him, so he may still be there a round on.",
      render: (r) => <span className={r.room == null ? "text-ink-3" : "text-ink-2"}>{r.room != null ? signed(r.room) : "—"}</span>,
    },
    {
      id: "modelRank", label: "Model rank", core: false, firstDir: "asc", sortValue: (r) => r.modelRank,
      render: (r) => <span className="text-ink-2">{r.modelRank ?? "—"}</span>,
    },
    {
      id: "marketRank", label: "FC rank", name: "FantasyCalc rank", core: false, firstDir: "asc", sortValue: (r) => r.marketRank,
      render: (r) => <span className="text-ink-2">{r.marketRank ?? "—"}</span>,
    },
  ], [openPlayer, forecast, canDraft, onDraft, roomBoard]);

  if (!selectedLeague || !read) return <EmptyState>Pick a league first (in the sidebar): the board is in its lineup and scoring.</EmptyState>;

  const dormant = isDraftBoardDormant(nflState);
  const otherStartups = night.rows.filter((r) => r.kind === "startup" && r.group !== "done" && r.leagueId !== leagueId);
  const kickers = read.kind === "kickers";
  const setKind = (kind: StartupClass) => {
    if (practice) return;
    if (draft) updateSettings((prev) => withStartupCall(prev, draft.draft_id, kind === read.auto ? null : kind));
    else setPreview(kind === read.auto ? null : { leagueId: selectedLeague.league_id, kind });
  };

  const standingReal = !draft
    ? dormant
      ? `Drafts aren't read in Weeks 1–17, so this is the board a startup in ${selectedLeague.name} held today would see.`
      : checked
        ? `Sleeper lists no startup for ${selectedLeague.name} this season, so this is the board one held today would see.`
        : "Checking your drafts…"
    : stage === "done" ? `The startup is done: ${read.picksMade} picks.`
      : stage === "pre"
        ? `The startup hasn't started${draft.start_time ? `: set for ${dayFmt.format(Number(draft.start_time))}` : ""}.`
        : `${draft.status === "paused" ? "Paused at" : "On"} ${draftRow?.current ? `pick ${draftRow.current.slot}` : "the next pick"} · ${read.picksMade} of ${draftRow?.total ?? "?"} made.`;
  const standing = practice
    ? `${barReplay ? "Replay of the real startup" : "Practice draft"}: ${stage === "done" ? `done, ${clock?.made ?? read.picksMade} picks.` : standingReal.charAt(0).toLowerCase() + standingReal.slice(1)}`
    : standingReal;
  const mine = draft && stage === "live" && draftRow
    ? draftRow.group === "clock" ? "You're on the clock."
      : draftRow.mine.length && draftRow.myNextIn != null ? `Your next pick: ${draftRow.mine[0].slot}, in ${draftRow.myNextIn} pick${draftRow.myNextIn === 1 ? "" : "s"}.`
        : null
    : null;
  const onClock = draftRow?.group === "clock";
  const modelDate = sources?.modelRun?.taken_at ? new Date(sources.modelRun.taken_at).toLocaleDateString() : null;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-lg font-semibold text-ink">Startup Board</h2>
          {practice && <Chip tone="gold">Practice</Chip>}
          <span className="text-[13px] text-ink-2">{selectedLeague.name} · {season} class</span>
          {practice
            ? <Chip>{CLASS_LABEL[read.kind]}</Chip>
            : <Segmented label="What the startup takes" value={read.kind} onChange={setKind}
              options={STARTUP_CLASSES.map((c) => ({ id: c, label: CLASS_LABEL[c] }))} />}
          <span className="flex items-center gap-2 text-[13px] text-ink-2">
            Sleeper ADP
            <Segmented label="Sleeper ADP in the room's board" value={roomBoard} onChange={setRoomBoard}
              options={(["adp", "market"] as const).map((b) => ({ id: b, label: BOARD_LABEL[b] }))} />
          </span>
          {draft && !practice && (
            <a href={sleeperDraftUrl(draft.draft_id)} target="_blank" rel="noopener noreferrer" className="text-[13px] font-semibold text-ink-2 hover:text-white">
              Open in Sleeper ↗
            </a>
          )}
        </div>
        <p className="text-[13px] text-ink-2">
          Everything this startup can take, best first by the blend: half your model&apos;s dynasty value, half FantasyCalc&apos;s value as this
          league prices it.{" "}
          {kickers
            ? `It takes kickers that stand for the ${season} rookie draft's picks (${kindWhy(read, !!draft)}): each pick is worth your Pick Values at its place, and only the next one can be taken.`
            : `It takes the ${season} rookies (${kindWhy(read, !!draft)}): a rookie ranked on your board is worth your Pick Values at his place in this league's order.`}
        </p>
        <p className="text-[13px] text-ink-3">
          {roomBoard === "market"
            ? <>Sleeper&apos;s ADP is off: where the other teams take players is read from FantasyCalc&apos;s order alone, with tight ends earlier and
              receivers later as your past rooms took them. A room follows that less closely than a real ADP, so &quot;There at&quot; and the pick
              values are less sure of themselves.{adpSeason ? " Sleeper's list is usually of this year's drafts by now: it is the better board once it is." : ""}</>
            : <>Where the other teams take players is read from Sleeper&apos;s ADP mixed with FantasyCalc&apos;s order.{adpSeason ? "" : " Sleeper's list is last summer's or a few early drafts until about March: switch it off to read the room on FantasyCalc alone."}</>}
          {" "}Your blend doesn&apos;t change either way.
        </p>
        <p className={`text-[13px] ${onClock ? "font-semibold text-good" : "text-ink-3"}`}>
          {standing}{mine ? ` ${mine}` : ""}
          {draft && stage !== "done" && checkedAt
            ? <span className="font-normal text-ink-3"> Read {clockFmt.format(checkedAt)}; again {live.read ? `every ${Math.round(STARTUP_LIVE_POLL_MS / 1000)} seconds while this tab is open` : `every ${Math.round(MY_DRAFTS_POLL_MS / 60_000)} minutes`}, or Refresh.</span>
            : null}
          {live.error && <span className="font-normal text-gold"> The last read of the startup failed; it is tried again in {Math.round(STARTUP_LIVE_POLL_MS / 1000)} seconds.</span>}
        </p>
        {team && (
          <p className="text-[13px] text-ink-2">
            Your team: {team.lineup.starters.length - team.lineup.open} of {team.lineup.starters.length} starters filled
            {team.lineup.bench.length ? `, ${team.lineup.bench.length} on the bench` : ""}
            {kickers ? (team.rookiePicks.length ? ` · rookie picks ${team.rookiePicks.map((p) => p.slot).join(", ")}` : " · no rookie pick yet") : ""}.
          </p>
        )}
        {otherStartups.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
            <span>Your other startups:</span>
            {otherStartups.map((r) => (
              <button key={r.draftId} type="button" onClick={() => onSwitchLeague(r.leagueId)}
                className={`rounded-full border px-2.5 py-0.5 text-[12px] font-medium hover:text-white ${r.group === "clock" ? "border-good/40 text-good" : "border-line-strong text-ink-2"}`}>
                {r.leagueName}{r.group === "clock" ? " · on the clock" : ""}
              </button>
            ))}
            <button type="button" onClick={onOpenAllDrafts} className="font-semibold text-ink-2 hover:text-white">All My Drafts</button>
          </div>
        )}
      </div>

      {status !== "ready" || !pool || !board || !sources ? (
        <div role="status" aria-label="Building the board" className="h-64 animate-pulse rounded-[14px] bg-card" />
      ) : (
        <>
          {sources.modeled === 0 && (
            <div role="alert" className="rounded-[14px] border border-gold/50 px-4 py-3 text-[13px] text-gold">
              The model&apos;s next-season save couldn&apos;t be read, so right now this is FantasyCalc&apos;s order alone. Try again in a minute.
            </div>
          )}
          {pool.picksUnpriced && (
            <div role="alert" className="rounded-[14px] border border-gold/50 px-4 py-3 text-[13px] text-gold">
              The {season} rookie picks have no value yet (no Pick Values for the class and nothing from FantasyCalc), so every pick reads 0 and
              sits last. Set them on Trade → Pick Values.
            </div>
          )}

          {!practice && realStage !== "live" && (
            <PracticeOffer
              real={offerReal} teams={read.teams || teams} rounds={selectedLeague.roster_positions?.length || 25} kindLabel={CLASS_LABEL[read.kind]}
              why={offerWhy} onStart={beginPractice} roomBoard={roomBoard} replay={offerReplay} onReplay={beginReplay}
            />
          )}
          {practice && session && clock && (
            <PracticeBar
              clock={clock} teams={session.state.setup.teams} rounds={session.state.setup.rounds} reversalRound={session.state.setup.reversalRound}
              variance={session.state.setup.variance} picksMade={session.state.picks.length}
              myPicksMade={session.state.picks.filter((p) => p.by === "me").length} note={practiceNote}
              onVariance={practiceApi.setVariance} onRun={runPractice}
              onBack={(to) => { setPracticeNote(null); practiceApi.back(to); }}
              onRestart={(newRoom) => { setPracticeNote(null); setSaid(null); practiceApi.restart(newRoom); }}
              onEnd={() => { setPracticeNote(null); setSaid(null); setView(null); trial.clear(); practiceApi.end(); }}
              replay={barReplay}
            >
              {/* A replay holds every pick as the real draft did: moving one would set a team's real pick against another team. */}
              {moves && !barReplay && (
                <PracticeMovePick picks={moves.picks} teams={moves.teams} moved={moves.moved} teamName={teamName}
                  onMove={(pickNo, toRosterId) => practiceApi.movePicks([{ pickNo, toRosterId }])} />
              )}
            </PracticeBar>
          )}
          {practice && roomRun && <PracticeRoomRun picks={roomRun.picks} said={roomRun.said} />}
          {practice && session && (
            <PracticeTrial
              replay={!!session.state.setup.replay} kickers={kickers} run={trialRun} why={null} onStart={startTrial} onStop={trial.stop}
              replayDays={session.state.setup.replay?.finishedAt ? Math.max(0, Math.floor((session.state.setup.startedAt - session.state.setup.replay.finishedAt) / 86_400_000)) : null}
            />
          )}
          {!practice && session && realStage === "live" && (
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
              Your practice of this startup is set aside while the real one is under way.
              <Button size="sm" variant="ghost" onClick={() => { setSaid(null); practiceApi.end(); }}>End the practice</Button>
            </p>
          )}

          {stage !== "done" && (threeCards.length > 0) && (
            <section aria-label={advice ? "The three to take now" : "The best three left"}>
              <h3 className={`mb-2 text-[12px] font-semibold uppercase tracking-[.06em] ${onClock ? "text-good" : "text-ink-3"}`}>
                {onClock ? "Take one of these 3 now"
                  : advice ? `For your pick ${advice.ahead[0].slot}: the three to take if they are there`
                    : anyTaken ? "The best three left" : "The first three off this board"}
              </h3>
              <ol className="grid gap-3 sm:grid-cols-3">
                {threeCards.map((c) => (
                  <BestCard key={c.row.key} row={c.row} label={c.label} leftInTier={c.leftInTier} anyTaken={anyTaken} advice={advice} pick={c.pick} need={c.need} top={topPick}
                    openPlayer={openPlayer} onDraft={canDraft ? onDraft : null} />
                ))}
              </ol>
              {advice && <AdviceNotes advice={advice} rowOf={rowOf} openPlayer={openPlayer} onDraft={canDraft ? onDraft : null} />}
              <p className="mt-2 text-[12px] tabular-nums text-ink-3">
                {anyTaken ? "Left by tier" : "By tier"}:{" "}
                {board.tiers.filter((t) => t.left > 0).slice(0, TIERS_SHOWN).map((t) => `T${t.tier} ${t.left}`).join(" · ")}
              </p>
            </section>
          )}

          {stage !== "done" && forecast && <RoomForecast forecast={forecast} advice={advice} kickers={kickers} teamName={teamName} roomBoard={roomBoard} />}

          {(grid || team || pickModel || report) && (
            <Segmented label="View" value={view} onChange={setView}
              options={[
                ...(report && stage === "done" ? [{ id: "report" as const, label: "Report" }] : []),
                { id: "board" as const, label: anyTaken ? "Best available" : "The board" },
                ...(grid ? [{ id: "grid" as const, label: "Draft grid" }] : []),
                ...(team ? [{ id: "team" as const, label: "Your team" }] : []),
                ...(pickModel ? [{ id: "picks" as const, label: "Pick values" }] : []),
                ...(report && stage !== "done" ? [{ id: "report" as const, label: "Report so far" }] : []),
              ]} />
          )}

          {view === "grid" && grid && <StartupGrid rounds={grid} openPlayer={openPlayer} teamName={teamName} />}
          {view === "picks" && pickModel && (
            <PickValues model={pickModel} ordered={!!order} teams={read.teams || teams} teamName={teamName} under={stage === "live"} practice={practice} roomBoard={roomBoard} />
          )}
          {view === "team" && team && <YourTeam lineup={team.lineup} rookiePicks={team.rookiePicks} openPlayer={openPlayer} />}
          {view === "report" && report && (
            <section aria-label="Startup report" className="space-y-2">
              <StartupReport report={report} kickers={kickers} done={stage === "done"} openPlayer={openPlayer} tableId="live" />
              <p className="text-[12px] text-ink-3">
                {practice
                  ? "A practice, read on today's board: nothing of it is saved, and it never reaches Draft → History."
                  : <>Read on today&apos;s board. This startup is also saved on its own, with the board as it stood the first time the app saw it
                    under way: Draft → History → Saved startups, where the blend is graded against your model and FantasyCalc a season on.</>}
              </p>
            </section>
          )}

          {view === "board" && <DataTable
            id="startup-board"
            label="Startup board"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.key}
            sortedNote="Sorted by blend"
            pageSize={PAGE}
            emptyText={show === "left" && anyTaken ? "Nobody left matches." : "Nobody matches."}
            divider={(r, prev) => {
              if (r.tier == null || r.tier === prev?.tier) return null;
              const t = tierOfRow.get(r.tier);
              if (!t) return null;
              return `Tier ${t.tier} · ${fmt(t.from)} to ${fmt(t.to)}${anyTaken ? ` · ${t.left} of ${t.total} left` : ` · ${t.total}`}`;
            }}
            toolbar={(
              <>
                {anyTaken && (
                  <Segmented label="Show" value={show} onChange={(v) => setShowPick(v)}
                    options={[{ id: "left", label: `Left (${leftCount})` }, { id: "all", label: "Everyone" }]} />
                )}
                <Segmented label="Position" value={posShown} onChange={setPos}
                  options={([...(["ALL", "QB", "RB", "WR", "TE"] as const), ...(pool.kind === "kickers" ? (["PICK"] as const) : [])]).map((p) => ({ id: p, label: p === "ALL" ? "All" : p === "PICK" ? "Picks" : p }))} />
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search players" aria-label="Search players" className={SEARCH_CLASS} />
              </>
            )}
          />}

          <details className="text-[12px] text-ink-3">
            <summary className="cursor-pointer text-[13px] text-ink-2">What this board is built on</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>
                {pool.counts.both} players have both numbers: the blend is half the model&apos;s dynasty value{modelDate ? ` (save of ${modelDate})` : ""} and half
                FantasyCalc&apos;s value as this league prices it. Both are on FantasyCalc&apos;s scale, so the blend moves value between players and adds none.
              </li>
              <li>
                {pool.counts.peers} have no model line (a lost season the model can&apos;t read, a rookie who hasn&apos;t played): each is moved as the {PEER_NEIGHBORS} players
                at his position priced nearest him are, so he keeps the place the market gives him among them.
              </li>
              <li>{pool.counts.model} aren&apos;t listed by FantasyCalc: half the model&apos;s value.</li>
              {kickers ? (
                <li>
                  {pool.counts.picks} rookie picks ({read.teams || teams} teams × {read.rookieRounds} rounds), each at your Pick Values for {season} at its exact place, not averaged
                  with FantasyCalc&apos;s price. {read.kickers.length > 0 ? `${Math.min(read.kickers.length, pool.counts.picks)} are gone. ` : ""}
                  {pool.counts.heldOut > 0 ? `${pool.counts.heldOut} of the class's prospects Sleeper already lists are left out: the kickers stand for them.` : ""}
                </li>
              ) : null}
              {kickers ? (
                <li>
                  Where rooms take each kicker (the ADP column of a pick, ~):{" "}
                  {history.status === "ready" && history.startups.length > 0
                    ? `the middle of your ${kickerRoomOn.used} past kicker startups, kicker N matched to the same share of a round in each.${kickerRoomOn.leftOut > 0 ? ` The ${KICKER_ROOM_WEAK_CLASSES.join(" and ")} class's ${kickerRoomOn.leftOut} ${kickerRoomOn.leftOut === 1 ? "is" : "are"} left out: a weak class, its picks went a round or more later than usual.` : ""}`
                    : history.status === "loading" ? "reading your past startups…"
                      : history.status === "failed" ? "your past startups couldn't be read; it is tried again the next time the page loads."
                        : "no past kicker startup of yours was found."}
                </li>
              ) : (
                <li>
                  {pool.counts.rookies > 0
                    ? `${pool.counts.rookies} rookies ranked on your board, ${sources.boardOrder === "league" ? "in this league's order" : "in the board's own order (the league's order is still loading or can't be read)"}, each at your Pick Values for the pick of his place.`
                    : `No rookie is read off your board (it isn't on the ${season} class, has nobody ranked, or the class has no pick values): rookies read as any other player.`}
                </li>
              )}
              <li>
                Sleeper&apos;s ADP: {sources.adpCount > 0 ? `its ${ADP_LABEL[sources.adpKey]} list for ${season}, ${sources.adpCount.toLocaleString()} players` : "the list didn't load"}. It
                sits beside the blend and is never part of it.{roomBoard === "market" ? " It is switched off: nothing on this screen reads it." : ""}
              </li>
              {roomBoard === "market" && (
                <li>
                  The room&apos;s board with the ADP off: FantasyCalc&apos;s order as this league prices it, moved by position. Learned on {MARKET_BOARD.fitted.drafts} of
                  your past Superflex startups, each read on the value site of its day: against a value site&apos;s order your rooms took tight ends earlier
                  and receivers later (the first receivers most), and that held from one season to the next. Quarterbacks and backs stay where
                  FantasyCalc has them: their correction changed sign between seasons.
                </li>
              )}
              {forecast && (
                <li>
                  Who goes before your next pick: how a room picks is fitted on {roomModelFor(roomBoard).fitted.drafts} of your past Superflex startups
                  ({roomModelFor(roomBoard).fitted.picks.toLocaleString()} picks by the other teams; your own picks aren&apos;t in it){roomBoard === "market" ? ", played back on the board with the ADP off" : ""}. A team short at a
                  position takes it more often, a team drafting old keeps taking older players{kickers ? ", and a team with more kickers than the room takes the next one more often" : ""}.
                </li>
              )}
              <li>
                Tiers count down from the best value on the board ({fmt(board.top)}): each tier&apos;s floor is {Math.round(TIER_STEP * 100)}% of its ceiling. They
                are of the whole pool, so a tier doesn&apos;t move as players are taken.
              </li>
            </ul>
          </details>
          <PositionSlots kind={pool.kind} kickerPicks={kickerUsual} />
        </>
      )}
    </div>
  );
}
