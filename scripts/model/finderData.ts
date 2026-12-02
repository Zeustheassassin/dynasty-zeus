// ============================================================
// Offline readers for the Trade Finder measurement (stage 19 of the
// 2026-11-30 Finder rework plan): the logged offers, every cached league
// transaction, each league as Sleeper has it today, FantasyCalc's daily
// values, and the two rebuilds everything else stands on:
//
//   • a league's rosters and pick ownership AS THEY STOOD on a past date
//     (today's state with every later transaction and draft pick undone);
//   • the market value of any player or pick on that date.
//
// All of it reads .model-data (git-ignored): fetch-finder-data.ts and
// fetch-fantasycalc-history.ts write it.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { MODEL_DATA } from "./history";
import type { LeagueMgmtRow } from "../../lib/types";

export const FINDER_DIR = path.join(MODEL_DATA, "finder");
const FC_DIR = path.join(MODEL_DATA, "fantasycalc", "2026");
export const SEASON = 2026;

const DAY = 86_400_000;
const readJsonl = <T>(file: string): T[] =>
  fs.readFileSync(path.join(FINDER_DIR, file), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);

// ── The offer log ────────────────────────────────────────────

export interface OfferPlayer { player_id: string; name: string; position: string; value: number }
export interface OfferPick { key: string; label: string; value: number }
export interface Offer {
  id: string;
  league_id: string;
  partner_roster_id: number;
  partner_name: string;
  give_players: OfferPlayer[];
  give_picks: OfferPick[];
  receive_players: OfferPlayer[];
  receive_picks: OfferPick[];
  source: string;
  initiated_by: "ME" | "THEM";
  status: string;
  attempted_at: string;
  /** When the answer was marked (null on a row inserted with its answer already set). */
  resolved_at?: string | null;
}
export const loadOffers = (): Offer[] => readJsonl<Offer>("attempts.jsonl");
/**
 * A completed trade logged afterwards with the Trade Log's "Log in Attempted Trades" button, not an offer that went
 * out and came back with a yes. Until 2026-12-01 the button wrote source FINDER and "sent by me" whoever had proposed
 * the trade (stage 23 found Sleeper naming the other owner on 41 of the 73 it could match); the telltale is an
 * accepted row with no answer date. Anything that counts accepted offers leaves these out.
 */
export const isTradeLogOffer = (o: Offer): boolean =>
  o.source === "TRADE_LOG" || (o.source === "FINDER" && o.status === "ACCEPTED" && o.initiated_by === "ME" && !o.resolved_at);

// ── League transactions ──────────────────────────────────────

export interface TxPick { season: string; round: number; roster_id: number; owner_id: number; previous_owner_id: number }
export interface Tx {
  transaction_id: string;
  type: "trade" | "waiver" | "free_agent" | "commissioner";
  leagueId: string;
  created: number;
  status_updated: number;
  adds: Record<string, number> | null;
  drops: Record<string, number> | null;
  draft_picks: TxPick[] | null;
  roster_ids: number[];
  rosterOwnerMap?: Record<string, string>;
  leagueName?: string;
  /** Sleeper user id of whoever sent the offer that was accepted. */
  creator?: string | null;
}
/** When the move took effect on rosters. */
export const txTime = (t: Tx): number => Number(t.status_updated || t.created);

export function loadTransactions(): Map<string, Tx[]> {
  const by = new Map<string, Tx[]>();
  for (const t of readJsonl<Tx>("transactions.jsonl")) {
    const id = String(t.leagueId);
    if (!by.has(id)) by.set(id, []);
    by.get(id)!.push(t);
  }
  for (const list of by.values()) list.sort((a, b) => txTime(a) - txTime(b));
  return by;
}

// ── The Management Hub ───────────────────────────────────────

/** The user's Management Hub row for each league (dues, the seasons paid, the "picks traded" box), as
 *  fetch-finder-data.ts saved them. Empty when the file isn't there. */
export function loadLeagueMgmt(): Map<string, LeagueMgmtRow> {
  const by = new Map<string, LeagueMgmtRow>();
  if (!fs.existsSync(path.join(FINDER_DIR, "league_mgmt.jsonl"))) return by;
  for (const row of readJsonl<LeagueMgmtRow & { league_id: string }>("league_mgmt.jsonl")) by.set(String(row.league_id), row);
  return by;
}

// ── Odds history ─────────────────────────────────────────────

