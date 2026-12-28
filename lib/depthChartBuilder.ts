// ============================================================
// The user's projected NFL depth chart (stage D2 of the 2026-12-13 offseason
// depth chart plan): every team's QB / RB / WR / TE ladder for next season,
// filled from Sleeper's chart, with the user's own order, players leaving
// (to a named team or unknown), arrivals and "draft add" slots on top.
// Pure, client-safe. The saves: hooks/useDepthChart.ts (user_depth_charts,
// migration 142). The screen: components/DataHub/DepthChartsTab.tsx.
//
// What is stored is only what the user set (DepthChartDoc):
//   rooms  a room he ordered: its entries in his order (Sleeper ids and draft
//          adds). A room he never touched is absent and follows Sleeper's
//          chart as it changes, so D6 grades only what he actually set.
//   moves  where a player goes ({ from, to }; to null = team unknown).
// Whether a player is leaving is the user's stays / goes call
// (nfl_contract_overrides, migration 097) whenever that call is for the
// chart's season, so the Contracts tab and the chart can't disagree; the
// move only adds the destination. Where no call can apply (no contract row,
// or May to August, when the calls are already for the season after), the
// move alone says he leaves.
// ============================================================

import { DEPTH_CHART_STARTERS } from "./helpers/depthChart";
import { NFL_TEAMS } from "./nflDraft";
import { ROOM_POSITIONS, type RoomPos } from "./nflRooms";

/** 1 = Round 1, 2 = Round 2, 3 = Round 3, 4 = Day 3 (rounds 4–7). */
export type DraftRound = 1 | 2 | 3 | 4;
export const DRAFT_ROUNDS: readonly DraftRound[] = [1, 2, 3, 4];
export const DRAFT_ROUND_LABEL: Record<DraftRound, string> = { 1: "Round 1", 2: "Round 2", 3: "Round 3", 4: "Day 3" };

export interface ChartMove {
  /** His team when the move was made (null = a free agent then). A move whose player has since changed teams is settled. */
  from: number | null;
  /** Where he goes (an NFL_TEAMS id); null = leaving, team unknown. */
  to: number | null;
}

export interface DepthChartDoc {
  /** teamId (as a string) → position → entries in his order: a Sleeper id or a draft add ("draft:<round>:<key>"). */
  rooms: Record<string, Partial<Record<RoomPos, string[]>>>;
  /** Sleeper id → his move. */
  moves: Record<string, ChartMove>;
  /** Picks he called "not a skill player" (pick keys, pickKey: D8c). Absent on a chart saved before 2026-12-14. */
  notSkill?: string[];
  /** The kind of tight end a TE draft add stands for, by the add's key (teKindOf): his call, 12/28. Absent = none set. */
  teKinds?: Record<string, TeKind>;
}

/** The tight end a team is drafting (the user, 2026-12-28: "instead of just TE a 'Blocking or Recieving TE'"): a
 *  receiving ("move") tight end takes routes and targets, a blocking one mostly helps the run game. Kept on the add
 *  and shown. The model doesn't read it: measured 12/28 (scripts/model/te-kind-measure.ts), the direction is his (a
 *  blocking rookie costs the team's tight ends no targets, a receiving one about half a target a game) but no arm's
 *  held-out gain was past chance, and a blocking one showed no lift for the backs. Rerun after the 2027 draft. */
export type TeKind = "rec" | "block";
export const TE_KINDS: readonly TeKind[] = ["rec", "block"];
export const TE_KIND_LABEL: Record<TeKind, string> = { rec: "Receiving", block: "Blocking" };
const isTeKind = (v: unknown): v is TeKind => v === "rec" || v === "block";

export const emptyChart = (): DepthChartDoc => ({ rooms: {}, moves: {} });

/** The season the chart is for: the next one to be played (from September, the season after; otherwise this year's).
 *  Unlike the contract calls' season (lib/contractSituation.ts situationSeason, the next draft's class), it stays
 *  on the coming season from May to August, so the chart a draft fills in is the one that season plays. */
export function chartSeason(now: Date): number {
  return now.getUTCMonth() >= 8 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
}

/** The day a save belongs to (UTC): one row per day in user_depth_charts. */
export const chartDay = (now: Date): string => now.toISOString().slice(0, 10);

