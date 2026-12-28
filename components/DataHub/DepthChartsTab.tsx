"use client";
// Players → Depth Charts (stage D2 of the 2026-12-13 offseason depth chart
// plan): the user's projected depth chart for next season, every NFL team's
// QB / RB / WR / TE ladder. The user, 12/13: "when the season ends I can put
// together the projected 2027 depth chart with projections on if they will
// draft a WR to fill a hole ... a good way for me to mark when a player is
// leaving to go somewhere else", and "set up a potential future depth chart
// even during the season". Open all year: during the season it is next
// season's chart.
//
// A ladder starts as Sleeper's order (then last season's snap share, then
// value). The user can reorder it, mark a player leaving (to a team, or team
// unknown: the same Goes call as the Contracts tab), add an arrival from any
// team or free agency, and add draft slots (Round 1 / 2 / 3 / Day 3).
// lib/depthChartBuilder.ts holds the rules; hooks/useDepthChart.ts the saves.
// The model reads it (D3, lib/projections/depthChartRead.ts). After the NFL
// draft (D4) the panel above the teams (DepthChartReview.tsx) offers each
// drafted rookie into his team's draft add, and each room he ordered says
// where Sleeper starts someone his order doesn't. "Your record" (D6,
// DepthChartRecord.tsx) grades his past charts and shows the weight that
// record earns his chart in the model. + Arrival (D8a of the 12/13 picks plan)
// opens on his free agents at that position (every player he has leaving,
// team unknown) and, from the day after the Super Bowl, Sleeper's real free
// agents; the search below finds anyone else. Above the rooms (D8b,
// DepthChartTeamHead.tsx): the team's record, cap space, its picks in the
// coming draft in order, and each room's needs. D8c: each pick there takes
// his call on who they take (a position puts a draft add tied to that pick in
// the room; the model reads it at the pick's number), a round add in a room can
// be tied to one of the team's picks, and "+ Draft add" offers the picks too.
// 2026-12-28: "Mock draft" (DepthChartMock.tsx) lists the whole draft, rounds
// 1–7, with his call at every pick and how many of each position he has going
// per round; and a tight end draft add can say which kind it is (receiving /
// blocking: on the pick's select, or on the add's row in the TE room).
// Also 12/28: on a wide room card each player's line carries his contract in
// three numbers (ContractCells): the season his deal runs through, its size,
// and the dead money a release before the season leaves.

import React, { useCallback, useMemo, useState } from "react";
import { useContractSituation } from "../../hooks/useContractSituation";
import { useDepthChart, type SaveStatus } from "../../hooks/useDepthChart";
import { useClassDraft } from "../../hooks/useClassDraft";
import { useChartLanding, type ChartLandingState } from "../../hooks/useChartLanding";
import { sleeperDiff } from "../../lib/depthChartDraft";
import DepthChartReview from "./DepthChartReview";
import DepthChartRecord from "./DepthChartRecord";
import DepthChartTeamHead from "./DepthChartTeamHead";
import DepthChartMock from "./DepthChartMock";
import RolePositionChip from "./RolePositionChip";
import { useRoleReads } from "../../hooks/useRoleReads";
import type { ProspectRoles } from "../../lib/outOfPosition";
import { ageOnSept1, type NeedFacts } from "../../lib/depthChartNeeds";
import { useChartRecord } from "../../hooks/useChartRecord";
import { useValues } from "../../lib/ValuesContext";
import { type OverrideCall, type PlayerSituation } from "../../lib/contractSituation";
import { chartPlayersFrom } from "../../lib/depthChartPlaces";
import {
  buildLadders, draftEntry, DRAFT_ROUND_LABEL, DRAFT_ROUNDS, editedTeams, entryIds, markedFreeAgents, moveState, pickChoice, pickKey,
  pickRefOf, placeLabel, placeSection, placeStarts, removeDraftAdd, resetRoom, roundBucket, setMove, setPickChoice, setRoom, setTeKind, shift, SLEEPER_FREE_AGENTS_SHOWN, sleeperFreeAgents, teamAbbr, teKindOf, TE_KIND_LABEL, TE_KINDS, tieAdd,
  type ChartFreeAgent, type ChartPlayer, type DepthChartDoc, type DraftRound, type LadderEntry, type PickRef, type RoomLadder, type TeKind,
} from "../../lib/depthChartBuilder";
import { pickIndex, pickRefLabel, type PickPlace } from "../../lib/depthChartPicks";
import { freeAgentsAssumedGone } from "../../lib/projections/offseason";
import { NFL_TEAMS } from "../../lib/nflDraft";
import { ROOM_POSITIONS, type RoomPos } from "../../lib/nflRooms";
import { STATUS_CLASSES } from "../../lib/uiTheme";
import type { SleeperPlayer } from "../../lib/types";
import type { ShareEntry } from "./dataHubTypes";
import EmptyState from "../ui/EmptyState";
import Segmented, { SEARCH_CLASS } from "../ui/Segmented";