export interface OddsRow { l: string; r: number; w: number; p: number; t: number; x: number; f: number; c: string }
export interface Odds { playoff: number; title: number; expectedWins: number; week: number }

/** Each roster's latest saved odds at or before a date (null before the history starts, 2026-07-28). */
export function loadOddsLookup(): (leagueId: string, rosterId: number, at: number) => Odds | null {
  const by = new Map<string, Array<OddsRow & { at: number }>>();
  for (const row of readJsonl<OddsRow>("simhist.jsonl")) {
    const key = `${row.l}|${row.r}`;
    if (!by.has(key)) by.set(key, []);
    by.get(key)!.push({ ...row, at: Date.parse(row.c) });
  }
  for (const list of by.values()) list.sort((a, b) => a.at - b.at);
  return (leagueId, rosterId, at) => {
    const list = by.get(`${leagueId}|${rosterId}`);
    if (!list) return null;
    let hit: (OddsRow & { at: number }) | null = null;
    for (const row of list) { if (row.at <= at) hit = row; else break; }
    return hit ? { playoff: hit.p, title: hit.t, expectedWins: hit.x, week: hit.w } : null;
  };
}

// ── Sleeper: players and leagues ─────────────────────────────

export interface DirPlayer {
  player_id: string; full_name: string; position: string; team: string | null;
  age: number | null; birth_date: string | null; years_exp: number | null;
}
export function loadPlayers(): Record<string, DirPlayer> {
  return (JSON.parse(fs.readFileSync(path.join(FINDER_DIR, "players.json"), "utf8")) as { players: Record<string, DirPlayer> }).players;
}
/** Age in whole years on a date, from the birth date (the directory's age is today's). */
export function ageAt(p: DirPlayer | undefined, at: number): number {
  if (!p) return 0;
  if (p.birth_date) {
    const born = Date.parse(p.birth_date);
    if (Number.isFinite(born)) return Math.floor((at - born) / (365.25 * DAY));
  }
  return Number(p.age ?? 0);
}

interface RawRoster { roster_id: number; owner_id: string | null; co_owners?: string[] | null; players: string[] | null; settings?: Record<string, number> }
interface RawDraft {
  draft_id: string; season: string; status: string; type: string; start_time: number | null; last_picked: number | null;
  settings?: { rounds?: number; teams?: number }; slot_to_roster_id?: Record<string, number> | null;
}
interface RawDraftPick { player_id: string; roster_id: number | null; round: number; draft_slot: number; pick_no: number }
interface RawTradedPick { season: string; round: number; roster_id: number; owner_id: number; previous_owner_id: number }
interface RawLeague {
  league_id: string; name: string; season: string; total_rosters: number; roster_positions: string[];
  settings: Record<string, number>; scoring_settings?: Record<string, number>; draft_id?: string;
}
export interface LeagueFile {
  fetchedAt: string;
  league: RawLeague;
  rosters: RawRoster[];
  users: Array<{ user_id: string; display_name: string }>;
  tradedPicks: RawTradedPick[];
  drafts: RawDraft[];
  draftPicks: Record<string, RawDraftPick[]>;
}

export interface OwnedPick { season: string; round: number; roster_id: number; owner_id: number; slot?: string }

/** One league with its history: rosters and picks as of any date this season. */
export class LeagueHistory {
  readonly id: string;
  readonly file: LeagueFile;
  readonly teams: number;
  /** Undone newest first: transactions and draft picks, as roster changes. */
  private readonly events: Array<{ at: number; adds: Array<[string, number]>; drops: Array<[string, number]>; picks: TxPick[] }> = [];
  /** The rookie draft of this season (5 rounds or fewer), if it has happened. */
  readonly rookieDraft: RawDraft | null;
  /** How many undo steps didn't match the roster they should have (a hole in the cached transactions). */
  mismatches = 0;
  undone = 0;