const isTeam = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && NFL_TEAMS[v] != null;
const DRAFT_RE = /^draft:([1-4]):([A-Za-z0-9_-]{1,24})$/;

export const draftEntry = (round: DraftRound, key: string): string => `draft:${round}:${key}`;

// ── A draft add tied to a pick (D8c of the 12/13 depth chart picks plan) ──
// The user's plan, 12/13: "at this spot they might draft this position". A tied add is an ordinary draft add whose
// key names the pick: the NFL round (1–7) and the team the pick started with ("p5t12" = round 5, ESPN id 12's).
// That pair is the pick's identity: it holds while the order moves week to week and while the pick changes hands,
// so the add follows the pick. Its round field is the pick's bucket (rounds 4–7 = Day 3), so everything that reads
// draft adds by round (D3's capital before a tie is read, D4's pairing after the draft, D6's grade) keeps working.

/** A pick's identity in the coming draft: its NFL round and the team it started with; a compensatory pick also which
 *  of that team's comp picks in the round it is (`comp`, from 1: "p5t9c2"; lib/nflCompPicks.ts). */
export interface PickRef { round: number; original: number; comp?: number }
const PICK_KEY_RE = /^p([1-7])t(\d{1,2})(?:c([1-9]))?$/;
export const pickKey = (p: PickRef): string => `p${p.round}t${p.original}${p.comp ? `c${p.comp}` : ""}`;
export function parsePickKey(key: string): PickRef | null {
  const m = PICK_KEY_RE.exec(key);
  if (!m) return null;
  const original = Number(m[2]);
  if (!isTeam(original)) return null;
  return m[3] ? { round: Number(m[1]), original, comp: Number(m[3]) } : { round: Number(m[1]), original };
}
/** The pick reference of a listed pick (its round, original team and comp number). */
export const pickRefOf = (p: PickRef): PickRef => (p.comp ? { round: p.round, original: p.original, comp: p.comp } : { round: p.round, original: p.original });
/** The draft add bucket an NFL round falls in (rounds 4–7 = Day 3). */
export const roundBucket = (round: number): DraftRound => (Math.min(Math.max(1, round), 4) as DraftRound);
/** The entry of a draft add tied to `p`. */
export const tiedEntry = (p: PickRef): string => draftEntry(roundBucket(p.round), pickKey(p));

export function parseDraft(entry: string): { round: DraftRound; key: string; pick?: PickRef } | null {
  const m = DRAFT_RE.exec(entry);
  if (!m) return null;
  const round = Number(m[1]) as DraftRound;
  const pick = parsePickKey(m[2]);
  // A key that names a pick of another bucket is an ordinary add (hand-edited or stale): never misread as tied.
  return pick && roundBucket(pick.round) === round ? { round, key: m[2], pick } : { round, key: m[2] };
}

/** Keeps only well-formed parts (a stale or hand-edited value can't break a render). */
export function cleanChart(raw: unknown): DepthChartDoc {
  const out = emptyChart();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as { rooms?: unknown; moves?: unknown };
  if (r.rooms && typeof r.rooms === "object") {
    for (const [team, rooms] of Object.entries(r.rooms as Record<string, unknown>)) {
      if (!isTeam(Number(team)) || !rooms || typeof rooms !== "object") continue;
      const kept: Partial<Record<RoomPos, string[]>> = {};
      for (const pos of ROOM_POSITIONS) {
        const list = (rooms as Record<string, unknown>)[pos];
        if (!Array.isArray(list)) continue;
        const seen = new Set<string>();
        const entries = list.filter((e): e is string => typeof e === "string" && (/^\d+$/.test(e) || DRAFT_RE.test(e)) && !seen.has(e) && !!seen.add(e));
        kept[pos] = entries;
      }
      if (Object.keys(kept).length) out.rooms[String(Number(team))] = kept;
    }
  }
  if (r.moves && typeof r.moves === "object") {
    for (const [id, m] of Object.entries(r.moves as Record<string, unknown>)) {
      if (!/^\d+$/.test(id) || !m || typeof m !== "object") continue;
      const { from, to } = m as { from?: unknown; to?: unknown };
      if ((from === null || isTeam(from)) && (to === null || isTeam(to))) out.moves[id] = { from, to };
    }
  }
  const ns = (raw as { notSkill?: unknown }).notSkill;
  if (Array.isArray(ns)) {
    const kept = [...new Set(ns.filter((k): k is string => typeof k === "string" && parsePickKey(k) != null))];
    // A pick is one call: one tied to a room as well is that room's.
    const tied = new Set(Object.values(out.rooms).flatMap((rooms) => Object.values(rooms).flat()).flatMap((e) => { const d = e ? parseDraft(e) : null; return d?.pick ? [d.key] : []; }));
    const left = kept.filter((k) => !tied.has(k));
    if (left.length) out.notSkill = left;
  }
  const tk = (raw as { teKinds?: unknown }).teKinds;
  if (tk && typeof tk === "object") {
    // Only for a draft add still in a tight end room (an add filled, removed or moved to another room has none).
    const live = teAddKeys(out);
    const kept = Object.entries(tk as Record<string, unknown>).filter((e): e is [string, TeKind] => live.has(e[0]) && isTeKind(e[1]));
    if (kept.length) out.teKinds = Object.fromEntries(kept);
  }
  return out;
}