/** How many places each room shows before "Show the whole room". */
const SHOWN: Record<RoomPos, number> = { QB: 3, RB: 4, WR: 6, TE: 3 }; // WR: the three roles and their backups
const TEAM_IDS = Object.keys(NFL_TEAMS).map(Number).sort((a, b) => teamAbbr(a).localeCompare(teamAbbr(b)));
const CHIP = "text-[11px] font-semibold px-1.5 rounded border whitespace-nowrap";
const NEUTRAL = "border-line-strong text-ink-3";
const SELECT = "h-8 max-w-[9.5rem] rounded-[9px] border border-line-strong bg-ground px-1 text-[12px] text-ink focus:border-ink-3 focus:outline-none";
const ICON_BTN = "size-8 sm:size-7 rounded-[8px] border border-line-strong text-[12px] text-ink-2 hover:text-ink disabled:opacity-30";
const newKey = () => Math.random().toString(36).slice(2, 8);
type ChartView = "teams" | "mock";
const VIEWS: readonly { id: ChartView; label: string }[] = [{ id: "teams", label: "Teams" }, { id: "mock", label: "Mock draft" }];

interface Props {
  players: Record<string, SleeperPlayer>;
  shares: Record<string, ShareEntry>;
  openPlayer: (id: string) => void;
}