  constructor(file: LeagueFile, txs: readonly Tx[]) {
    this.file = file;
    this.id = String(file.league.league_id);
    this.teams = file.rosters.length;
    for (const t of txs) {
      this.events.push({
        at: txTime(t),
        adds: Object.entries(t.adds ?? {}).map(([pid, rid]) => [pid, Number(rid)]),
        drops: Object.entries(t.drops ?? {}).map(([pid, rid]) => [pid, Number(rid)]),
        picks: t.draft_picks ?? [],
      });
    }
    let rookie: RawDraft | null = null;
    for (const d of file.drafts) {
      if (String(d.season) !== String(SEASON)) continue;
      const picks = file.draftPicks[d.draft_id] ?? [];
      if (!picks.length) continue;
      const start = Number(d.start_time ?? 0), end = Number(d.last_picked ?? d.start_time ?? 0);
      const last = Math.max(1, picks.length - 1);
      for (const p of picks) {
        if (p.roster_id == null || !p.player_id) continue;
        // A slow draft runs for days: place each pick between the first and the last by its number.
        const at = start + (end - start) * ((p.pick_no - 1) / last);
        this.events.push({ at, adds: [[String(p.player_id), Number(p.roster_id)]], drops: [], picks: [] });
      }
      if ((d.settings?.rounds ?? 99) <= 6 && d.status === "complete") rookie = d;
    }
    this.rookieDraft = rookie;
    this.events.sort((a, b) => b.at - a.at);
  }

  get rookieDraftStart(): number | null { return this.rookieDraft?.start_time ? Number(this.rookieDraft.start_time) : null; }
  get rookieDraftEnd(): number | null { return this.rookieDraft?.last_picked ? Number(this.rookieDraft.last_picked) : this.rookieDraftStart; }

  /** Roster id → player ids on a date. */
  rostersAt(at: number): Map<number, Set<string>> {
    const rosters = new Map<number, Set<string>>();
    for (const r of this.file.rosters) rosters.set(Number(r.roster_id), new Set(r.players ?? []));
    for (const e of this.events) {
      if (e.at <= at) break;
      for (const [pid, rid] of e.adds) {
        this.undone++;
        if (!rosters.get(rid)?.delete(pid)) this.mismatches++;
      }
      for (const [pid, rid] of e.drops) {
        this.undone++;
        let elsewhere = false;
        for (const [other, set] of rosters) if (other !== rid && set.has(pid)) elsewhere = true;
        if (elsewhere) { this.mismatches++; continue; }
        rosters.get(rid)?.add(pid);
      }
    }
    return rosters;
  }

  /** Every pick each roster owned on a date: this season's (with its slot) before the rookie draft, and the next three seasons. */
  picksAt(at: number): OwnedPick[] {
    const rounds = Math.min(5, Number(this.file.league.settings?.draft_rounds ?? 4) || 4);
    const rosterIds = this.file.rosters.map((r) => Number(r.roster_id));
    const owner = new Map<string, OwnedPick>();
    const key = (season: string | number, round: number, orig: number) => `${season}|${round}|${orig}`;
    const drafted = this.rookieDraftStart != null;
    const futureFrom = drafted ? SEASON + 1 : SEASON;
    for (let season = futureFrom; season < futureFrom + 3; season++) {
      for (let round = 1; round <= rounds; round++) {
        for (const rid of rosterIds) owner.set(key(season, round, rid), { season: String(season), round, roster_id: rid, owner_id: rid });
      }
    }
    for (const tp of this.file.tradedPicks) {
      const hit = owner.get(key(tp.season, tp.round, tp.roster_id));
      if (hit) hit.owner_id = Number(tp.owner_id);
    }
    // This season's picks: who made each pick of the rookie draft, by the slot's original owner.
    if (this.rookieDraft) {
      const slotMap = this.rookieDraft.slot_to_roster_id ?? {};
      for (const p of this.file.draftPicks[this.rookieDraft.draft_id] ?? []) {
        const orig = Number(slotMap[String(p.draft_slot)] ?? 0);
        if (!orig || p.roster_id == null) continue;
        owner.set(key(SEASON, p.round, orig), {
          season: String(SEASON), round: p.round, roster_id: orig, owner_id: Number(p.roster_id),
          slot: `${p.round}.${String(p.draft_slot).padStart(2, "0")}`,
        });
      }
    }
    for (const e of this.events) {
      if (e.at <= at) break;
      for (const tp of e.picks) {
        const hit = owner.get(key(tp.season, tp.round, tp.roster_id));
        if (hit) hit.owner_id = Number(tp.previous_owner_id);
      }
    }
    const out: OwnedPick[] = [];
    for (const pick of owner.values()) {
      const season = Number(pick.season);
      // A pick stops existing once it has been used, and the third year out opens after the draft.
      if (season === SEASON && this.rookieDraftStart != null && at >= this.rookieDraftStart) continue;
      if (season === SEASON + 3 && (this.rookieDraftStart == null || at < this.rookieDraftStart)) continue;
      out.push(pick);
    }
    return out;
  }