/** The keys of every draft add in a tight end room. */
function teAddKeys(doc: DepthChartDoc): Set<string> {
  const out = new Set<string>();
  for (const rooms of Object.values(doc.rooms)) for (const e of rooms.TE ?? []) { const d = parseDraft(e); if (d) out.add(d.key); }
  return out;
}

/** The kind of tight end the draft add `entry` stands for (null = not set, or not a draft add). Read only for an add
 *  in a TE room. */
export function teKindOf(doc: DepthChartDoc, entry: string): TeKind | null {
  const d = parseDraft(entry);
  return d ? doc.teKinds?.[d.key] ?? null : null;
}

/** The doc with the add keyed `key` set to `kind` (null = none). */
function withTeKind(doc: DepthChartDoc, key: string, kind: TeKind | null): DepthChartDoc {
  if ((doc.teKinds?.[key] ?? null) === kind) return doc;
  const teKinds = { ...(doc.teKinds ?? {}) };
  if (kind) teKinds[key] = kind;
  else delete teKinds[key];
  const out: DepthChartDoc = { ...doc, teKinds };
  if (!Object.keys(teKinds).length) delete out.teKinds;
  return out;
}

/** Sets (or, with null, clears) the kind of tight end a TE draft add stands for. */
export function setTeKind(doc: DepthChartDoc, entry: string, kind: TeKind | null): DepthChartDoc {
  const d = parseDraft(entry);
  return d ? withTeKind(doc, d.key, kind) : doc;
}

/** A room without the draft add `entry` (`entries` = the room as the ladder shows it), and without its TE kind. */
export function removeDraftAdd(doc: DepthChartDoc, teamId: number, pos: RoomPos, entries: readonly string[], entry: string): DepthChartDoc {
  const d = parseDraft(entry);
  const out = setRoom(doc, teamId, pos, entries.filter((e) => e !== entry));
  return d ? withTeKind(out, d.key, null) : out;
}

// ── The ladders ────────────────────────────────────────────────────────────

/** A player as the chart reads him. */
export interface ChartPlayer {
  id: string;
  name: string;
  pos: RoomPos;
  /** His NFL team on Sleeper now (null = a free agent). */
  teamId: number | null;
  /** Sleeper's depth_chart_order (null = not on Sleeper's chart). */
  order: number | null;
  /** Sleeper's depth_chart_position (LWR / RWR / SWR at receiver); only SWR is read: the slot. */
  spot?: string | null;
  /** Last season's share of his team's snaps (PFF via the contract read), null when unknown. */
  share: number | null;
  /** Dynasty value, the last tie-break. */
  value: number;
  /** Seasons played (Sleeper's years_exp; 0 = a rookie), when known: D4 finds a drafted rookie by name with it. */
  exp?: number | null;
  /** The user's stays / goes call for the chart's season, when one can apply to him (undefined = none can:
   *  no contract row, or the calls are for another season). */
  call?: "stays" | "goes" | null;
}

/** Where a player is going, for the chart's season. */
export interface PlayerMoveState {
  leaving: boolean;
  /** Destination when leaving (null = unknown). */
  to: number | null;
  /** The move was made when he was on another team: Sleeper has moved him since, so it is done. */
  settled: boolean;
}

