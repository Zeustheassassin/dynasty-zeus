"use client";
// Players → Depth Charts, above the teams (offseason depth chart plan D4):
// after the NFL draft, the rookies each team took, offered into his draft adds
// one click each (or all at once, by his click); draft adds nobody filled once
// the draft is over; rookies who landed in a room he ordered with no slot;
// the rooms where Sleeper starts someone his order doesn't; and the moves
// Sleeper has since made happen, against where he said they'd go.
// D8d: an add tied to a pick is offered the rookie taken at that very pick
// ("at your pick 1.07"); when the pick went elsewhere, it says where, and the
// add is paired by its round as before.
// The rules: lib/depthChartDraft.ts.

import React, { useMemo } from "react";
import type { ClassDraft } from "../../hooks/useClassDraft";
import {
  draftedRookies, fillSlot, fillSlots, removeSlot, reviewDraft, settledMoves, sleeperDiff, slotLabel,
  type DraftedRookie, type SlotOffer,
} from "../../lib/depthChartDraft";
import {
  DRAFT_ROUND_LABEL, parseDraft, pickKey, pruneSettled, teamAbbr,
  type ChartPlayer, type DepthChartDoc, type PickRef, type RoomLadder,
} from "../../lib/depthChartBuilder";
import { pickUses, usedLabel, type PickUse } from "../../lib/depthChartPicks";
import { nflDraftDay } from "../../lib/helpers/draftClass";
import { ROOM_POSITIONS, type RoomPos } from "../../lib/nflRooms";
import { STATUS_CLASSES } from "../../lib/uiTheme";
import type { ProspectRoles } from "../../lib/outOfPosition";
import RolePositionChip from "./RolePositionChip";

const BTN = "h-8 rounded-[9px] border border-line-strong px-2 text-[12px] text-ink-2 hover:text-ink disabled:opacity-40";
const TEAM_BTN = "font-semibold text-ink underline decoration-ink-3 underline-offset-2 hover:decoration-ink";
const CHIP = "text-[11px] font-semibold px-1.5 rounded border whitespace-nowrap";

interface Props {
  season: number;
  doc: DepthChartDoc;
  update: (fn: (doc: DepthChartDoc) => DepthChartDoc) => void;
  ladders: Map<number, Record<RoomPos, RoomLadder>>;
  chartPlayers: readonly ChartPlayer[];
  draft: ClassDraft;
  onGoTo: (teamId: number) => void;
  onOpen: (id: string) => void;
  /** D7c: receivers' saved college role fits, by Sleeper id (the offer row says when his add's place is out of position). */
  roleReads: ReadonlyMap<string, ProspectRoles>;
}