  /** When any of these players changed rosters inside a window, newest first. */
  changeTimes(playerIds: ReadonlySet<string>, from: number, to: number): number[] {
    const out: number[] = [];
    for (const e of this.events) {
      if (e.at > to) continue;
      if (e.at < from) break;
      if (e.adds.some(([pid]) => playerIds.has(pid)) || e.drops.some(([pid]) => playerIds.has(pid))) out.push(e.at);
    }
    return out;
  }

  ownerName(rosterId: number): string {
    const roster = this.file.rosters.find((r) => Number(r.roster_id) === Number(rosterId));
    const user = this.file.users.find((u) => u.user_id === roster?.owner_id);
    return user?.display_name ?? `roster ${rosterId}`;
  }
  /** The roster a Sleeper user owns or co-owns here. */
  rosterOfUser(userId: string | null | undefined): number | null {
    if (!userId) return null;
    const hit = this.file.rosters.find((r) => r.owner_id === userId || (r.co_owners ?? []).includes(userId));
    return hit ? Number(hit.roster_id) : null;
  }
  ownerId(rosterId: number): string | null {
    return this.file.rosters.find((r) => Number(r.roster_id) === Number(rosterId))?.owner_id ?? null;
  }
  /** Starting spots by position, with flex spots split the usual way (the depth rule scales with these). */
  get isSuperflex(): boolean {
    const pos = this.file.league.roster_positions ?? [];
    return pos.includes("SUPER_FLEX") || pos.filter((p) => p === "QB").length >= 2;
  }
}

export function loadLeagues(): Map<string, LeagueHistory> {
  const txs = loadTransactions();
  const out = new Map<string, LeagueHistory>();
  const dir = path.join(FINDER_DIR, "leagues");
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const file = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as LeagueFile;
    if (!file.league || !file.rosters) continue;
    const id = String(file.league.league_id);
    out.set(id, new LeagueHistory(file, txs.get(id) ?? []));
  }
  return out;
}

// ── FantasyCalc: values by day ───────────────────────────────

interface FcIndexAsset { id: number; name: string; pos: string; sleeperId: string | null; value: number; redraftValue: number | null }
interface FcFile { historicalValues?: Array<{ date: string; value: number }>; impliedValues?: FcTradeRow[] }
export interface FcTradeRow { id: number; date: string; value: number; side1: string; side2: string }

const YEAR_START = Date.UTC(SEASON, 0, 1);
/** "MM/DD/YYYY" → days since January 1. */
const fcDay = (date: string): number => {
  const [m, d, y] = date.split("/").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - YEAR_START) / DAY);
};
export const dayOf = (at: number): number => Math.floor((at - YEAR_START) / DAY);
export const fcDate = (date: string): number => YEAR_START + fcDay(date) * DAY;

/** A daily series; a day without a row takes the nearest earlier one (or the first, before the series starts). */
class Series {
  private readonly days: number[] = [];
  private readonly values: number[] = [];
  constructor(rows: Array<{ date: string; value: number }>) {
    for (const r of rows) { this.days.push(fcDay(r.date)); this.values.push(r.value); }
  }
  get empty(): boolean { return this.days.length === 0; }
  get firstDay(): number { return this.days[0] ?? Infinity; }
  at(day: number): number {
    if (!this.days.length) return 0;
    let lo = 0, hi = this.days.length - 1;
    if (day <= this.days[0]) return this.values[0];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.days[mid] <= day) lo = mid; else hi = mid - 1;
    }
    return this.values[lo];
  }
}

export type PickBand = "early" | "mid" | "late";
const ROUND_NAME = ["", "1st", "2nd", "3rd", "4th"];

/** The market on a date: FantasyCalc's 12-team Superflex PPR dynasty and redraft values. Only assets on
 *  FantasyCalc's list on the day the history was saved have a series (a player who has since fallen off
 *  it reads 0 all year). */
export class Market {
  readonly assets: FcIndexAsset[];
  private readonly dynasty = new Map<string, Series>();
  private readonly redraft = new Map<string, Series>();
  private readonly byName = new Map<string, string>();
  private readonly pickSeries = new Map<string, Series>();
  /** This season's rookie picks before the draft, valued from the trades they were in (set by setRookiePickCurve). */
  private rookiePick: ((slot: number, round: number, day: number) => number) | null = null;