export function moveState(doc: DepthChartDoc, p: Pick<ChartPlayer, "id" | "teamId" | "call">): PlayerMoveState {
  const m = doc.moves[p.id];
  const settled = m != null && m.from !== p.teamId;
  const move = settled ? undefined : m;
  if (p.teamId == null) return { leaving: false, to: move?.to ?? null, settled };
  const leaving = p.call !== undefined ? p.call === "goes" : move != null;
  const to = leaving && move?.to !== p.teamId ? move?.to ?? null : null;
  return { leaving, to, settled };
}

export type LadderEntry =
  | { kind: "player"; player: ChartPlayer; /** Arriving from (a team id, or null = a free agent). */ arrivingFrom?: number | null; /** Not in his saved order: on the team since he set it. */ isNew: boolean }
  | { kind: "draft"; entry: string; round: DraftRound; /** The pick it is tied to (D8c); absent = a round-only add. */ pick?: PickRef };

export interface RoomLadder {
  teamId: number;
  pos: RoomPos;
  /** The user ordered this room (false = Sleeper's order). */
  edited: boolean;
  entries: LadderEntry[];
  /** Leaving this room, with where to. */
  leaving: { player: ChartPlayer; to: number | null }[];
}

/** Sleeper's order first, then last season's snap share, then value, then name. */
export function defaultOrder(a: ChartPlayer, b: ChartPlayer): number {
  return (a.order ?? 99) - (b.order ?? 99)
    || (b.share ?? -1) - (a.share ?? -1)
    || b.value - a.value
    || a.name.localeCompare(b.name);
}

/** Every team's ladders at once. */
export function buildLadders(doc: DepthChartDoc, players: readonly ChartPlayer[]): Map<number, Record<RoomPos, RoomLadder>> {
  const out = new Map<number, Record<RoomPos, RoomLadder>>();
  const members = new Map<string, { player: ChartPlayer; arrivingFrom?: number | null }[]>();
  const leaving = new Map<string, { player: ChartPlayer; to: number | null }[]>();
  const key = (t: number, pos: RoomPos) => `${t}:${pos}`;
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

  for (const p of players) {
    const st = moveState(doc, p);
    if (p.teamId == null) {
      if (st.to != null) push(members, key(st.to, p.pos), { player: p, arrivingFrom: null });
      continue;
    }
    if (!st.leaving) { push(members, key(p.teamId, p.pos), { player: p }); continue; }
    push(leaving, key(p.teamId, p.pos), { player: p, to: st.to });
    if (st.to != null) push(members, key(st.to, p.pos), { player: p, arrivingFrom: p.teamId });
  }

  for (const id of Object.keys(NFL_TEAMS).map(Number)) {
    const rooms = {} as Record<RoomPos, RoomLadder>;
    for (const pos of ROOM_POSITIONS) {
      const here = (members.get(key(id, pos)) ?? []).slice().sort((a, b) =>
        // Arrivals after the team's own: their Sleeper order is their old team's.
        Number(a.arrivingFrom !== undefined) - Number(b.arrivingFrom !== undefined)
        || defaultOrder(a.arrivingFrom !== undefined ? { ...a.player, order: null } : a.player, b.arrivingFrom !== undefined ? { ...b.player, order: null } : b.player));
      const saved = doc.rooms[String(id)]?.[pos];
      const entries: LadderEntry[] = [];
      if (saved) {
        const byId = new Map(here.map((m) => [m.player.id, m]));
        const used = new Set<string>();
        for (const e of saved) {
          const d = parseDraft(e);
          if (d) { entries.push({ kind: "draft", entry: e, round: d.round, ...(d.pick ? { pick: d.pick } : {}) }); continue; }
          const m = byId.get(e);
          if (m) { entries.push({ kind: "player", player: m.player, arrivingFrom: m.arrivingFrom, isNew: false }); used.add(e); }
        }
        for (const m of here) if (!used.has(m.player.id)) entries.push({ kind: "player", player: m.player, arrivingFrom: m.arrivingFrom, isNew: true });
      } else {
        const fill = pos === "WR" ? slotThird(here) : here;
        for (const m of fill) entries.push({ kind: "player", player: m.player, arrivingFrom: m.arrivingFrom, isNew: false });
      }
      rooms[pos] = {
        teamId: id, pos, edited: saved != null, entries,
        leaving: (leaving.get(key(id, pos)) ?? []).sort((a, b) => defaultOrder(a.player, b.player)),
      };
    }
    out.set(id, rooms);
  }
  return out;
}

