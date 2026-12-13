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
// where Sleeper starts someone his order doesn't.

import React, { useMemo, useState } from "react";
import { useContractSituation } from "../../hooks/useContractSituation";
import { useDepthChart, type SaveStatus } from "../../hooks/useDepthChart";
import { useClassDraft } from "../../hooks/useClassDraft";
import { sleeperDiff } from "../../lib/depthChartDraft";
import DepthChartReview from "./DepthChartReview";
import { useValues } from "../../lib/ValuesContext";
import { overrideFor, type OverrideCall } from "../../lib/contractSituation";
import {
  buildLadders, draftEntry, DRAFT_ROUND_LABEL, DRAFT_ROUNDS, editedTeams, entryIds, moveState,
  placeLabel, placeSection, placeStarts, resetRoom, setMove, setRoom, shift, teamAbbr,
  type ChartPlayer, type DepthChartDoc, type DraftRound, type LadderEntry, type RoomLadder,
} from "../../lib/depthChartBuilder";
import { NFL_TEAMS, nflTeamId } from "../../lib/nflDraft";
import { ROOM_POSITIONS, type RoomPos } from "../../lib/nflRooms";
import { STATUS_CLASSES } from "../../lib/uiTheme";
import type { SleeperPlayer } from "../../lib/types";
import type { ShareEntry } from "./dataHubTypes";
import EmptyState from "../ui/EmptyState";
import { SEARCH_CLASS } from "../ui/Segmented";

/** How many places each room shows before "Show the whole room". */
const SHOWN: Record<RoomPos, number> = { QB: 3, RB: 4, WR: 6, TE: 3 }; // WR: the three roles and their backups
const TEAM_IDS = Object.keys(NFL_TEAMS).map(Number).sort((a, b) => teamAbbr(a).localeCompare(teamAbbr(b)));
const CHIP = "text-[11px] font-semibold px-1.5 rounded border whitespace-nowrap";
const NEUTRAL = "border-line-strong text-ink-3";
const SELECT = "h-8 max-w-[9.5rem] rounded-[9px] border border-line-strong bg-ground px-1 text-[12px] text-ink focus:border-ink-3 focus:outline-none";
const ICON_BTN = "size-8 sm:size-7 rounded-[8px] border border-line-strong text-[12px] text-ink-2 hover:text-ink disabled:opacity-30";
const newKey = () => Math.random().toString(36).slice(2, 8);

interface Props {
  players: Record<string, SleeperPlayer>;
  shares: Record<string, ShareEntry>;
  openPlayer: (id: string) => void;
}

