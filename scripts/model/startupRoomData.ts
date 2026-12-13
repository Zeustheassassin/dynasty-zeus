// ============================================================
// Offline: the user's past dynasty startups with every board a room could
// have been drafting from on the day (startup draft plan S9, 2026-12-10).
// Read by fit-startup-room.ts. Nothing is written to the database.
// ============================================================
// The startups are the ones startup-picks-measure.ts keeps under
// .model-data/startup-picks/ (run it first: it reads the account's drafts
// from Sleeper). Only Superflex dynasty snake startups are kept here
// (Sleeper's scoring type "dynasty_2qb"): the same cache also holds the
// account's redraft drafts, which are another market.
//
// The boards, each as "the pick where this source would have a player go":
//
//   ktc     KeepTradeCut's Superflex value on the draft's first day
//           (.model-data/keeptradecut, daily since 2020).
//   fc      FantasyCalc's value that day (.model-data/fantasycalc/2026: the
//           one year FantasyCalc keeps, and only players still on its list
//           in December).
//   adp     Sleeper's Superflex dynasty ADP. Sleeper keeps one list a season
//           and stops moving it when the season starts (the 2025 list has
//           the 2025 rookies and a second-year Jayden Daniels 2nd), so it is
//           the ADP of that summer. Fair only for a startup of that season
//           held after the NFL draft; a February startup would be read
//           against a list made months after it.
//   rooms   the middle of where the user's other startups of the same
//           season, kind and size took the player within ROOMS_DAYS days and
//           on the same side of the NFL draft: an ADP of a few rooms.
//
// A kicker in a startup that takes kickers as rookie picks is "kicker N" (the
// Nth taken); where rooms take kicker N is the middle of the other kicker
// startups (startupLive.ts kickerRoom), as the app reads it.
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { nflDraftStart } from "../../lib/helpers/draftClass";
import { kickerRoom, pastKickerPickNos, type PastKickerStartup } from "../../lib/helpers/startupLive";
import type { SleeperDraftPick } from "../../lib/types";
import { MODEL_DATA } from "./history";
import { ktcDayOf, loadKtcBook, nameKey } from "./ktcData";
import { loadPriceBook } from "./priceData";

export const STARTUP_CACHE = path.join(MODEL_DATA, "startup-picks");
const SLEEPER_ADP =
  "https://api.sleeper.app/projections/nfl/{season}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE&order_by=adp_dynasty_2qb";
const PROD = "https://dynasty-zeus.vercel.app";
const DAY = 86_400_000;
export const ROOMS_DAYS = 30;
export const POSITIONS = ["QB", "RB", "WR", "TE"] as const;

export type SourceId = "ktc" | "fc" | "adp" | "rooms";
export const SOURCES: readonly SourceId[] = ["adp", "fc", "ktc", "rooms"];

export interface RoomPlayer {
  /** Sleeper id; `K<n>` for kicker N of a kicker startup. */
  id: string;
  pos: string;
  name: string;
  /** Age in years on the draft's first day (null: no birthday). */
  age: number | null;
  /** Kicker N (0 for a player). */
  kicker: number;
  /** Where each source has him go, counted among the players only (1 = first). */
  rank: Partial<Record<SourceId, number>>;
  /** The pick where the user's other kicker startups took kicker N (kickers only). */
  kickerUsual: number | null;
  /** KeepTradeCut's value on the draft's first day (a kicker pick: the site's value for a rookie pick of that round
   *  and third of the round), and LATER_DAYS on, or on the last day on file when that comes first (practice draft plan
   *  P5: what a team was worth, and what it turned into). Null: the site had no number that day; for a kicker pick
   *  `ktcLater` is always null (the site drops a class's picks once it is drafted). */
  ktc?: number | null;
  ktcLater?: number | null;
}

/** How long after a startup "what it turned into" is read. */
export const LATER_DAYS = 365;

export interface RoomPick {
  pickNo: number;
  /** The candidate taken (`K<n>` for a kicker pick); null for a pick the pool can't name (a real kicker, a defense). */
  id: string | null;
  rosterId: number;
  /** Made by the user's own roster. */
  mine: boolean;
}

export interface RoomDraft {
  draftId: string;
  leagueId: string;
  name: string;
  season: number;
  start: number;
  teams: number;
  rounds: number;
  /** Takes kickers as rookie picks. */
  kickers: boolean;
  /** Began before that year's NFL draft. */
  preDraft: boolean;
  /** Starting slots by position: QB counts the Superflex slot, the others their own slots only. */
  slots: { QB: number; RB: number; WR: number; TE: number; FLEX: number };
  picks: RoomPick[];
  /** Everything the room could take: every player a source lists or the room took, and each kicker pick. */
  pool: Map<string, RoomPlayer>;
  /** Which sources are fair for this draft. */
  has: Record<SourceId, boolean>;
  /** Other startups the `rooms` board stands on. */
  roomsFrom: number;
  /** How many days after the draft's first day `ktcLater` is read (LATER_DAYS, fewer for a startup under a year old). */
  laterDays: number;
}