function DepthChartsTab({ players, shares, openPlayer }: Props) {
  const { situation, overrides, setOverride, error: situationError } = useContractSituation();
  const { doc, update, status, days, season, loaded } = useDepthChart();
  const { rawFcValues, leagueAdjustedFcValues } = useValues();
  const values = Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues;
  const [teamId, setTeamId] = useState<number>(TEAM_IDS[0]);
  const [showAll, setShowAll] = useState(false);
  const [view, setView] = useState<ChartView>("teams");
  const draft = useClassDraft(season);
  const record = useChartRecord(season, players);
  // D7c: a receiver's college role fits against his place (X / Z / Slot): "Out of position at X", "Thin at X".
  const roleReads = useRoleReads(season);

  // The calls are for the next draft's season; from May to August that is the season after the chart's, and
  // then the chart's moves alone say who leaves (lib/depthChartBuilder.ts header).
  const callsApply = situation != null && situation.season === season;

  const chartPlayers = useMemo<ChartPlayer[]>(
    () => chartPlayersFrom(players, situation, overrides, values, season),
    [players, situation, overrides, values, season],
  );

  const ladders = useMemo(() => buildLadders(doc, chartPlayers), [doc, chartPlayers]);
  // D7a: his chart drives Dynasty+ for the class drafted for this season (vets ahead; a receiver's Will Play (Post)).
  const landing = useChartLanding({ season, ladders, chartPlayers, draft, ready: loaded && (situation != null || situationError != null) });
  // The coming draft's picks by identity: who holds each and its number today (D8c).
  const picks = useMemo(() => pickIndex(situation, season), [situation, season]);
  const edited = useMemo(() => editedTeams(doc, ladders), [doc, ladders]);
  // His free agents all year; Sleeper's real ones from the day after the Super Bowl that ends the season before the chart's.
  const [now] = useState(() => Date.now());
  const realFreeAgency = freeAgentsAssumedGone(now, season - 1);
  const marked = useMemo(() => markedFreeAgents(doc, chartPlayers), [doc, chartPlayers]);
  const sleeperFas = useMemo(
    () => (realFreeAgency ? sleeperFreeAgents(doc, chartPlayers, marked) : []),
    [realFreeAgency, doc, chartPlayers, marked],
  );

  // What the needs line reads beyond the chart: age on Sept 1 of the chart's season (Sleeper's birth date, else the
  // contract read's age moved to this season) and the last season of his deal.
  const needFacts = useCallback((id: string): NeedFacts => {
    const otcId = situation?.bySleeper[id];
    const sit = otcId != null ? situation?.players[otcId] : undefined;
    const fromSit = sit?.age != null && situation ? Math.floor(sit.age + season - situation.season) : null;
    return { age: ageOnSept1(players[id]?.birth_date, season) ?? fromSit, endYear: sit?.endYear ?? null };
  }, [situation, players, season]);

  /** His deal as the contract read has it (undefined = no contract row: a free agent, or not matched). */
  const contractOf = useCallback((id: string): PlayerSituation | undefined => {
    const otcId = situation?.bySleeper[id];
    return otcId != null ? situation?.players[otcId] : undefined;
  }, [situation]);

  if (!Object.keys(players).length) return <EmptyState>Loading NFL players…</EmptyState>;

  const otcOf = (id: string) => (callsApply ? situation?.bySleeper[id] : undefined);
  /** Leaves his team for `to` (null = unknown); null `to` with `stay` = back on his team. */
  const setLeaving = (p: ChartPlayer, to: number | null) => {
    update((d) => setMove(d, p.id, { from: p.teamId, to }));
    const otc = otcOf(p.id);
    if (otc != null) setOverride(otc, "goes");
  };
  const setCall = (p: ChartPlayer, call: OverrideCall | null) => {
    update((d) => setMove(d, p.id, null));
    const otc = otcOf(p.id);
    if (otc != null) setOverride(otc, call);
  };
  const editRoom = (room: RoomLadder, fn: (ids: string[]) => string[], extra?: (d: DepthChartDoc) => DepthChartDoc) =>
    update((d) => { const next = setRoom(d, room.teamId, room.pos, fn(entryIds(room.entries))); return extra ? extra(next) : next; });
  const addArrival = (room: RoomLadder, p: ChartPlayer) => {
    editRoom(room, (ids) => [...ids, p.id], (d) => setMove(d, p.id, { from: p.teamId, to: room.teamId }));
    const otc = p.teamId != null ? otcOf(p.id) : undefined;
    if (otc != null) setOverride(otc, "goes");
  };

  /** His call on a pick (the strip, the mock draft, or "+ Draft add"): the tied add goes in the holder's room at that
   *  position. `teKind`: a TE call's kind (undefined = as it was). */
  const choosePick = (p: PickRef, choice: RoomPos | "none" | null, teKind?: TeKind | null) => {
    const holder = picks.get(pickKey(p))?.holder ?? teamId;
    const room = choice && choice !== "none" ? ladders.get(holder)?.[choice] : undefined;
    update((d) => setPickChoice(d, p, choice, room ? { teamId: holder, entries: entryIds(room.entries) } : undefined, teKind));
  };
  const goToTeam = (id: number) => { setTeamId(id); setView("teams"); };
  const held = (id: number): PickPlace[] =>
    [...picks.values()].filter((x) => x.holder === id).sort((a, b) => a.slot.round - b.slot.round || (a.slot.overall ?? 999) - (b.slot.overall ?? 999));

  const rooms = ladders.get(teamId);
  const doneCount = edited.size;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-[16px] font-semibold text-ink">Your {season} depth charts</h2>
          <SaveNote status={status} days={days} />
        </div>
        <p className="text-[12px] text-ink-3">
          Each ladder starts as Sleeper&apos;s order (then last season&apos;s snap share); receivers run X, Z, Slot, then a backup
          for each role (Sleeper&apos;s slot receiver goes in Slot or Backup Slot; X and Z are a first guess for you to set). Reorder it, mark a player leaving
          (to a team or unknown), add an arrival or a draft add. A room you never touch keeps following Sleeper.
          {" "}On a wide screen each player&apos;s line shows his contract: the season it runs through, its size, and the dead money a release before the season leaves.
          {callsApply ? " Leaving is your Goes call on the Contracts tab: one call, both places." : ` Your Contracts calls are for ${situation?.season ?? "another season"} now, so leaving here is kept on the chart only.`}
          {" "}Saved once a day as a dated history. The next-season model reads where players go, your draft adds (as
          rookies arriving) and your QB order.
        </p>
      </div>

      <ChartLandingNote season={season} state={landing} />

      <DepthChartRecord season={season} record={record} players={players} onOpen={openPlayer} />

      <DepthChartReview season={season} doc={doc} update={update} ladders={ladders} chartPlayers={chartPlayers}
        draft={draft} onGoTo={goToTeam} onOpen={openPlayer} roleReads={roleReads} />

      <Segmented label="Depth charts by team, or the whole mock draft" options={VIEWS} value={view} onChange={setView} />

      {view === "mock" && <DepthChartMock season={season} situation={situation} doc={doc} onChoose={choosePick} onGoTo={goToTeam} />}

      {view === "teams" && <>
      <nav aria-label="NFL teams" className="flex flex-wrap gap-1">
        {TEAM_IDS.map((id) => (
          <button key={id} onClick={() => setTeamId(id)} aria-pressed={id === teamId}
            className={`h-9 min-w-[3.25rem] rounded-[9px] border px-2 text-[13px] font-semibold sm:h-8 ${id === teamId ? "border-gold bg-gold/[.12] text-gold" : "border-line-strong text-ink-2 hover:text-ink"}`}>
            {teamAbbr(id)}{edited.has(id) && <span className="ml-1 text-gold" aria-label="you've set this team">•</span>}
          </button>
        ))}
      </nav>
      <p className="text-[12px] text-ink-3">{doneCount ? `You've set ${doneCount} of 32 teams (•).` : "No team set yet."}</p>
      <FreeAgentCount marked={marked} realFreeAgency={realFreeAgency} onOpen={openPlayer} />

      {rooms && (
        <section aria-label={`${NFL_TEAMS[teamId].nickname} depth chart`} className="space-y-2">
          <div className="flex items-start justify-between gap-3">
            <DepthChartTeamHead teamId={teamId} season={season} situation={situation} rooms={rooms} facts={needFacts}
              doc={doc} onChoose={choosePick} />
            <label className="flex shrink-0 items-center gap-1.5 text-[13px] text-ink-2">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="size-4 accent-[#f4c44e]" /> Whole rooms
            </label>
          </div>
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
            {ROOM_POSITIONS.map((pos) => (
              <RoomCard key={pos} room={rooms[pos]} showAll={showAll} shares={shares} chartPlayers={chartPlayers}
                doc={doc} callsApply={callsApply} contractOf={contractOf} moneySeason={situation?.season ?? season}
                onOpen={openPlayer}
                onShift={(i, delta) => editRoom(rooms[pos], (ids) => shift(ids, i, delta))}
                onRemoveDraft={(entry) => update((d) => removeDraftAdd(d, teamId, pos, entryIds(rooms[pos].entries), entry))}
                onTeKind={(entry, kind) => update((d) => setTeKind(d, entry, kind))}
                onAddDraft={(round) => editRoom(rooms[pos], (ids) => [...ids, draftEntry(round, newKey())])}
                held={held(teamId)} pickAt={(p) => picks.get(pickKey(p))}
                onAddPick={(p) => choosePick(p, pos)}
                onTie={(entry, p) => update((d) => tieAdd(d, teamId, pos, entryIds(rooms[pos].entries), entry, p))}
                onReset={() => update((d) => resetRoom(d, teamId, pos))}
                onLeave={setLeaving} onCall={setCall} onAddArrival={(p) => addArrival(rooms[pos], p)}
                marked={marked} sleeperFas={sleeperFas} realFreeAgency={realFreeAgency} roleReads={roleReads} />
            ))}
          </div>
        </section>
      )}
      </>}
    </div>
  );
}