function DepthChartReview({ season, doc, update, ladders, chartPlayers, draft, onGoTo, onOpen, roleReads }: Props) {
  const byId = useMemo(() => new Map(chartPlayers.map((p) => [p.id, p])), [chartPlayers]);
  const rookies = useMemo(() => draftedRookies(draft.picks, chartPlayers), [draft.picks, chartPlayers]);
  const review = useMemo(() => reviewDraft(doc, rookies), [doc, rookies]);
  const settled = useMemo(() => settledMoves(doc, byId), [doc, byId]);
  const diffs = useMemo(() => {
    const out: { teamId: number; pos: RoomPos; n: number }[] = [];
    for (const [teamId, rooms] of ladders) for (const pos of ROOM_POSITIONS) {
      const n = sleeperDiff(rooms[pos]).length;
      if (n) out.push({ teamId, pos, n });
    }
    return out.sort((a, b) => teamAbbr(a.teamId).localeCompare(teamAbbr(b.teamId)));
  }, [ladders]);
  const addCount = useMemo(() => Object.values(doc.rooms).reduce((s, rooms) =>
    s + ROOM_POSITIONS.reduce((t, pos) => t + (rooms[pos] ?? []).filter((e) => parseDraft(e)).length, 0), 0), [doc.rooms]);
  const tiedCount = useMemo(() => Object.values(doc.rooms).reduce((s, rooms) =>
    s + ROOM_POSITIONS.reduce((t, pos) => t + (rooms[pos] ?? []).filter((e) => parseDraft(e)?.pick).length, 0), 0), [doc.rooms]);
  const uses = useMemo(() => pickUses(draft.picks), [draft.picks]);

  const ready = review.offers.filter((o) => o.rookie.onTeam && o.rookie.sleeperId);
  const skillPicks = rookies.length;
  const showDraft = draft.started && draft.loaded && (draft.picks.length > 0 || addCount > 0);
  const before = !draft.started && addCount > 0;
  if (!showDraft && !before && !settled.length && !diffs.length) return null;

  const room = (teamId: number, pos: RoomPos) => ladders.get(teamId)?.[pos];
  const where = (teamId: number, pos: RoomPos) => (
    <button onClick={() => onGoTo(teamId)} className={TEAM_BTN}>{teamAbbr(teamId)} {pos}</button>
  );

  return (
    <section aria-label="After the draft and against Sleeper" className="space-y-3 rounded-[14px] border border-line bg-card px-3 py-2.5">
      {before && (
        <p className="text-[12px] text-ink-3">
          After the {season} NFL draft (it starts {nflDraftDay(season).toLocaleDateString(undefined, { month: "long", day: "numeric" })}),
          the rookies each team takes are offered here into your {addCount} draft add{addCount === 1 ? "" : "s"}, one click each.
        </p>
      )}

      {showDraft && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="text-[14px] font-semibold text-ink">After the {season} draft</h3>
            <span className="text-[12px] text-ink-3">
              {draft.picks.length
                ? `${skillPicks} QB / RB / WR / TE pick${skillPicks === 1 ? "" : "s"} in${draft.complete ? "" : " so far: the draft isn't over"}`
                : "No picks stored yet"}
            </span>
            {!draft.complete && (
              <button onClick={draft.refresh} disabled={draft.busy} className={BTN}>{draft.busy ? "Checking…" : "Check for newer picks"}</button>
            )}
            {draft.error && <span className="text-[12px] text-gold">Couldn&apos;t check: {draft.error}</span>}
          </div>
          {tiedCount > 0 && draft.picks.length > 0 && uses.size === 0 && (
            <p className="text-[12px] text-ink-3">
              Which rookie went at each of your {tiedCount} tied pick{tiedCount === 1 ? "" : "s"} isn&apos;t stored yet (it needs migration 143
              and the season&apos;s final order): they&apos;re paired by their round, like any add.
            </p>
          )}

          {review.offers.length > 0 && (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Into your draft adds</p>
                {ready.length > 1 && (
                  <button onClick={() => update((d) => fillSlots(d, ready))} className={BTN}>Put all {ready.length} in</button>
                )}
              </div>
              <ul className="divide-y divide-line">
                {review.offers.map((o) => (
                  <OfferRow key={o.entry} o={o} label={slotLabel(room(o.teamId, o.pos), o.entry)} where={where(o.teamId, o.pos)} onOpen={onOpen} uses={uses}
                    reads={o.pos === "WR" && o.rookie.sleeperId ? roleReads.get(o.rookie.sleeperId) : undefined}
                    onFill={() => o.rookie.sleeperId && update((d) => fillSlot(d, o.teamId, o.pos, o.entry, o.rookie.sleeperId!))} />
                ))}
              </ul>
            </div>
          )}

          {review.open.length > 0 && (draft.complete ? (
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Draft adds nobody filled</p>
              <ul className="divide-y divide-line">
                {review.open.map((s) => (
                  <li key={s.entry} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 text-[13px]">
                    <span className={`${CHIP} ${STATUS_CLASSES.warning}`}>{DRAFT_ROUND_LABEL[s.round]}</span>
                    {where(s.teamId, s.pos)}
                    <span className="text-ink-3">{slotLabel(room(s.teamId, s.pos), s.entry) ?? ""}</span>
                    <span className="min-w-0 flex-1 text-ink-2">
                      {s.why === "none" ? `They drafted no ${s.pos}.` : `They drafted fewer ${s.pos}s than your adds.`}
                      {s.pick && wentNote(s.pick, s.teamId, uses) && <span className="text-ink-3"> {wentNote(s.pick, s.teamId, uses)}.</span>}
                    </span>
                    <button onClick={() => update((d) => removeSlot(d, s.teamId, s.pos, s.entry))} className={BTN}>Remove the add</button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-[12px] text-ink-3">{review.open.length} of your draft adds have no rookie yet: the draft isn&apos;t over.</p>
          ))}

          {review.noSlot.length > 0 && (
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Drafted into a room you set, with no add for him</p>
              <ul className="divide-y divide-line">
                {review.noSlot.map((r) => (
                  <li key={`${r.overall}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 text-[13px]">
                    <RookieName r={r} onOpen={onOpen} />
                    <span className="text-ink-3">pick {r.overall}</span>
                    {where(r.teamId, r.pos)}
                    <span className="min-w-0 flex-1 text-ink-3">{r.onTeam ? "placed last in your order (tagged new): move him up there if he's higher" : sleeperNote(r)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {draft.picks.length > 0 && !review.offers.length && !review.open.length && !review.noSlot.length && (
            <p className="text-[12px] text-ink-3">
              {addCount ? "Every draft add is filled." : "You had no draft adds: each team's rookies are in its rooms as Sleeper lists them."}
            </p>
          )}
        </div>
      )}

      {diffs.length > 0 && (
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Where Sleeper starts someone you don&apos;t</p>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
            {diffs.map((d) => <span key={`${d.teamId}:${d.pos}`}>{where(d.teamId, d.pos)}</span>)}
          </p>
          <p className="text-[12px] text-ink-3">Rooms you ordered; each one says who on its card. Your order stands: this is only shown.</p>
        </div>
      )}

      {settled.length > 0 && (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">Moves Sleeper has since made</p>
            <button onClick={() => update((d) => pruneSettled(d, (id) => byId.get(id)?.teamId))} className={BTN}
              title="Take them off today's chart; the days you saved them on keep them">Clear these</button>
          </div>
          <ul className="divide-y divide-line">
            {settled.map((s) => (
              <li key={s.player.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 text-[13px]">
                <button onClick={() => onOpen(s.player.id)} className="font-medium text-ink hover:underline">{s.player.name}</button>
                <span className="text-ink-3">
                  you had {s.move.from != null ? teamAbbr(s.move.from) : "FA"} → {s.move.to != null ? teamAbbr(s.move.to) : "team unknown"} · Sleeper: {s.now != null ? teamAbbr(s.now) : "a free agent"}
                </span>
                <span className={`${CHIP} ${s.right ? STATUS_CLASSES.good : STATUS_CLASSES.warning}`}>{s.right ? "as you said" : "elsewhere"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const sleeperNote = (r: DraftedRookie) =>
  r.sleeperId ? `Sleeper hasn't put him on ${teamAbbr(r.teamId)} yet` : "not found on Sleeper by name yet";

function RookieName({ r, onOpen }: { r: DraftedRookie; onOpen: (id: string) => void }) {
  return r.sleeperId
    ? <button onClick={() => onOpen(r.sleeperId!)} className="font-medium text-ink hover:underline">{r.name}</button>
    : <span className="font-medium text-ink">{r.name}</span>;
}

/** Where a tied add's pick went, when it isn't the offer: "your pick 1.07: DAL took OT J. Smith" / "your pick 1.07 went
 *  to NYJ (traded): WR K. Lee". Null when the pick's use isn't stored. */
function wentNote(pick: PickRef, teamId: number, uses: ReadonlyMap<string, PickUse>): string | null {
  const u = uses.get(pickKey(pick));
  if (!u) return null;
  const what = `${u.pos ?? u.position} ${u.name}`;
  return u.teamId === teamId
    ? `Your pick ${usedLabel(u)} went on ${what}`
    : `Your pick ${usedLabel(u)} was traded: ${teamAbbr(u.teamId)} took ${what}`;
}

function OfferRow({ o, label, where, onOpen, onFill, uses, reads }: {
  o: SlotOffer; label: string | null; where: React.ReactNode; onOpen: (id: string) => void; onFill: () => void; uses: ReadonlyMap<string, PickUse>;
  reads?: ProspectRoles;
}) {
  const r = o.rookie;
  const canFill = r.onTeam && r.sleeperId != null;
  const went = o.pick && !o.atPick ? wentNote(o.pick, o.teamId, uses) : null;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 text-[13px]">
      {where}
      <span className="text-ink-3">{label ?? ""}</span>
      <span className={`${CHIP} ${STATUS_CLASSES.warning}`}>{DRAFT_ROUND_LABEL[o.round]}</span>
      <span aria-hidden className="text-ink-3">←</span>
      <RookieName r={r} onOpen={onOpen} />
      <span className="text-ink-3">pick {r.overall} (round {r.round})</span>
      {o.atPick && <span className={`${CHIP} ${STATUS_CLASSES.good}`}>at your pick</span>}
      {!o.exact && <span className="text-[12px] text-gold">your add said {DRAFT_ROUND_LABEL[o.round]}</span>}
      {went && <span className="text-[12px] text-ink-3">{went}</span>}
      <RolePositionChip place={label} reads={reads} />
      <span className="min-w-0 flex-1" />
      {canFill
        ? <button onClick={onFill} className={BTN} aria-label={`Put ${r.name} in the ${DRAFT_ROUND_LABEL[o.round]} ${o.pos} add at ${teamAbbr(o.teamId)}`}>Put him there</button>
        : <span className="text-[12px] text-ink-3">{sleeperNote(r)}</span>}
    </li>
  );
}

export default React.memo(DepthChartReview);