interface CachedDraft {
  draft_id: string; league_id: string; season: string; start_time: number; status: string; type: string;
  metadata?: { scoring_type?: string; name?: string } | null;
  settings?: Record<string, number> | null;
  draft_order?: Record<string, number> | null;
  slot_to_roster_id?: Record<string, number> | null;
}
type Directory = Record<string, { full_name?: string; position?: string; birth_date?: string | null; years_exp?: number | null; active?: boolean; search_rank?: number | null }>;

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

async function cached<T>(file: string, url: string, refresh: boolean): Promise<T> {
  if (!refresh && fs.existsSync(file)) return readJson<T>(file);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const data = (await res.json()) as T;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
  return data;
}

/** Ranks a list best first: id → 1, 2, 3 … */
const rankOf = (ids: readonly string[]): Map<string, number> => new Map(ids.map((id, i) => [id, i + 1]));

export async function loadRoomDrafts(opts: { refresh?: boolean } = {}): Promise<{ drafts: RoomDraft[]; skipped: string[] }> {
  const refresh = !!opts.refresh;
  if (!fs.existsSync(STARTUP_CACHE)) throw new Error(`${STARTUP_CACHE} missing: run npx jiti scripts/model/startup-picks-measure.ts first`);
  const directory = (await cached<{ players: Directory }>(path.join(STARTUP_CACHE, "players.json"), `${PROD}/api/players`, refresh)).players;
  const born = (id: string): number | null => { const b = directory[id]?.birth_date; const t = b ? Date.parse(b) : NaN; return Number.isFinite(t) ? t : null; };

  // The user's Sleeper ids: the cache's own file names (drafts-<user>-<season>.json).
  const userIds = new Set(fs.readdirSync(STARTUP_CACHE).map((f) => /^drafts-(\d+)-\d+\.json$/.exec(f)?.[1]).filter(Boolean) as string[]);

  // Name and position → Sleeper id, for the two value sites that don't carry one (KeepTradeCut) or sometimes don't.
  const byName = new Map<string, string>();
  const better = (a: string, b: string) => (directory[a]?.search_rank ?? 9e9) <= (directory[b]?.search_rank ?? 9e9);
  for (const [id, p] of Object.entries(directory)) {
    if (!p.full_name || !p.position || !(POSITIONS as readonly string[]).includes(p.position)) continue;
    const key = `${nameKey(p.full_name)}|${p.position}`;
    const had = byName.get(key);
    if (!had || better(id, had)) byName.set(key, id);
  }

  const ktc = loadKtcBook();
  const ktcIds = ktc.players.map((p) => byName.get(`${nameKey(p.name)}|${p.pos}`) ?? null);
  const fcBooks = new Map<number, ReturnType<typeof loadPriceBook>>();
  const fcBook = (year: number) => {
    if (!fcBooks.has(year) && fs.existsSync(path.join(MODEL_DATA, "fantasycalc", String(year), "index.json"))) fcBooks.set(year, loadPriceBook(year));
    return fcBooks.get(year) ?? null;
  };
  const adpLists = new Map<number, Map<string, number>>();
  const adpOf = async (season: number): Promise<Map<string, number>> => {
    if (!adpLists.has(season)) {
      const rows = await cached<{ player_id?: string; stats?: { adp_dynasty_2qb?: number } }[]>(path.join(STARTUP_CACHE, `adp-${season}.json`), SLEEPER_ADP.replace("{season}", String(season)), refresh);
      const out = new Map<string, number>();
      for (const r of rows) { const a = r.stats?.adp_dynasty_2qb; if (r.player_id && typeof a === "number" && a > 0 && a < 999) out.set(String(r.player_id), a); }
      adpLists.set(season, out);
    }
    return adpLists.get(season)!;
  };

  // Every cached draft that is a Superflex dynasty snake startup with its picks whole.
  const skipped: string[] = [];
  const raw: { d: CachedDraft; picks: SleeperDraftPick[]; teams: number; rounds: number; kickers: boolean; preDraft: boolean; kickerNos: number[] }[] = [];
  for (const f of fs.readdirSync(STARTUP_CACHE)) {
    const m = /^draft-(\d+)\.json$/.exec(f);
    if (!m) continue;
    const d = readJson<CachedDraft>(path.join(STARTUP_CACHE, f));
    const picksFile = path.join(STARTUP_CACHE, `picks-${m[1]}.json`);
    const picks = fs.existsSync(picksFile) ? readJson<SleeperDraftPick[]>(picksFile) : [];
    const teams = Number(d.settings?.teams) || 0, rounds = Number(d.settings?.rounds) || 0;
    const label = `${d.metadata?.name ?? d.draft_id} (${new Date(Number(d.start_time)).toISOString().slice(0, 10)})`;
    if (d.metadata?.scoring_type !== "dynasty_2qb" || d.type !== "snake" || d.status !== "complete") { skipped.push(`${label}: ${d.metadata?.scoring_type ?? "?"} ${d.type}`); continue; }
    if (teams < 10 || teams > 12 || rounds < 20 || picks.length < 0.8 * teams * rounds) { skipped.push(`${label}: ${teams} teams, ${rounds} rounds, ${picks.length} picks`); continue; }
    const kickerNos = pastKickerPickNos(picks, teams);
    const season = Number(d.season);
    // The draft's own settings list a K slot even where the league's lineup has none, so the kickers taken decide.
    raw.push({ d, picks, teams, rounds, kickers: kickerNos.length > 0, preDraft: Number(d.start_time) < nflDraftStart(season).getTime(), kickerNos });
  }
  raw.sort((a, b) => Number(a.d.start_time) - Number(b.d.start_time));

  const drafts: RoomDraft[] = [];
  for (const r of raw) {
    const { d, picks, teams } = r;
    const season = Number(d.season), start = Number(d.start_time);
    const pool = new Map<string, RoomPlayer>();
    const add = (id: string): RoomPlayer | null => {
      const info = directory[id];
      const pos = info?.position ?? "";
      if (!(POSITIONS as readonly string[]).includes(pos)) return null;
      let p = pool.get(id);
      if (!p) {
        const b = born(id);
        pool.set(id, (p = { id, pos, name: info?.full_name ?? id, age: b != null ? (start - b) / (365.25 * DAY) : null, kicker: 0, rank: {}, kickerUsual: null }));
      }
      return p;
    };
    // Who a room of this draft could not take: in a startup of kicker picks, that year's class (the kickers stand for
    // it). A startup before the NFL draft that takes no kickers drafts the class itself, as Sleeper lists it.
    const draftable = (draftYear: number | null | undefined) => !(r.kickers && draftYear === season);

    // ktc
    const day = ktcDayOf(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth() + 1, new Date(start).getUTCDate());
    const laterDay = Math.min(day + LATER_DAYS, ktc.days - 1);
    const ktcList: { id: string; v: number; later: number }[] = [];
    ktc.players.forEach((p, i) => {
      const id = ktcIds[i];
      const v = day < ktc.days ? p.values[day] : NaN;
      if (!id || !(v > 0) || !draftable(p.draftYear)) return;
      const later = laterDay > day ? p.values[laterDay] : NaN;
      ktcList.push({ id, v, later: later > 0 ? later : 0 });
    });
    ktcList.sort((a, b) => b.v - a.v);
    const seenK = new Set<string>();
    const ktcKept = ktcList.filter((x) => (seenK.has(x.id) ? false : (seenK.add(x.id), true)));
    const ktcRank = rankOf(ktcKept.map((x) => x.id));

    // fc (the season's book; rookies of the class aren't on the list before their draft anyway)
    const book = fcBook(season);
    let fcRank = new Map<string, number>();
    if (book && start >= book.start) {
      const fd = Math.round((Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate()) - book.start) / DAY);
      const list = book.players.map((p) => ({ id: p.sleeperId ?? byName.get(`${nameKey(p.name)}|${p.pos}`) ?? null, v: fd < book.days ? p.values[fd] : NaN }))
        .filter((x): x is { id: string; v: number } => !!x.id && x.v > 0 && !(r.kickers && directory[x.id]?.years_exp === 0))
        .sort((a, b) => b.v - a.v);
      fcRank = rankOf(list.map((x) => x.id));
    }

    // adp (fair only after the NFL draft of the list's own season)
    const adpFair = !r.preDraft;
    let adpRank = new Map<string, number>();
    if (adpFair) {
      const list = [...(await adpOf(season))].sort((a, b) => a[1] - b[1]).map(([id]) => id);
      adpRank = rankOf(list);
    }

    // rooms: the other startups of the same season, kind, size and side of the NFL draft within ROOMS_DAYS.
    const others = raw.filter((o) => o !== r && Number(o.d.season) === season && o.kickers === r.kickers && o.teams === teams && o.preDraft === r.preDraft
      && Math.abs(Number(o.d.start_time) - start) <= ROOMS_DAYS * DAY);
    const seenAt = new Map<string, number[]>();
    for (const o of others) {
      let idx = 0;
      for (const p of [...o.picks].sort((a, b) => Number(a.pick_no) - Number(b.pick_no))) {
        if (!p.player_id || p.metadata?.position === "K" || p.metadata?.position === "DEF") continue;
        idx++;
        const list = seenAt.get(String(p.player_id)) ?? [];
        list.push(idx);
        seenAt.set(String(p.player_id), list);
      }
    }
    // A player some of the other rooms left undrafted counts there as one past their last pick.
    const roomsList = [...seenAt].map(([id, at]) => ({ id, at: median([...at, ...Array(others.length - at.length).fill(1 + Math.max(...others.map((o) => o.picks.length)))]) }))
      .sort((a, b) => a.at - b.at);
    const roomsRank = rankOf(roomsList.map((x) => x.id));

    for (const [src, ranks] of [["ktc", ktcRank], ["fc", fcRank], ["adp", adpRank], ["rooms", roomsRank]] as const) {
      for (const [id, rank] of ranks) { const p = add(id); if (p) p.rank[src] = rank; }
    }
    for (const x of ktcKept) { const p = pool.get(x.id); if (p) { p.ktc = x.v; p.ktcLater = laterDay > day ? x.later : null; } }

    // Kickers that stand for rookie picks: kicker N, placed where the other kicker startups took kicker N.
    const history: PastKickerStartup[] = raw.filter((o) => o !== r && o.kickers).map((o) => ({ teams: o.teams, kickerPickNos: o.kickerNos }));
    if (r.kickers) {
      r.kickerNos.forEach((_, i) => {
        const n = i + 1;
        // The site's value for the rookie pick kicker N stands for: its round, and the third of the round it falls in.
        const round = Math.ceil(n / teams), third = (n - (round - 1) * teams - 1) / teams;
        const band = third < 1 / 3 ? "early" : third < 2 / 3 ? "mid" : "late";
        const series = ktc.picks.find((x) => x.season === season && x.round === round && x.band === band);
        const v = series && day < ktc.days ? series.values[day] : NaN;
        pool.set(`K${n}`, {
          id: `K${n}`, pos: "PICK", name: `Kicker ${n}`, age: null, kicker: n, rank: {}, kickerUsual: kickerRoom(history, n, teams)?.pickNo ?? null,
          ktc: v > 0 ? v : null, ktcLater: null,
        });
      });
    }

    // The picks, and whose they were.
    const mySlots = new Set<number>();
    for (const [uid, slot] of Object.entries(d.draft_order ?? {})) if (userIds.has(uid)) mySlots.add(Number(slot));
    const myRosters = new Set<number>();
    for (const [slot, rid] of Object.entries(d.slot_to_roster_id ?? {})) if (mySlots.has(Number(slot))) myRosters.add(Number(rid));
    let k = 0;
    const made: RoomPick[] = [...picks].sort((a, b) => Number(a.pick_no) - Number(b.pick_no)).map((p) => {
      const pos = p.metadata?.position ?? "";
      let id: string | null = null;
      if (pos === "K" && r.kickers) id = `K${++k}`;
      else if (p.player_id && add(String(p.player_id))) id = String(p.player_id);
      const rosterId = Number(p.roster_id);
      return { pickNo: Number(p.pick_no), id, rosterId, mine: myRosters.has(rosterId) || userIds.has(String((p as { picked_by?: string }).picked_by ?? "")) };
    });

    const s = d.settings ?? {};
    drafts.push({
      draftId: d.draft_id, leagueId: d.league_id, name: d.metadata?.name ?? d.draft_id, season, start, teams, rounds: r.rounds, kickers: r.kickers, preDraft: r.preDraft,
      slots: {
        QB: (Number(s.slots_qb) || 0) + (Number(s.slots_super_flex) || 0), RB: Number(s.slots_rb) || 0, WR: Number(s.slots_wr) || 0, TE: Number(s.slots_te) || 0,
        FLEX: (Number(s.slots_flex) || 0) + (Number(s.slots_wr_rb) || 0) + (Number(s.slots_wr_te) || 0) + (Number(s.slots_rb_wr) || 0) + (Number(s.slots_rec_flex) || 0),
      },
      picks: made, pool,
      has: { ktc: ktcRank.size > 100, fc: fcRank.size > 100, adp: adpFair && adpRank.size > 100, rooms: others.length >= 2 },
      roomsFrom: others.length, laterDays: Math.max(0, laterDay - day),
    });
  }
  return { drafts, skipped };
}
