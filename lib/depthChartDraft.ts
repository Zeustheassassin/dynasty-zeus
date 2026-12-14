// ============================================================
// After the NFL draft (stage D4 of the 2026-12-13 offseason depth chart plan):
// the rookies each team took, offered into the user's draft adds on that
// team's room, one click each, never silently (as the declaration lists add a
// player, project_declaration_lists_dec12). Pure, client-safe. The screen:
// components/DataHub/DepthChartReview.tsx.
//
//   reviewDraft   pairs each draft add with a rookie his team took at that
//                 position: an add tied to a pick (D8c) with the rookie taken
//                 at that very pick first (D8d: the pick's original team is
//                 stored with the draft, migration 143), then same round
//                 (Day 3 = rounds 4–7), then the rest in draft order. A tied
//                 add whose pick went elsewhere (traded on draft day, or on
//                 another position) is paired by its round, as any add. A rookie already in the room's saved
//                 order is placed and isn't offered. Slots left over once the
//                 draft is over are flagged (the team took none, or fewer than
//                 his adds); a rookie left over in a room he ordered is listed
//                 (the ladder puts him last, tagged "new").
//   sleeperDiff   in a room he ordered, Sleeper's starters that aren't his.
//   settledMoves  moves Sleeper has since made happen (or not): where he said
//                 a player would go, and where Sleeper has him now.
// A rookie can take a place only once Sleeper has him on the team (the ladder
// lists Sleeper's team); until then he's offered without the button.
// ============================================================

import { DEPTH_CHART_STARTERS } from "./helpers/depthChart";
import { normalizeRookieName } from "./helpers/formatting";
import { draftSkillPosition, type DraftPickRow } from "./nflDraft";
import { ROOM_POSITIONS, type RoomPos } from "./nflRooms";
import {
  parseDraft, placeLabel, type ChartMove, type ChartPlayer, type DepthChartDoc, type DraftRound, type PickRef, type RoomLadder,
} from "./depthChartBuilder";

/** One of the class's drafted QBs / RBs / WRs / TEs, found on Sleeper when he can be. */
export interface DraftedRookie {
  name: string;
  /** The team that drafted him (an NFL_TEAMS id). */
  teamId: number;
  /** His room: Sleeper's position when he's found there, else the draft's. */
  pos: RoomPos;
  round: number;
  overall: number;
  /** The team the pick started with (D8d; null = not told). */
  original: number | null;
  /** His Sleeper id (null = not found on Sleeper by name). */
  sleeperId: string | null;
  /** Sleeper has him on the team that drafted him, so he can take a place in its ladder. */
  onTeam: boolean;
}

/** A draft add's bucket for a real pick: rounds 1–3 their own, 4–7 Day 3. */
export const roundBucket = (round: number): DraftRound => (round <= 1 ? 1 : round === 2 ? 2 : round === 3 ? 3 : 4);

/** The class's picks at the four positions, each matched to a Sleeper player by name: on the drafting team first,
 *  else a rookie (no seasons played) at any team or none; two such players: none found. */
export function draftedRookies(
  picks: readonly DraftPickRow[],
  players: readonly Pick<ChartPlayer, "id" | "name" | "pos" | "teamId" | "exp">[],
): DraftedRookie[] {
  const byName = new Map<string, Pick<ChartPlayer, "id" | "name" | "pos" | "teamId" | "exp">[]>();
  for (const p of players) {
    const k = normalizeRookieName(p.name);
    if (!k) continue;
    const l = byName.get(k);
    if (l) l.push(p); else byName.set(k, [p]);
  }
  const out: DraftedRookie[] = [];
  for (const pk of picks) {
    const draftPos = draftSkillPosition(pk.position);
    if (!draftPos || pk.nfl_team_id == null) continue;
    const named = byName.get(normalizeRookieName(pk.name)) ?? [];
    const onTeam = named.filter((p) => p.teamId === pk.nfl_team_id);
    const rookies = named.filter((p) => p.exp === 0 || p.exp == null);
    const pick = (l: typeof named) => (l.length === 1 ? l[0] : l.filter((p) => p.pos === draftPos).length === 1 ? l.find((p) => p.pos === draftPos)! : null);
    const found = pick(onTeam) ?? (onTeam.length ? null : pick(rookies));
    out.push({
      name: pk.name, teamId: pk.nfl_team_id, pos: found?.pos ?? draftPos, round: pk.round, overall: pk.overall, original: pk.original_team_id ?? null,
      sleeperId: found?.id ?? null, onTeam: found != null && found.teamId === pk.nfl_team_id,
    });
  }
  return out.sort((a, b) => a.overall - b.overall);
}