function DepthChartsTab({ players, shares, openPlayer }: Props) {
  const { situation, overrides, setOverride } = useContractSituation();
  const { doc, update, status, days, season } = useDepthChart();
  const { rawFcValues, leagueAdjustedFcValues } = useValues();
  const values = Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues;
  const [teamId, setTeamId] = useState<number>(TEAM_IDS[0]);
  const [showAll, setShowAll] = useState(false);
  const draft = useClassDraft(season);

  // The calls are for the next draft's season; from May to August that is the season after the chart's, and
  // then the chart's moves alone say who leaves (lib/depthChartBuilder.ts header).
  const callsApply = situation != null && situation.season === season;

  const chartPlayers = useMemo<ChartPlayer[]>(() => {
    const out: ChartPlayer[] = [];
    for (const [id, p] of Object.entries(players)) {
      if (!p || !ROOM_POSITIONS.includes(p.position as RoomPos) || p.active === false) continue;
      // Free agents too: they're found by the arrival search; a ladder lists one only once he is moved to it.
      const team = nflTeamId(p.team);
      const otcId = situation?.bySleeper[id];
      const sit = otcId != null ? situation?.players[otcId] : undefined;
      out.push({
        id, name: p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id,
        pos: p.position as RoomPos, teamId: team, order: p.depth_chart_order ?? null, spot: p.depth_chart_position ?? null,
        share: sit?.snapShare ?? null, value: values[id] ?? 0, exp: p.years_exp ?? null,
        call: callsApply && otcId != null ? overrideFor(overrides, otcId, season) : undefined,
      });
    }
    return out;
  }, [players, situation, overrides, values, callsApply, season]);

  const ladders = useMemo(() => buildLadders(doc, chartPlayers), [doc, chartPlayers]);
  const edited = useMemo(() => editedTeams(doc, ladders), [doc, ladders]);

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
          {callsApply ? " Leaving is your Goes call on the Contracts tab: one call, both places." : ` Your Contracts calls are for ${situation?.season ?? "another season"} now, so leaving here is kept on the chart only.`}
          {" "}Saved once a day as a dated history. The next-season model reads where players go, your draft adds (as
          rookies arriving) and your QB order.
        </p>
      </div>

      <DepthChartReview season={season} doc={doc} update={update} ladders={ladders} chartPlayers={chartPlayers}
        draft={draft} onGoTo={setTeamId} onOpen={openPlayer} />

      <nav aria-label="NFL teams" className="flex flex-wrap gap-1">
        {TEAM_IDS.map((id) => (
          <button key={id} onClick={() => setTeamId(id)} aria-pressed={id === teamId}
            className={`h-9 min-w-[3.25rem] rounded-[9px] border px-2 text-[13px] font-semibold sm:h-8 ${id === teamId ? "border-gold bg-gold/[.12] text-gold" : "border-line-strong text-ink-2 hover:text-ink"}`}>
            {teamAbbr(id)}{edited.has(id) && <span className="ml-1 text-gold" aria-label="you've set this team">•</span>}
          </button>
        ))}
      </nav>
      <p className="text-[12px] text-ink-3">{doneCount ? `You've set ${doneCount} of 32 teams (•).` : "No team set yet."}</p>

      {rooms && (
        <section aria-label={`${NFL_TEAMS[teamId].nickname} depth chart`} className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-ink">{teamAbbr(teamId)} {NFL_TEAMS[teamId].nickname}</h3>
            <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="size-4 accent-[#f4c44e]" /> Whole rooms
            </label>
          </div>
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
            {ROOM_POSITIONS.map((pos) => (
              <RoomCard key={pos} room={rooms[pos]} showAll={showAll} shares={shares} chartPlayers={chartPlayers}
                doc={doc} callsApply={callsApply}
                onOpen={openPlayer}
                onShift={(i, delta) => editRoom(rooms[pos], (ids) => shift(ids, i, delta))}
                onRemoveDraft={(entry) => editRoom(rooms[pos], (ids) => ids.filter((e) => e !== entry))}
                onAddDraft={(round) => editRoom(rooms[pos], (ids) => [...ids, draftEntry(round, newKey())])}
                onReset={() => update((d) => resetRoom(d, teamId, pos))}
                onLeave={setLeaving} onCall={setCall} onAddArrival={(p) => addArrival(rooms[pos], p)} />
            ))}
          </div>
        </section>
      )}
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

interface RoomProps {
  room: RoomLadder;
  showAll: boolean;
  shares: Record<string, ShareEntry>;
  chartPlayers: readonly ChartPlayer[];
  doc: DepthChartDoc;
  callsApply: boolean;
  onOpen: (id: string) => void;
  onShift: (index: number, delta: -1 | 1) => void;
  onRemoveDraft: (entry: string) => void;
  onAddDraft: (round: DraftRound) => void;
  onReset: () => void;
  onLeave: (p: ChartPlayer, to: number | null) => void;
  onCall: (p: ChartPlayer, call: OverrideCall | null) => void;
  onAddArrival: (p: ChartPlayer) => void;
}

function RoomCard({ room, showAll, shares, chartPlayers, doc, callsApply, onOpen, onShift, onRemoveDraft, onAddDraft, onReset, onLeave, onCall, onAddArrival }: RoomProps) {
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const n = room.entries.length;
  // A draft add, an arrival or a player new to his order is never hidden behind "Whole rooms".
  const lastFlagged = room.entries.reduce((m, e, i) => (e.kind === "draft" || (e.kind === "player" && (e.arrivingFrom !== undefined || e.isNew)) ? i : m), -1);
  const shown = showAll ? n : Math.max(SHOWN[room.pos], lastFlagged + 1);
  const diff = useMemo(() => sleeperDiff(room), [room]);

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const here = new Set(room.entries.flatMap((e) => (e.kind === "player" ? [e.player.id] : [])));
    return chartPlayers
      .filter((p) => p.pos === room.pos && !here.has(p.id) && p.teamId !== room.teamId && p.name.toLowerCase().includes(s))
      .sort((a, b) => b.value - a.value).slice(0, 8);
  }, [q, chartPlayers, room]);

  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-card">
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
              <Entry e={e} onOpen={onOpen} />
            </div>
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
                <button onClick={() => onOpen(p.id)} className="min-w-0 flex-1 truncate text-left text-ink-2 hover:underline">{p.name}</button>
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
        <select value="" onChange={(ev) => { if (ev.target.value) onAddDraft(Number(ev.target.value) as DraftRound); }}
          aria-label={`Add a ${room.pos} draft add`} className={SELECT}>
          <option value="">+ Draft add</option>
          {DRAFT_ROUNDS.map((r) => <option key={r} value={r}>{DRAFT_ROUND_LABEL[r]} {room.pos}</option>)}
        </select>
        <button onClick={() => setAdding((a) => !a)} className="h-8 rounded-[9px] border border-line-strong px-2 text-[12px] text-ink-2 hover:text-ink" aria-expanded={adding}>
          + Arrival
        </button>
      </div>
      {adding && (
        <div className="border-t border-line px-3 py-2">
          <input type="text" value={q} onChange={(ev) => setQ(ev.target.value)} placeholder={`${room.pos} from another team or free agency…`}
            aria-label={`Find a ${room.pos} arriving at ${teamAbbr(room.teamId)}`} className={`${SEARCH_CLASS} w-full`} autoFocus />
          <ul className="mt-1">
            {matches.map((p) => {
              const st = moveState(doc, p);
              return (
                <li key={p.id}>
                  <button onClick={() => { onAddArrival(p); setQ(""); setAdding(false); }}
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

const entryName = (e: LadderEntry) => (e.kind === "draft" ? `${DRAFT_ROUND_LABEL[e.round]} pick` : e.player.name);

function Entry({ e, onOpen }: { e: LadderEntry; onOpen: (id: string) => void }) {
  if (e.kind === "draft") {
    return <span className={`${CHIP} ${STATUS_CLASSES.warning}`}>{DRAFT_ROUND_LABEL[e.round]} pick</span>;
  }
  const p = e.player;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <button onClick={() => onOpen(p.id)} className="truncate text-left text-[13px] font-medium text-ink decoration-ink-3 underline-offset-2 hover:underline">{p.name}</button>
      {e.arrivingFrom !== undefined && <span className={`${CHIP} ${STATUS_CLASSES.good}`}>from {teamAbbr(e.arrivingFrom)}</span>}
      {e.isNew && <span className={`${CHIP} ${NEUTRAL}`} title="On the team since you set this room's order: placed last">new</span>}
      {p.call === "stays" && <span className={`${CHIP} ${NEUTRAL}`} title="Your Stays call (Contracts)">stays ✓</span>}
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