/** The receiver room's places, in the ladder's order: three starting roles, then a backup for each (the user,
 *  12/13: "easiest for me to make sense of it if i list WR - X, WR - Z, WR - Slot", then "a backup per role SO
 *  backup X Backup Z Backup Slot ... thats how teams work"). Places past these are depth: WR7, WR8, … */
export const WR_SPOTS = ["X", "Z", "Slot", "Backup X", "Backup Z", "Backup Slot"] as const;

/** Sleeper's order for a receiver room he hasn't set, with Sleeper's slot receiver (SWR) put in the Slot place when he
 *  is among the starters, and likewise in Backup Slot among places 4–6. Sleeper's LWR / RWR don't say X or Z, so
 *  the others keep Sleeper's order: a first guess the user corrects. */
function slotThird<T extends { player: ChartPlayer; arrivingFrom?: number | null }>(list: readonly T[]): T[] {
  const out = [...list];
  for (const [from, slot] of [[0, 2], [3, 5]] as const) {
    if (out.length <= slot) break;
    const i = out.slice(from, slot + 1).findIndex((m) => m.arrivingFrom === undefined && m.player.spot === "SWR");
    if (i < 0 || from + i === slot) continue;
    const [m] = out.splice(from + i, 1);
    out.splice(slot, 0, m);
  }
  return out;
}

/** A ladder's entries as the doc stores them. */
export const entryIds = (entries: readonly LadderEntry[]): string[] =>
  entries.map((e) => (e.kind === "draft" ? e.entry : e.player.id));

/** His label in the ladder: QB1, RB2, …; receivers X, Z, Slot, Backup X, Backup Z, Backup Slot, then WR7, …
 *  (a draft add takes a place like a player). */
export const placeLabel = (pos: RoomPos, index: number) => (pos === "WR" && index < WR_SPOTS.length ? WR_SPOTS[index] : `${pos}${index + 1}`);

/** Does this place start? (QB / RB / TE 1, WR 1–3: lib/helpers/depthChart.ts.) */
export const placeStarts = (pos: RoomPos, index: number) => index < DEPTH_CHART_STARTERS[pos];

/** The heading a room's list opens before this place, if any: Backups after the starters; at receiver, Depth after
 *  the three backups. */
export function placeSection(pos: RoomPos, index: number): "Backups" | "Depth" | null {
  if (index === DEPTH_CHART_STARTERS[pos]) return "Backups";
  if (pos === "WR" && index === WR_SPOTS.length) return "Depth";
  return null;
}

// ── Edits (each returns a new doc) ─────────────────────────────────────────

export function setRoom(doc: DepthChartDoc, teamId: number, pos: RoomPos, entries: readonly string[]): DepthChartDoc {
  const team = { ...(doc.rooms[String(teamId)] ?? {}), [pos]: [...entries] };
  return { ...doc, rooms: { ...doc.rooms, [String(teamId)]: team } };
}

/** Back to Sleeper's order (and no draft adds) for one room. */
export function resetRoom(doc: DepthChartDoc, teamId: number, pos: RoomPos): DepthChartDoc {
  const team = { ...(doc.rooms[String(teamId)] ?? {}) };
  const gone = pos === "TE" ? (team.TE ?? []).flatMap((e) => { const d = parseDraft(e); return d ? [d.key] : []; }) : [];
  delete team[pos];
  const rooms = { ...doc.rooms };
  if (Object.keys(team).length) rooms[String(teamId)] = team;
  else delete rooms[String(teamId)];
  return gone.reduce((d, key) => withTeKind(d, key, null), { ...doc, rooms } as DepthChartDoc);
}

/** One entry up (delta -1) or down (+1). */
export function shift(entries: readonly string[], index: number, delta: -1 | 1): string[] {
  const j = index + delta;
  if (index < 0 || index >= entries.length || j < 0 || j >= entries.length) return [...entries];
  const out = [...entries];
  [out[index], out[j]] = [out[j], out[index]];
  return out;
}

// ── Picks (D8c) ──

/** What he called a pick: the position whose room holds its tied add (and that room's team: the pick's holder
 *  unless the pick was traded after he tied it), "none" (not a skill player), or null (no call). */