export interface SlotOffer {
  teamId: number;
  pos: RoomPos;
  /** The draft add ("draft:<round>:<key>"). */
  entry: string;
  round: DraftRound;
  rookie: DraftedRookie;
  /** Taken in the round the slot said (Day 3 = rounds 4–7). */
  exact: boolean;
  /** The pick the add is tied to (D8c), if it is. */
  pick?: PickRef;
  /** Taken with that very pick (D8d). */
  atPick: boolean;
}

export interface OpenSlot {
  teamId: number;
  pos: RoomPos;
  entry: string;
  round: DraftRound;
  /** none: the team took no one at the position; fewer: fewer than his adds. */
  why: "none" | "fewer";
  /** The pick the add is tied to (D8c), if it is. */
  pick?: PickRef;
}

export interface DraftReview {
  offers: SlotOffer[];
  /** Draft adds no rookie went into: flagged only once the draft is over (else still open). */
  open: OpenSlot[];
  /** Rookies in a room he ordered with no slot left for them (placed last, "new"). */
  noSlot: DraftedRookie[];
}

export function reviewDraft(doc: DepthChartDoc, rookies: readonly DraftedRookie[]): DraftReview {
  const out: DraftReview = { offers: [], open: [], noSlot: [] };
  const byRoom = new Map<string, DraftedRookie[]>();
  for (const r of rookies) {
    const k = `${r.teamId}:${r.pos}`;
    const l = byRoom.get(k);
    if (l) l.push(r); else byRoom.set(k, [r]);
  }
  for (const [team, rooms] of Object.entries(doc.rooms)) {
    const teamId = Number(team);
    for (const pos of ROOM_POSITIONS) {
      const saved = rooms[pos];
      if (!saved) continue;
      const placed = new Set(saved);
      const anyTaken = (byRoom.get(`${teamId}:${pos}`) ?? []).length > 0;
      const taken = (byRoom.get(`${teamId}:${pos}`) ?? []).filter((r) => !(r.sleeperId && placed.has(r.sleeperId)));
      const slots = saved.flatMap((entry) => { const d = parseDraft(entry); return d ? [{ entry, round: d.round, pick: d.pick }] : []; })
        .map((s, i) => ({ ...s, i })).sort((a, b) => a.round - b.round || a.i - b.i);
      const usedRookie = new Set<DraftedRookie>();
      const usedSlot = new Set<string>();
      const offer = (s: (typeof slots)[number], r: DraftedRookie, exact: boolean, atPick: boolean) => {
        usedRookie.add(r); usedSlot.add(s.entry);
        out.offers.push({ teamId, pos, entry: s.entry, round: s.round, rookie: r, exact, atPick, ...(s.pick ? { pick: s.pick } : {}) });
      };
      // A tied add: the rookie taken with that very pick.
      for (const s of slots) {
        if (!s.pick) continue;
        const r = taken.find((x) => !usedRookie.has(x) && x.round === s.pick!.round && x.original === s.pick!.original);
        if (r) offer(s, r, true, true);
      }
      // Then the same round, then the rest in draft order.
      for (const s of slots) {
        if (usedSlot.has(s.entry)) continue;
        const r = taken.find((x) => !usedRookie.has(x) && roundBucket(x.round) === s.round);
        if (r) offer(s, r, true, false);
      }
      const restRookies = taken.filter((r) => !usedRookie.has(r));
      const restSlots = slots.filter((s) => !usedSlot.has(s.entry));
      restSlots.forEach((s, i) => {
        const r = restRookies[i];
        if (r) offer(s, r, false, false);
        else out.open.push({ teamId, pos, entry: s.entry, round: s.round, why: anyTaken ? "fewer" : "none", ...(s.pick ? { pick: s.pick } : {}) });
      });
      out.noSlot.push(...restRookies.slice(restSlots.length));
    }
  }
  const order = (a: { teamId: number; pos: RoomPos }, b: { teamId: number; pos: RoomPos }) =>
    a.teamId - b.teamId || ROOM_POSITIONS.indexOf(a.pos) - ROOM_POSITIONS.indexOf(b.pos);
  out.offers.sort((a, b) => a.rookie.overall - b.rookie.overall);
  out.open.sort((a, b) => order(a, b) || a.round - b.round);
  out.noSlot.sort((a, b) => a.overall - b.overall);
  return out;
}