function SaveNote({ status, days }: { status: SaveStatus; days: number | null }) {
  const text = status === "saving" ? "Saving…"
    : status === "saved" ? `Saved${days ? ` · ${days} day${days === 1 ? "" : "s"} in the history` : ""}`
    : status === "local" ? "Kept in this browser (the server save didn't go through)"
    : status === "error" ? "Couldn't save" : "";
  if (!text) return null;
  return <span className={`text-[12px] ${status === "local" || status === "error" ? "text-gold" : "text-ink-3"}`}>{text}</span>;
}

/** D7a: how many of the class's drafted prospects his chart sets Dynasty+ for. Shown once the draft has started. */
function ChartLandingNote({ season, state }: { season: number; state: ChartLandingState }) {
  if (!state.active || state.linked == null) return null;
  return (
    <p className="text-[12px] text-ink-3">
      {state.linked
        ? `Dynasty+ reads your chart for ${state.placed} of the ${state.linked} drafted ${season} prospects on your board linked to Sleeper: `
          + "the players you put ahead of him (not his own class's rookies) are his Vets ahead, and a receiver you put at X, Z or Slot gets that Will Play (Post). "
          + "Only rooms you ordered, on the team that drafted him."
        : `No drafted ${season} prospect on your board is linked to Sleeper yet, so your chart doesn't reach Dynasty+.`}
      {state.error && <span className="ml-1 text-gold">{state.error}</span>}
    </p>
  );
}

interface RoomProps {
  room: RoomLadder;
  showAll: boolean;
  shares: Record<string, ShareEntry>;
  chartPlayers: readonly ChartPlayer[];
  doc: DepthChartDoc;
  callsApply: boolean;
  /** A player's deal (ContractCells), and the season its cap numbers are for. */
  contractOf: (id: string) => PlayerSituation | undefined;
  moneySeason: number;
  onOpen: (id: string) => void;
  onShift: (index: number, delta: -1 | 1) => void;
  onRemoveDraft: (entry: string) => void;
  /** The kind of tight end a TE draft add stands for (null = not set). */
  onTeKind: (entry: string, kind: TeKind | null) => void;
  onAddDraft: (round: DraftRound) => void;
  /** The picks the room's team holds, in order (D8c). */
  held: readonly PickPlace[];
  pickAt: (p: PickRef) => PickPlace | undefined;
  /** A draft add tied to this pick, here. */
  onAddPick: (p: PickRef) => void;
  /** Ties the round add `entry` to a pick, in its place. */
  onTie: (entry: string, p: PickRef) => void;
  onReset: () => void;
  onLeave: (p: ChartPlayer, to: number | null) => void;
  onCall: (p: ChartPlayer, call: OverrideCall | null) => void;
  onAddArrival: (p: ChartPlayer) => void;
  /** His free agents, every position (markedFreeAgents). */
  marked: readonly ChartFreeAgent[];
  /** Sleeper's free agents, every position ([] before the day after the Super Bowl). */
  sleeperFas: readonly ChartFreeAgent[];
  realFreeAgency: boolean;
  /** D7c: receivers' saved college role fits, by Sleeper id. */
  roleReads: ReadonlyMap<string, ProspectRoles>;
}