export type PickChoice = { pos: RoomPos; teamId: number } | "none" | null;

/** Is `entry` the add tied to the pick with this key? */
const tiedTo = (entry: string, key: string) => { const d = parseDraft(entry); return d?.pick != null && d.key === key; };

export function pickChoice(doc: DepthChartDoc, p: PickRef): PickChoice {
  const key = pickKey(p);
  for (const [team, rooms] of Object.entries(doc.rooms)) {
    for (const pos of ROOM_POSITIONS) {
      if (rooms[pos]?.some((e) => tiedTo(e, key))) return { pos, teamId: Number(team) };
    }
  }
  return doc.notSkill?.includes(key) ? "none" : null;
}

/** The doc with no call on the pick: its tied add out of whatever room holds it, and off the not-a-skill list. */
function clearPick(doc: DepthChartDoc, p: PickRef): DepthChartDoc {
  const key = pickKey(p);
  const isIt = (e: string) => tiedTo(e, key);
  let rooms = doc.rooms;
  for (const [team, teamRooms] of Object.entries(doc.rooms)) {
    for (const pos of ROOM_POSITIONS) {
      const list = teamRooms[pos];
      if (!list?.some(isIt)) continue;
      rooms = { ...rooms, [team]: { ...rooms[team], [pos]: list.filter((e) => !isIt(e)) } };
    }
  }
  const notSkill = doc.notSkill?.filter((k) => k !== key);
  const out: DepthChartDoc = { ...doc, rooms };
  if (notSkill?.length) out.notSkill = notSkill;
  else delete out.notSkill;
  return withTeKind(out, key, null);
}

/**
 * His call on a pick from the strip: a position puts a draft add tied to it in that room of the holder's (in the
 * place of the room's first round-only add of the pick's bucket, if it has one: the add he already made, now tied;
 * else last), "none" = not a skill player, null = no call. One call per pick: any earlier one is taken out.
 * `room` = the holder's room at `choice` as the ladder shows it (entryIds), needed when it isn't saved yet.
 * `teKind` (a TE call only): the kind of tight end; undefined = as it was (a call already in that room keeps its
 * kind, a round add it takes the place of hands its kind on), null = none.
 */
export function setPickChoice(doc: DepthChartDoc, p: PickRef, choice: RoomPos | "none" | null, room?: { teamId: number; entries: readonly string[] }, teKind?: TeKind | null): DepthChartDoc {
  const key = pickKey(p);
  // Already his call in this room: it keeps its place in his order; only a tight end's kind can change.
  if (choice && choice !== "none" && room?.entries.some((e) => tiedTo(e, key))) {
    return choice === "TE" && teKind !== undefined ? withTeKind(doc, key, teKind) : doc;
  }
  const out = clearPick(doc, p);
  if (choice === "none") return { ...out, notSkill: [...(out.notSkill ?? []), key] };
  if (choice == null || !room) return out;
  // The room as it stands once the earlier call is out.
  const entries = room.entries.filter((e) => !tiedTo(e, key));
  const bucket = roundBucket(p.round);
  const i = entries.findIndex((e) => { const d = parseDraft(e); return d != null && !d.pick && d.round === bucket; });
  const next = i >= 0 ? entries.map((e, j) => (j === i ? tiedEntry(p) : e)) : [...entries, tiedEntry(p)];
  const placed = setRoom(out, room.teamId, choice, next);
  if (choice !== "TE") return placed;
  // The round add it replaces hands its kind on, and its own key's is dropped.
  const old = i >= 0 ? parseDraft(entries[i])?.key ?? null : null;
  const kind = teKind !== undefined ? teKind : old ? placed.teKinds?.[old] ?? null : null;
  return withTeKind(old ? withTeKind(placed, old, null) : placed, key, kind);
}

/** Ties a round-only add (`entry`, in the room whose entries are `entries`) to a pick, in its place. */
export function tieAdd(doc: DepthChartDoc, teamId: number, pos: RoomPos, entries: readonly string[], entry: string, p: PickRef): DepthChartDoc {
  const key = pickKey(p);
  const out = clearPick(doc, p);
  const next = entries.filter((e) => !tiedTo(e, key)).map((e) => (e === entry ? tiedEntry(p) : e));
  const tied = setRoom(out, teamId, pos, next);
  // A tight end add keeps its kind under its new key.
  const old = parseDraft(entry)?.key ?? null;
  const kind = pos === "TE" && old ? tied.teKinds?.[old] ?? null : null;
  return withTeKind(old ? withTeKind(tied, old, null) : tied, key, kind);
}