/** The rookie into the slot: the draft add is replaced by his id, in its place (an earlier place of his is dropped). */
export function fillSlot(doc: DepthChartDoc, teamId: number, pos: RoomPos, entry: string, sleeperId: string): DepthChartDoc {
  const saved = doc.rooms[String(teamId)]?.[pos];
  if (!saved || !saved.includes(entry)) return doc;
  const next = saved.filter((e) => e !== sleeperId).map((e) => (e === entry ? sleeperId : e));
  return { ...doc, rooms: { ...doc.rooms, [String(teamId)]: { ...doc.rooms[String(teamId)], [pos]: next } } };
}

/** Every offer at once (each one as fillSlot); offers whose rookie Sleeper hasn't put on the team are skipped. */
export function fillSlots(doc: DepthChartDoc, offers: readonly SlotOffer[]): DepthChartDoc {
  return offers.reduce((d, o) => (o.rookie.onTeam && o.rookie.sleeperId ? fillSlot(d, o.teamId, o.pos, o.entry, o.rookie.sleeperId) : d), doc);
}

/** A draft add out of the room. */
export function removeSlot(doc: DepthChartDoc, teamId: number, pos: RoomPos, entry: string): DepthChartDoc {
  const saved = doc.rooms[String(teamId)]?.[pos];
  if (!saved || !saved.includes(entry)) return doc;
  return { ...doc, rooms: { ...doc.rooms, [String(teamId)]: { ...doc.rooms[String(teamId)], [pos]: saved.filter((e) => e !== entry) } } };
}

/** The place a draft add holds in the room as shown (its index in the ladder's entries), e.g. "QB2", "Slot". */
export function slotLabel(room: RoomLadder | undefined, entry: string): string | null {
  const i = room?.entries.findIndex((e) => e.kind === "draft" && e.entry === entry) ?? -1;
  return room && i >= 0 ? placeLabel(room.pos, i) : null;
}

// ── Where his chart and Sleeper's differ ──────────────────────────────────

export interface SleeperStarterDiff {
  player: ChartPlayer;
  /** His place for the player ("QB2", "Backup Z"), "leaving", or "not listed". */
  yours: string;
}

/** In a room he ordered: the players Sleeper starts (its depth_chart_order, the room's own players and the ones he
 *  has leaving) whom his order doesn't start. Receivers: Sleeper's three against his three, roles aside. Empty for
 *  a room he never ordered (it is Sleeper's) or when Sleeper lists nobody. */
export function sleeperDiff(room: RoomLadder): SleeperStarterDiff[] {
  if (!room.edited) return [];
  const k = DEPTH_CHART_STARTERS[room.pos];
  const own = [
    ...room.entries.flatMap((e) => (e.kind === "player" && e.arrivingFrom === undefined ? [e.player] : [])),
    ...room.leaving.map((l) => l.player),
  ];
  const sleeperStarters = own.filter((p) => p.order != null).sort((a, b) => a.order! - b.order! || a.name.localeCompare(b.name)).slice(0, k);
  const out: SleeperStarterDiff[] = [];
  for (const p of sleeperStarters) {
    const i = room.entries.findIndex((e) => e.kind === "player" && e.player.id === p.id);
    if (i >= 0 && i < k) continue;
    out.push({ player: p, yours: i >= 0 ? placeLabel(room.pos, i) : room.leaving.some((l) => l.player.id === p.id) ? "leaving" : "not listed" });
  }
  return out;
}

export interface SettledMove {
  player: ChartPlayer;
  move: ChartMove;
  /** Sleeper's team for him now (null = a free agent). */
  now: number | null;
  /** He went where the chart said (a "team unknown" move: he left, so yes). */
  right: boolean;
}

/** Moves whose player Sleeper has since moved: what he said, and what happened. The chart reads them no more
 *  (moveState); they stay in his saved days for D6's grading. */
export function settledMoves(doc: DepthChartDoc, byId: ReadonlyMap<string, ChartPlayer>): SettledMove[] {
  const out: SettledMove[] = [];
  for (const [id, move] of Object.entries(doc.moves)) {
    const p = byId.get(id);
    if (!p || p.teamId === move.from) continue;
    out.push({ player: p, move, now: p.teamId, right: move.to == null || move.to === p.teamId });
  }
  return out.sort((a, b) => Number(a.right) - Number(b.right) || a.player.name.localeCompare(b.player.name));
}