function RoomCard({ room, showAll, shares, chartPlayers, doc, callsApply, contractOf, moneySeason, onOpen, onShift, onRemoveDraft, onTeKind, onAddDraft, held, pickAt, onAddPick, onTie, onReset, onLeave, onCall, onAddArrival, marked, sleeperFas, realFreeAgency, roleReads }: RoomProps) {
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const n = room.entries.length;
  // A draft add, an arrival or a player new to his order is never hidden behind "Whole rooms".
  const lastFlagged = room.entries.reduce((m, e, i) => (e.kind === "draft" || (e.kind === "player" && (e.arrivingFrom !== undefined || e.isNew)) ? i : m), -1);
  const shown = showAll ? n : Math.max(SHOWN[room.pos], lastFlagged + 1);
  const diff = useMemo(() => sleeperDiff(room), [room]);
  // Never a player leaving this very team (that's Undo) or already in the room.
  const { pos: roomPos, teamId: roomTeam } = room;
  const mine = useMemo(() => marked.filter((f) => fitsRoom(f, roomPos, roomTeam)), [marked, roomPos, roomTeam]);
  const real = useMemo(
    () => sleeperFas.filter((f) => fitsRoom(f, roomPos, roomTeam)).slice(0, SLEEPER_FREE_AGENTS_SHOWN),
    [sleeperFas, roomPos, roomTeam],
  );
  const pick = (p: ChartPlayer) => { onAddArrival(p); setQ(""); setAdding(false); };
  // The team's picks he hasn't made a call on (a pick is one call: QB, RB, WR, TE or not a skill player).
  const openPicks = held.filter((x) => pickChoice(doc, x.slot) == null);

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const here = new Set(room.entries.flatMap((e) => (e.kind === "player" ? [e.player.id] : [])));
    return chartPlayers
      .filter((p) => p.pos === room.pos && !here.has(p.id) && p.teamId !== room.teamId && p.name.toLowerCase().includes(s))
      .sort((a, b) => b.value - a.value).slice(0, 8);
  }, [q, chartPlayers, room]);

  return (
    <div className="@container overflow-hidden rounded-[14px] border border-line bg-card">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <h4 className="text-[14px] font-semibold text-ink">{room.pos} <span className="text-[12px] font-normal text-ink-3">{room.edited ? "your order" : "Sleeper's order"}</span></h4>
        {room.edited && <button onClick={onReset} className="text-[12px] text-ink-3 hover:text-ink" title="Back to Sleeper's order, without your draft adds">Reset</button>}
      </div>
      {diff.length > 0 && (
        <p className="border-b border-line px-3 py-1 text-[12px] text-ink-3">
          Sleeper starts {diff.map((d, i) => (
            <React.Fragment key={d.player.id}>{i ? ", " : ""}<span className="text-ink-2">{d.player.name}</span> (yours: {d.yours})</React.Fragment>
          ))}
        </p>
      )}
      <ol className="divide-y divide-line">
        {room.entries.slice(0, shown).map((e, i) => (
          <React.Fragment key={e.kind === "draft" ? e.entry : e.player.id}>
          {placeSection(room.pos, i) && (
            <li aria-hidden className="bg-ground px-3 py-0.5 text-[11px] font-semibold uppercase tracking-[.06em] text-ink-3">{placeSection(room.pos, i)}</li>
          )}
          <li className={`flex items-center gap-1.5 px-2 py-1 ${e.kind === "player" && shares[e.player.id]?.count ? "bg-[#2c2a24]" : ""}`}>
            <span className={`${room.pos === "WR" ? "w-[5.5rem]" : "w-10"} shrink-0 text-[12px] tabular-nums ${placeStarts(room.pos, i) ? "font-semibold text-ink" : "text-ink-3"}`}>{placeLabel(room.pos, i)}</span>
            <div className="min-w-0 flex-1">
              <Entry e={e} onOpen={onOpen} teamId={room.teamId} pickAt={pickAt}
                roleChip={room.pos === "WR" && e.kind === "player" ? <RolePositionChip place={placeLabel(room.pos, i)} reads={roleReads.get(e.player.id)} /> : null}
                teKind={room.pos === "TE" && e.kind === "draft" ? { value: teKindOf(doc, e.entry), set: (k) => onTeKind(e.entry, k) } : undefined}
                tieTo={e.kind === "draft" && !e.pick ? openPicks.filter((x) => roundBucket(x.slot.round) === e.round) : []}
                onTie={(p) => e.kind === "draft" && onTie(e.entry, p)} />
              {e.kind === "player" && <ContractLine c={contractOf(e.player.id)} season={moneySeason} />}
            </div>
            {e.kind === "player" && <ContractCells c={contractOf(e.player.id)} season={moneySeason} />}
            <button className={ICON_BTN} onClick={() => onShift(i, -1)} disabled={i === 0} aria-label={`Move ${entryName(e)} up`}>↑</button>
            <button className={ICON_BTN} onClick={() => onShift(i, 1)} disabled={i === n - 1} aria-label={`Move ${entryName(e)} down`}>↓</button>
            {e.kind === "draft"
              ? <button className={`${ICON_BTN} w-auto px-2`} onClick={() => onRemoveDraft(e.entry)} aria-label={`Remove the ${DRAFT_ROUND_LABEL[e.round]} ${room.pos} draft add`}>✕</button>
              : <PlayerAction p={e.player} arriving={e.arrivingFrom !== undefined} callsApply={callsApply} teamId={room.teamId}
                  onLeave={onLeave} onCall={onCall} />}
          </li>
          </React.Fragment>
        ))}
        {n === 0 && <li className="px-3 py-2 text-[13px] text-ink-3">Nobody listed.</li>}
      </ol>
      {n > shown && <p className="px-3 py-1 text-[12px] text-ink-3">+{n - shown} more (Whole rooms)</p>}

      {room.leaving.length > 0 && (
        <div className="border-t border-line px-3 py-1.5">
          <p className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Leaving</p>
          <ul className="space-y-1">
            {room.leaving.map(({ player: p, to }) => (
              <li key={p.id} className="flex items-center gap-1.5 text-[13px]">
                <div className="min-w-0 flex-1">
                  <button onClick={() => onOpen(p.id)} className="block max-w-full truncate text-left text-ink-2 hover:underline">{p.name}</button>
                  <ContractLine c={contractOf(p.id)} season={moneySeason} />
                </div>
                <ContractCells c={contractOf(p.id)} season={moneySeason} />
                <select value={to ?? ""} onChange={(ev) => onLeave(p, ev.target.value ? Number(ev.target.value) : null)}
                  aria-label={`Where ${p.name} goes`} className={SELECT}>
                  <option value="">Team unknown</option>
                  {TEAM_IDS.filter((t) => t !== room.teamId).map((t) => <option key={t} value={t}>→ {teamAbbr(t)}</option>)}
                </select>
                <button onClick={() => onCall(p, null)} className="text-[12px] text-ink-3 hover:text-ink" aria-label={`${p.name} stays`}>Undo</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-3 py-2">
        <select value="" onChange={(ev) => {
          const v = ev.target.value;
          const at = v.startsWith("p") ? openPicks.find((x) => pickKey(x.slot) === v) : undefined;
          if (at) onAddPick(pickRefOf(at.slot));
          else if (v) onAddDraft(Number(v) as DraftRound);
        }}
          aria-label={`Add a ${room.pos} draft add`} className={SELECT}>
          <option value="">+ Draft add</option>
          {openPicks.length > 0 && (
            <optgroup label={`On a ${teamAbbr(room.teamId)} pick`}>
              {openPicks.map((x) => <option key={pickKey(x.slot)} value={pickKey(x.slot)}>{pickRefLabel(x.slot, x)}{x.slot.comp ? " comp" : ""} {room.pos}</option>)}
            </optgroup>
          )}
          <optgroup label="By round">
            {DRAFT_ROUNDS.map((r) => <option key={r} value={r}>{DRAFT_ROUND_LABEL[r]} {room.pos}</option>)}
          </optgroup>
        </select>
        <button onClick={() => setAdding((a) => !a)} className="h-8 rounded-[9px] border border-line-strong px-2 text-[12px] text-ink-2 hover:text-ink" aria-expanded={adding}>
          + Arrival
        </button>
      </div>
      {adding && (
        <div className="border-t border-line px-3 py-2">
          <FreeAgentList title="Your free agents" hint="Leaving with the team unknown, as you marked them" list={mine} onPick={pick}
            empty={`No ${room.pos} marked leaving with the team unknown.`} />
          {realFreeAgency && <FreeAgentList title="Sleeper's free agents" hint="On no NFL team now" list={real} onPick={pick} />}
          <input type="text" value={q} onChange={(ev) => setQ(ev.target.value)} placeholder={`Anyone else: a ${room.pos} from another team or free agency…`}
            aria-label={`Find a ${room.pos} arriving at ${teamAbbr(room.teamId)}`} className={`${SEARCH_CLASS} w-full`} autoFocus />
          <ul className="mt-1">
            {matches.map((p) => {
              const st = moveState(doc, p);
              return (
                <li key={p.id}>
                  <button onClick={() => pick(p)}
                    className="flex w-full items-center justify-between gap-2 rounded px-1 py-1 text-left text-[13px] text-ink-2 hover:bg-selected hover:text-ink">
                    <span className="truncate">{p.name} <span className="text-ink-3">{teamAbbr(p.teamId)}{st.leaving ? ` → ${st.to != null ? teamAbbr(st.to) : "?"}` : ""}</span></span>
                    <span className="text-[12px] tabular-nums text-ink-3">{p.value ? p.value.toLocaleString() : ""}</span>
                  </button>
                </li>
              );
            })}
            {q.trim().length >= 2 && matches.length === 0 && <li className="px-1 py-1 text-[12px] text-ink-3">No {room.pos} by that name on another team or in free agency.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

const cellMoney = (v: number) => (Math.abs(v) < 0.05 ? "$0" : `$${v >= 100 ? v.toFixed(0) : v.toFixed(1)}M`);

/** A player's contract in three numbers, on a room card wide enough for them (the user, 2026-12-28: "really simple
 *  contract info on each line for desktop app use? Like Year Expires. Contract Size and Dead Money"): the season
 *  his deal runs through, its total value and length (his APY where the total isn't read), and the dead money a
 *  release before `season` leaves (none when he isn't signed for it). Nothing for a player with no contract row. */
function ContractCells({ c, season }: { c: PlayerSituation | undefined; season: number }) {
  if (!c) return null;
  const unsigned = c.endYear != null && c.endYear < season;
  const size = c.value != null ? `${cellMoney(c.value)}${c.years ? ` · ${c.years}y` : ""}` : c.apy != null ? `${cellMoney(c.apy)}/yr` : "—";
  const dead = c.cut?.deadMoney;
  return (
    <span className="hidden shrink-0 items-center gap-3 text-[12px] tabular-nums text-ink-2 @[46rem]:flex">
      <span className={`w-[4.25rem] ${unsigned ? "text-gold" : ""}`}
        title={c.endYear == null ? "The deal's last season isn't read" : unsigned ? `His deal ends after ${c.endYear}: unsigned for ${season}` : `Signed through the ${c.endYear} season`}>
        {c.endYear != null ? `thru ${c.endYear}` : "—"}
      </span>
      <span className="w-[5.75rem] text-right"
        title={c.value != null ? `The whole deal: ${cellMoney(c.value)}${c.years ? ` over ${c.years} year${c.years === 1 ? "" : "s"}` : ""}${c.apy != null ? ` (${cellMoney(c.apy)} a year)` : ""}` : "His average a year (the deal's total isn't read)"}>
        {size}
      </span>
      <span className="w-[5.5rem] text-right"
        title={dead != null ? `Dead money left by a release before the ${season} season${c.cut?.savings != null ? ` (it saves ${cellMoney(c.cut.savings)})` : ""}` : unsigned ? `Not signed for ${season}: no dead money` : "No release math read for him"}>
        {dead != null ? <>{cellMoney(dead)} <span className="text-ink-3">dead</span></> : <span className="text-ink-3">—</span>}
      </span>
    </span>
  );
}

/** The same three numbers as one small line under his name, on a card too narrow for ContractCells beside it but
 *  wide enough to read (30–46rem: a 2560-wide screen's four rooms). Below that, nothing: the name barely fits. */
function ContractLine({ c, season }: { c: PlayerSituation | undefined; season: number }) {
  if (!c) return null;
  const unsigned = c.endYear != null && c.endYear < season;
  const size = c.value != null ? `${cellMoney(c.value)}${c.years ? `/${c.years}y` : ""}` : c.apy != null ? `${cellMoney(c.apy)}/yr` : null;
  const dead = c.cut?.deadMoney;
  const full = [
    c.endYear != null ? (unsigned ? `Deal ends after ${c.endYear}: unsigned for ${season}` : `Signed through ${c.endYear}`) : null,
    c.value != null ? `${cellMoney(c.value)}${c.years ? ` over ${c.years} year${c.years === 1 ? "" : "s"}` : ""}` : c.apy != null ? `${cellMoney(c.apy)} a year` : null,
    dead != null ? `${cellMoney(dead)} dead money if released before ${season}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <span className="hidden truncate text-[11px] tabular-nums text-ink-3 @[30rem]:block @[46rem]:hidden" title={full}>
      {c.endYear != null && <span className={unsigned ? "text-gold" : ""}>thru {c.endYear}</span>}
      {size && <> · {size}</>}
      {dead != null && <> · {cellMoney(dead)} dead</>}
    </span>
  );
}

const fitsRoom = (f: ChartFreeAgent, pos: RoomPos, teamId: number) =>
  f.player.pos === pos && f.player.teamId !== teamId && f.from !== teamId;

/** One list under + Arrival: a click makes him an arrival here (the same move, now to this team). */
function FreeAgentList({ title, hint, list, empty, onPick }: {
  title: string; hint: string; list: readonly ChartFreeAgent[]; empty?: string; onPick: (p: ChartPlayer) => void;
}) {
  if (!list.length && !empty) return null;
  return (
    <div className="mb-2">
      <p className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3" title={hint}>{title}</p>
      {list.length === 0
        ? <p className="px-1 py-1 text-[12px] text-ink-3">{empty}</p>
        : (
          <ul>
            {list.map(({ player: p, from }) => (
              <li key={p.id}>
                <button onClick={() => onPick(p)}
                  className="flex w-full items-center justify-between gap-2 rounded px-1 py-1 text-left text-[13px] text-ink-2 hover:bg-selected hover:text-ink">
                  <span className="truncate">{p.name} <span className="text-ink-3">{from != null ? `left ${teamAbbr(from)}` : "free agent"}</span></span>
                  <span className="text-[12px] tabular-nums text-ink-3">{p.value ? p.value.toLocaleString() : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

/** "Your free agents: 14", by position, opening to the list (who, the team he left). */
function FreeAgentCount({ marked, realFreeAgency, onOpen }: {
  marked: readonly ChartFreeAgent[]; realFreeAgency: boolean; onOpen: (id: string) => void;
}) {
  if (!marked.length) {
    return <p className="text-[12px] text-ink-3">Your free agents: none yet (a player you mark leaving with the team unknown is listed under + Arrival).</p>;
  }
  const byPos = ROOM_POSITIONS.map((pos) => [pos, marked.filter((f) => f.player.pos === pos).length] as const).filter(([, n]) => n);
  return (
    <details className="text-[12px] text-ink-3">
      <summary className="cursor-pointer">
        Your free agents: <span className="font-semibold text-ink-2">{marked.length}</span> ({byPos.map(([pos, n]) => `${pos} ${n}`).join(" · ")}),
        offered first under + Arrival{realFreeAgency ? ", then Sleeper's free agents" : ""}
      </summary>
      <ul className="mt-1 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-4">
        {marked.map(({ player: p, from }) => (
          <li key={p.id} className="flex items-baseline gap-1.5">
            <span className="w-6 shrink-0 text-ink-3">{p.pos}</span>
            <button onClick={() => onOpen(p.id)} className="truncate text-left text-ink-2 hover:underline">{p.name}</button>
            <span className="shrink-0">{from != null ? `left ${teamAbbr(from)}` : "free agent"}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

const entryName = (e: LadderEntry) => (e.kind === "draft" ? `${e.pick ? `round ${e.pick.round}` : DRAFT_ROUND_LABEL[e.round]} pick` : e.player.name);

function Entry({ e, onOpen, teamId, pickAt, tieTo, onTie, roleChip, teKind }: {
  e: LadderEntry; onOpen: (id: string) => void; teamId: number;
  /** A TE room's draft add: the kind of tight end it stands for, and its setter. */
  teKind?: { value: TeKind | null; set: (kind: TeKind | null) => void };
  /** A receiver's out-of-position / thin chip (D7c), or null. */
  roleChip?: React.ReactNode;
  pickAt: (p: PickRef) => PickPlace | undefined;
  /** For a round add: the team's open picks in its round it can be tied to. */
  tieTo: readonly PickPlace[];
  onTie: (p: PickRef) => void;
}) {
  if (e.kind === "draft") {
    const kind = teKind && (
      <select value={teKind.value ?? ""} onChange={(ev) => teKind.set((ev.target.value || null) as TeKind | null)}
        aria-label="The kind of tight end this draft add is"
        title="A receiving (move) tight end or a blocking one. Kept with the add and counted on the mock draft. The model doesn't read it: measured on the 2019–2025 drafts, the difference was inside chance."
        className={`h-7 rounded-[8px] border border-line-strong bg-ground px-1 text-[12px] focus:outline-none ${teKind.value ? "text-gold" : "text-ink-3"}`}>
        <option value="">TE type?</option>
        {TE_KINDS.map((k) => <option key={k} value={k}>{TE_KIND_LABEL[k]}</option>)}
      </select>
    );
    if (e.pick) {
      const at = pickAt(e.pick);
      const label = pickRefLabel(e.pick, at);
      const gone = at != null && at.holder !== teamId;
      return (
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className={`${CHIP} ${STATUS_CLASSES.warning} tabular-nums`}
            title={at?.slot.overall != null ? `Tied to this pick: round ${e.pick.round}, #${at.slot.overall} overall today (the model reads it there)` : `Tied to ${teamAbbr(e.pick.original)}'s round ${e.pick.round} pick (its number isn't known yet: read as ${DRAFT_ROUND_LABEL[e.round]})`}>
            {label} pick{e.pick.original !== teamId && <span className="font-normal"> (from {teamAbbr(e.pick.original)})</span>}
          </span>
          {gone && <span className="text-[12px] text-gold" title={`Read as a ${DRAFT_ROUND_LABEL[e.round]} add until you move or remove it`}>now {teamAbbr(at.holder)}&apos;s pick</span>}
          {kind}
        </span>
      );
    }
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className={`${CHIP} ${STATUS_CLASSES.warning}`}>{DRAFT_ROUND_LABEL[e.round]} pick</span>
        {tieTo.length > 0 && (
          <select value="" onChange={(ev) => { const x = tieTo.find((t) => pickKey(t.slot) === ev.target.value); if (x) onTie(pickRefOf(x.slot)); }}
            aria-label={`Tie the ${DRAFT_ROUND_LABEL[e.round]} add to a ${teamAbbr(teamId)} pick`}
            className="h-7 rounded-[8px] border border-line-strong bg-ground px-1 text-[12px] text-ink-3 focus:outline-none">
            <option value="">Tie to a pick</option>
            {tieTo.map((x) => <option key={pickKey(x.slot)} value={pickKey(x.slot)}>{pickRefLabel(x.slot, x)}{x.slot.comp ? " comp" : ""}</option>)}
          </select>
        )}
        {kind}
      </span>
    );
  }
  const p = e.player;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <button onClick={() => onOpen(p.id)} className="truncate text-left text-[13px] font-medium text-ink decoration-ink-3 underline-offset-2 hover:underline">{p.name}</button>
      {e.arrivingFrom !== undefined && <span className={`${CHIP} ${STATUS_CLASSES.good}`}>from {teamAbbr(e.arrivingFrom)}</span>}
      {e.isNew && <span className={`${CHIP} ${NEUTRAL}`} title="On the team since you set this room's order: placed last">new</span>}
      {p.call === "stays" && <span className={`${CHIP} ${NEUTRAL}`} title="Your Stays call (Contracts)">stays ✓</span>}
      {roleChip}
    </span>
  );
}

function PlayerAction({ p, arriving, callsApply, teamId, onLeave, onCall }: {
  p: ChartPlayer; arriving: boolean; callsApply: boolean; teamId: number;
  onLeave: (p: ChartPlayer, to: number | null) => void;
  onCall: (p: ChartPlayer, call: OverrideCall | null) => void;
}) {
  if (arriving) {
    return <button onClick={() => onCall(p, null)} className="h-8 rounded-[9px] border border-line-strong px-2 text-[12px] text-ink-3 hover:text-ink" aria-label={`${p.name} isn't arriving`}>Undo</button>;
  }
  const canStay = callsApply && p.call !== undefined;
  return (
    <select value={p.call === "stays" ? "stays" : ""} aria-label={`${p.name}: stays or leaves`} className={SELECT}
      onChange={(ev) => {
        const v = ev.target.value;
        if (v === "stays") onCall(p, "stays");
        else if (v === "") onCall(p, null);
        else onLeave(p, v === "leave" ? null : Number(v));
      }}>
      <option value="">On the team</option>
      {canStay && <option value="stays">Stays (your call)</option>}
      <option value="leave">Leaves, team unknown</option>
      {TEAM_IDS.filter((t) => t !== teamId).map((t) => <option key={t} value={t}>Leaves → {teamAbbr(t)}</option>)}
    </select>
  );
}

export default React.memo(DepthChartsTab);