/** Sets (or, with null, clears) where a player goes. */
export function setMove(doc: DepthChartDoc, id: string, move: ChartMove | null): DepthChartDoc {
  const moves = { ...doc.moves };
  if (move) moves[id] = move;
  else delete moves[id];
  return { ...doc, moves };
}

/** Moves whose player has changed teams since: done, so dropped on the next save. */
export function pruneSettled(doc: DepthChartDoc, teamOf: (id: string) => number | null | undefined): DepthChartDoc {
  let changed = false;
  const moves: Record<string, ChartMove> = {};
  for (const [id, m] of Object.entries(doc.moves)) {
    const now = teamOf(id);
    if (now !== undefined && now !== m.from) { changed = true; continue; }
    moves[id] = m;
  }
  return changed ? { ...doc, moves } : doc;
}

// ── Free agents to pick an arrival from (D8a of the 12/13 depth chart picks plan) ──

/** A free agent + Arrival offers: the player and the team he left (null = none known). */
export interface ChartFreeAgent {
  player: ChartPlayer;
  from: number | null;
}

const byValue = (a: ChartFreeAgent, b: ChartFreeAgent) => b.player.value - a.player.value || a.player.name.localeCompare(b.player.name);

/** His free agents (the user, 12/13: "If a player is marked going to be a free agent by me ... put them in a list so
 *  when i hit arrival i can pick from the list"): every player he has leaving with the team unknown, by his move or
 *  his Goes call with no move. A player Sleeper has since released stays his while his Goes call or his move stands
 *  (the team he left = the move's, when there is one). Not one already arriving somewhere.
 *  Best value first. */
export function markedFreeAgents(doc: DepthChartDoc, players: readonly ChartPlayer[]): ChartFreeAgent[] {
  const out: ChartFreeAgent[] = [];
  for (const p of players) {
    const m = doc.moves[p.id];
    if (p.teamId != null) {
      const st = moveState(doc, p);
      if (st.leaving && st.to == null) out.push({ player: p, from: p.teamId });
      continue;
    }
    // On no team now. A move made while he was a free agent is an arrival (it has a destination): not a free agent here.
    // A move made while he was on a team (Sleeper has released him since) was his mark that he leaves.
    if (m && m.from === null) continue;
    if (p.call === "goes" || m != null) out.push({ player: p, from: m?.from ?? null });
  }
  return out.sort(byValue);
}

/** How many of Sleeper's own free agents + Arrival lists per position (the search finds the rest). */
export const SLEEPER_FREE_AGENTS_SHOWN = 10;

/** Sleeper's real free agents (on no NFL team), not among his marks and not already arriving anywhere, with a value:
 *  listed from the day after the Super Bowl (his answer, 12/13: "the players i marked during the year and then the
 *  real free agent list after the season"). Best value first. */
export function sleeperFreeAgents(doc: DepthChartDoc, players: readonly ChartPlayer[], marked: readonly ChartFreeAgent[]): ChartFreeAgent[] {
  const his = new Set(marked.map((f) => f.player.id));
  return players
    .filter((p) => p.teamId == null && p.value > 0 && !his.has(p.id) && moveState(doc, p).to == null)
    .map((p) => ({ player: p, from: null }))
    .sort(byValue);
}

/** Teams the user has set anything on: a room ordered, a player leaving or arriving. */
export function editedTeams(doc: DepthChartDoc, ladders: Map<number, Record<RoomPos, RoomLadder>>): Set<number> {
  const out = new Set<number>(Object.keys(doc.rooms).map(Number));
  for (const [id, rooms] of ladders) {
    for (const pos of ROOM_POSITIONS) {
      const r = rooms[pos];
      if (r.leaving.length || r.entries.some((e) => e.kind === "player" && e.arrivingFrom !== undefined)) out.add(id);
    }
  }
  return out;
}

export const teamAbbr = (teamId: number | null | undefined) => (teamId != null ? NFL_TEAMS[teamId]?.abbr[0] ?? "?" : "FA");