  constructor() {
    this.assets = (JSON.parse(fs.readFileSync(path.join(FC_DIR, "index.json"), "utf8")) as { assets: FcIndexAsset[] }).assets;
    for (const a of this.assets) {
      const file = path.join(FC_DIR, `${a.id}.json`);
      if (!fs.existsSync(file)) continue;
      const series = new Series((JSON.parse(fs.readFileSync(file, "utf8")) as FcFile).historicalValues ?? []);
      if (a.pos === "PICK") { this.pickSeries.set(a.name, series); this.byName.set(a.name, `PICK:${a.name}`); continue; }
      if (!a.sleeperId) continue;
      this.dynasty.set(String(a.sleeperId), series);
      this.byName.set(a.name, String(a.sleeperId));
      const rfile = path.join(FC_DIR, `${a.id}.redraft.json`);
      if (fs.existsSync(rfile)) {
        this.redraft.set(String(a.sleeperId), new Series((JSON.parse(fs.readFileSync(rfile, "utf8")) as FcFile).historicalValues ?? []));
      }
    }
  }

  has(playerId: string): boolean { return this.dynasty.has(String(playerId)); }
  dyn(playerId: string, at: number): number { return this.dynasty.get(String(playerId))?.at(dayOf(at)) ?? 0; }
  red(playerId: string, at: number): number { return this.redraft.get(String(playerId))?.at(dayOf(at)) ?? 0; }

  private readonly cutCache = new Map<string, number>();
  /** The value of the Nth most valuable player at a position that day (QB 32 = the last "capable" QB). */
  positionCut(position: string, rank: number, at: number): number {
    const day = dayOf(at), key = `${position}|${rank}|${day}`;
    const hit = this.cutCache.get(key);
    if (hit != null) return hit;
    const values = this.assets.filter((a) => a.pos === position && a.sleeperId)
      .map((a) => this.dynasty.get(String(a.sleeperId))?.at(day) ?? 0).sort((a, b) => b - a);
    const cut = values[Math.min(rank, values.length) - 1] ?? 0;
    this.cutCache.set(key, cut);
    return cut;
  }

  setRookiePickCurve(fn: (slot: number, round: number, day: number) => number) { this.rookiePick = fn; }

  /** A pick's value on a date. This season's picks go by slot (from the trades they were in); later seasons by
   *  round, with next season's Early / Mid / Late when a band is given. */
  pick(season: number | string, round: number, at: number, opts: { slot?: number; band?: PickBand } = {}): number {
    const day = dayOf(at);
    const s = Number(season);
    if (round > 4) return 0;
    if (s === SEASON) return this.rookiePick ? this.rookiePick(opts.slot ?? 6.5, round, day) : 0;
    const band = opts.band ? ` (${opts.band[0].toUpperCase()}${opts.band.slice(1)})` : "";
    const named = this.pickSeries.get(`${s} ${ROUND_NAME[round]}${band}`) ?? this.pickSeries.get(`${s} ${ROUND_NAME[round]}`);
    return named?.at(day) ?? 0;
  }
  pickByName(name: string, at: number): number | null {
    const series = this.pickSeries.get(name);
    return series ? series.at(dayOf(at)) : null;
  }
  /** FantasyCalc's own name for an asset → sleeper id, or "PICK:<name>". */
  idForName(name: string): string | null { return this.byName.get(name) ?? null; }

  /** Every trade in FantasyCalc's samples (up to 1,000 a player), once each. */
  *sampleTrades(): Generator<{ day: number; side1: string[]; side2: string[] }> {
    const seen = new Set<string>();
    const split = (s: string) => s.split(/,(?:<br>)?\s*/).map((x) => x.trim()).filter(Boolean);
    for (const a of this.assets) {
      if (a.pos === "PICK") continue;
      const file = path.join(FC_DIR, `${a.id}.json`);
      if (!fs.existsSync(file)) continue;
      for (const t of (JSON.parse(fs.readFileSync(file, "utf8")) as FcFile).impliedValues ?? []) {
        const s1 = split(t.side1), s2 = split(t.side2);
        const k = `${t.date}|${[s1.slice().sort().join("+"), s2.slice().sort().join("+")].sort().join("<>")}`;
        if (seen.has(k)) continue;
        seen.add(k);
        yield { day: fcDay(t.date), side1: s1, side2: s2 };
      }
    }
  }
}
