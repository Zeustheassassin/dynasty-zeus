// ============================================================
// The team layer's context (stage 8 of the 2026-11-29 prediction-model
// plan): what a team's own recent games can't tell it. Pure.
// ============================================================
//   weather   the game's window at the stadium (weather.ts): archive for
//             games played, forecast ≤ 7 days out, climate beyond
//   qb        the starting QB's own profile, wherever he played (the user's
//             D10: a backup "gunslinger" vs a game manager): EPA per
//             dropback, sacks, INTs, air yards per attempt, scrambles, his
//             experience; shrunk toward what QBs with little experience
//             do, so a backup's few games count for little. The team layer
//             reads it as the gap to the offense's own rating (zero for a
//             starter who's been there, large when the backup starts)
//   caller    the play-caller's tendencies (playCallers.ts), wherever he
//             called plays: neutral pass rate over expected, seconds per
//             snap, EPA per dropback; a first-time caller borrows his
//             mentor's (the coaching tree), else the league's. Read as the
//             gap to the offense's rating, plus how new the caller and the
//             head coach are to the team (week 1 under a new staff, D11)
// History before the seasons in hand comes as per-season sums (the live
// tables hold two seasons; the shipped contextHistory.json holds older ones):
// a profile = Σ earlier seasons × carry^(seasons back) + this season's
// earlier games, the same offline and live.
// ============================================================

import type { PlayerGameRow, TeamGameRow } from "../nflverse/ingest";
import type { ResolvedCaller } from "./playCallers";
import { weatherFeaturesOf, WEATHER_FEATURES, type GameWeatherInput } from "./weather";

export const CONTEXT_GROUPS = ["weather", "qb", "caller"] as const;
export type ContextGroup = (typeof CONTEXT_GROUPS)[number];

export const CONTEXT_FEATURES: Record<ContextGroup, readonly string[]> = {
  weather: WEATHER_FEATURES,
  qb: ["qb_epa_gap", "qb_sack_gap", "qb_int_gap", "qb_ay_att", "qb_scr_rate", "qb_exp", "opp_qb_epa_gap"],
  caller: ["caller_proe_gap", "caller_pace_gap", "caller_epa_gap", "caller_new", "hc_new"],
};

// ── Sums ─────────────────────────────────────────────────────

/** A QB's passing: dropbacks, EPA, attempts, sacks, INTs, air yards, scrambles, TDs. */
export const QB_SUM_KEYS = ["db", "epa", "att", "sack", "int", "ay", "scr", "td"] as const;
export type QbSums = Record<(typeof QB_SUM_KEYS)[number], number>;
/** A play-caller's: neutral pass − expected and its count, neutral seconds between snaps and its count, dropback EPA and dropbacks, games. */
export const CALLER_SUM_KEYS = ["proe", "proe_n", "pace", "pace_n", "epa", "epa_n", "games"] as const;
export type CallerSums = Record<(typeof CALLER_SUM_KEYS)[number], number>;

const zeroQb = (): QbSums => ({ db: 0, epa: 0, att: 0, sack: 0, int: 0, ay: 0, scr: 0, td: 0 });
const zeroCaller = (): CallerSums => ({ proe: 0, proe_n: 0, pace: 0, pace_n: 0, epa: 0, epa_n: 0, games: 0 });
function addInto<T extends Record<string, number>>(into: T, add: T, w = 1): void {
  for (const k of Object.keys(add) as (keyof T)[]) (into[k] as number) += w * (add[k] as number);
}

export function qbGameSums(g: Pick<PlayerGameRow, "stats" | "usage">): QbSums {
  const s = g.stats ?? {}, u = g.usage ?? {};
  const att = s.pass_att ?? 0, sack = s.pass_sack ?? 0, scr = u.rush_scramble ?? 0;
  return { db: att + sack + scr, epa: u.passing_epa ?? 0, att, sack, int: s.pass_int ?? 0, ay: u.passing_air_yards ?? 0, scr, td: s.pass_td ?? 0 };
}

export function callerGameSums(r: Pick<TeamGameRow, "pbp">): CallerSums {
  const p = r.pbp ?? {};
  return {
    proe: (p.neutral_pass ?? 0) - (p.neutral_xpass_sum ?? 0), proe_n: p.neutral_xpass_n ?? 0,
    pace: p.neutral_gap_s ?? 0, pace_n: p.neutral_gaps ?? 0, epa: p.epa_pass ?? 0, epa_n: p.pass_plays ?? 0, games: 1,
  };
}

/** Per-season sums kept for seasons the live tables no longer hold (contextHistory.json). Arrays in *_SUM_KEYS order. */
export interface ContextHistory {
  builtAt: string;
  seasons: number[];
  qb: Record<string, Record<string, number[]>>;
  caller: Record<string, Record<string, number[]>>;
}

const fromArray = <T extends Record<string, number>>(keys: readonly string[], a: readonly number[]): T =>
  Object.fromEntries(keys.map((k, i) => [k, a[i] ?? 0])) as T;
const toArray = (keys: readonly string[], s: Record<string, number>): number[] => keys.map((k) => Math.round((s[k] ?? 0) * 1000) / 1000);

// ── Parameters (shipped in teamLayer.json) ───────────────────

export interface ContextParams {
  groups: ContextGroup[];
  /** Weight of a season back (1 season back = carry, 2 = carry², …). */
  carry: number;
  /** Pseudo-dropbacks of the inexperienced-QB prior. */
  qbK: number;
  /** What QBs with under `qbPriorBelow` career dropbacks did (the prior a backup shrinks to). */
  qbPrior: { epa: number; sack: number; int: number; ay: number; scr: number; td: number };
  qbPriorBelow: number;
  /** Pseudo-plays of the league prior for a caller (each rate's own count). */
  callerK: number;
  /** Games until a new caller / head coach is half as new. */
  newHalfLife: number;
}

export const DEFAULT_CONTEXT: Omit<ContextParams, "groups" | "qbPrior"> = { carry: 0.75, qbK: 150, qbPriorBelow: 300, callerK: 200, newHalfLife: 4 };

// ── One team-game's context ──────────────────────────────────

export interface QbProfile { epa: number; sack: number; int: number; ay: number; scr: number; td: number; exp: number }
export interface CallerProfile { proe: number; pace: number; epa: number }

export interface TeamGameContext {
  weather: GameWeatherInput | null;
  qb: QbProfile | null;
  /** The QB's gsis (null = unknown). */
  qbId: string | null;
  caller: CallerProfile | null;
  callerName: string | null;
  /** 1 at a caller's / head coach's first game with the team, halving every `newHalfLife` games. */
  callerNew: number;
  hcNew: number;
}

export interface ContextGame {
  gameId: string;
  season: number;
  week: number;
  team: string;
  opponent: string;
  qb: string | null;
  headCoach: string | null;
  row: TeamGameRow | null;
}

export interface ContextInputs {
  games: readonly ContextGame[];
  /** Every player-game row in hand (QB rows are read). */
  playerRows: readonly PlayerGameRow[];
  /** Seasons older than the rows: per-season sums. */
  history: ContextHistory | null;
  caller: (season: number, week: number, team: string, headCoach: string | null) => ResolvedCaller | null;
  weather: (gameId: string) => GameWeatherInput | null;
  /** League means by season (the caller prior): neutral PROE, seconds per snap, EPA per dropback. */
  leagueOf: (season: number) => CallerProfile;
  params: Omit<ContextParams, "groups">;
}

const key = (gameId: string, team: string) => `${gameId}|${team}`;

/** Per-entity, per-season list of (week, sums) and the season totals. */
class SeasonLedger<T extends Record<string, number>> {
  private games = new Map<string, Map<number, { week: number; sums: T }[]>>();
  private totals = new Map<string, Map<number, T>>();
  constructor(private zero: () => T) {}
  add(id: string, season: number, week: number, sums: T) {
    let bySeason = this.games.get(id);
    if (!bySeason) this.games.set(id, (bySeason = new Map()));
    const list = bySeason.get(season) ?? (bySeason.set(season, []), bySeason.get(season)!);
    list.push({ week, sums });
    let tot = this.totals.get(id);
    if (!tot) this.totals.set(id, (tot = new Map()));
    const t = tot.get(season) ?? (tot.set(season, this.zero()), tot.get(season)!);
    addInto(t, sums);
  }
  /** Season totals only (history). */
  addSeason(id: string, season: number, sums: T) {
    let tot = this.totals.get(id);
    if (!tot) this.totals.set(id, (tot = new Map()));
    if (!tot.has(season)) tot.set(season, sums);
  }
  hasSeason(id: string, season: number) { return this.totals.get(id)?.has(season) ?? false; }
  /** Σ earlier seasons × carry^(back) + this season's games before `week`. */
  before(id: string, season: number, week: number, carry: number): T {
    const out = this.zero();
    for (const [s, t] of this.totals.get(id) ?? []) if (s < season) addInto(out, t, Math.pow(carry, season - s));
    for (const g of this.games.get(id)?.get(season) ?? []) if (g.week < week) addInto(out, g.sums);
    return out;
  }
}

/** The weighted-dropback cutoff the prior's "inexperienced" means are taken under, and the prior itself, from training rows. */
export function inexperiencedQbPrior(playerRows: readonly PlayerGameRow[], below: number): ContextParams["qbPrior"] {
  const rows = playerRows.filter((r) => (r.stats?.pass_att ?? 0) + (r.stats?.pass_sack ?? 0) > 0)
    .sort((a, b) => a.season - b.season || a.week - b.week);
  const career = new Map<string, number>();
  const acc = zeroQb();
  for (const r of rows) {
    const s = qbGameSums(r);
    if ((career.get(r.gsis_id) ?? 0) < below) addInto(acc, s);
    career.set(r.gsis_id, (career.get(r.gsis_id) ?? 0) + s.db);
  }
  const db = acc.db || 1, att = acc.att || 1;
  return { epa: acc.epa / db, sack: acc.sack / db, int: acc.int / att, ay: acc.ay / att, scr: acc.scr / db, td: acc.td / att };
}

/** Every team-game's context. Games are this season's and earlier; a QB / caller profile reads only games before it. */
export function teamContexts(input: ContextInputs, qbPrior: ContextParams["qbPrior"]): Map<string, TeamGameContext> {
  const { params: p } = input;
  // QB ledger: rows in hand, then history seasons not covered by them.
  const qbs = new SeasonLedger<QbSums>(zeroQb);
  for (const r of input.playerRows) {
    if ((r.stats?.pass_att ?? 0) + (r.stats?.pass_sack ?? 0) <= 0) continue;
    qbs.add(r.gsis_id, r.season, r.week, qbGameSums(r));
  }
  for (const [id, bySeason] of Object.entries(input.history?.qb ?? {})) {
    for (const [s, a] of Object.entries(bySeason)) if (!qbs.hasSeason(id, Number(s))) qbs.addSeason(id, Number(s), fromArray<QbSums>(QB_SUM_KEYS, a));
  }

  // Callers: who called each game in hand, then their ledger.
  const sorted = [...input.games].sort((a, b) => a.season - b.season || a.week - b.week);
  const callerOf = new Map<string, ResolvedCaller | null>();
  const callers = new SeasonLedger<CallerSums>(zeroCaller);
  for (const g of sorted) {
    const c = input.caller(g.season, g.week, g.team, g.headCoach);
    callerOf.set(key(g.gameId, g.team), c);
    if (c && g.row) callers.add(c.name, g.season, g.week, callerGameSums(g.row));
  }
  for (const [name, bySeason] of Object.entries(input.history?.caller ?? {})) {
    for (const [s, a] of Object.entries(bySeason)) if (!callers.hasSeason(name, Number(s))) callers.addSeason(name, Number(s), fromArray<CallerSums>(CALLER_SUM_KEYS, a));
  }

  // Tenure: games a caller / head coach has had with this team (this season and last).
  const tenure = new Map<string, { caller: number; hc: number }>();
  const byTeam = new Map<string, ContextGame[]>();
  for (const g of sorted) (byTeam.get(g.team) ?? byTeam.set(g.team, []).get(g.team)!).push(g);
  for (const [, list] of byTeam) {
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      const c = callerOf.get(key(g.gameId, g.team))?.name ?? null;
      let caller = 0, hc = 0;
      for (let j = i - 1; j >= 0; j--) {
        const e = list[j];
        if (e.season < g.season - 1) break;
        if (!e.row) continue;
        if (c && callerOf.get(key(e.gameId, e.team))?.name === c) caller++;
        if (g.headCoach && e.headCoach === g.headCoach) hc++;
      }
      tenure.set(key(g.gameId, g.team), { caller, hc });
    }
  }

  const newness = (n: number) => Math.pow(0.5, n / p.newHalfLife);
  const out = new Map<string, TeamGameContext>();
  for (const g of sorted) {
    const k = key(g.gameId, g.team);
    // QB
    let qb: QbProfile | null = null;
    if (g.qb) {
      const s = qbs.before(g.qb, g.season, g.week, p.carry);
      const kk = p.qbK, att = s.att + kk, db = s.db + kk;
      qb = {
        epa: (s.epa + kk * qbPrior.epa) / db, sack: (s.sack + kk * qbPrior.sack) / db, int: (s.int + kk * qbPrior.int) / att,
        ay: (s.ay + kk * qbPrior.ay) / att, scr: (s.scr + kk * qbPrior.scr) / db, td: (s.td + kk * qbPrior.td) / att,
        exp: Math.log1p(s.db / 100),
      };
    }
    // Caller
    const c = callerOf.get(k) ?? null;
    let caller: CallerProfile | null = null;
    if (c) {
      const league = input.leagueOf(g.season - 1);
      let s = callers.before(c.name, g.season, g.week, p.carry);
      if (s.games === 0 && c.mentor) {
        const m = callers.before(c.mentor, g.season, g.week, p.carry);
        // The mentor's tendencies at half weight.
        s = Object.fromEntries(Object.entries(m).map(([kk, v]) => [kk, v * 0.5])) as CallerSums;
      }
      const kk = p.callerK;
      caller = {
        proe: (s.proe + kk * league.proe) / (s.proe_n + kk),
        pace: (s.pace + kk * league.pace) / (s.pace_n + kk),
        epa: (s.epa + kk * league.epa) / (s.epa_n + kk),
      };
    }
    const t = tenure.get(k) ?? { caller: 0, hc: 0 };
    out.set(k, {
      weather: input.weather(g.gameId), qb, qbId: g.qb, caller, callerName: c?.name ?? null,
      callerNew: c ? newness(t.caller) : 0, hcNew: g.headCoach ? newness(t.hc) : 0,
    });
  }
  return out;
}

/** The ratings the gaps are taken against (teamLayer.ts RATED_STATS keys). */
export interface GapRatings { epa_dropback: number; sack_rate: number; int_rate: number; neutral_proe: number; neutral_sec_snap: number }

/** One team-game's context features for the groups asked (CONTEXT_FEATURES order, group by group). */
export function contextFeatures(
  groups: readonly ContextGroup[], own: TeamGameContext | undefined, opp: TeamGameContext | undefined,
  ownOff: GapRatings, oppOff: GapRatings, qbPrior: ContextParams["qbPrior"]
): number[] {
  const x: number[] = [];
  for (const group of CONTEXT_GROUPS) {
    if (!groups.includes(group)) continue;
    if (group === "weather") x.push(...weatherFeaturesOf(own?.weather));
    if (group === "qb") {
      const q = own?.qb;
      const o = opp?.qb;
      x.push(
        q ? q.epa - ownOff.epa_dropback : 0,
        q ? q.sack - ownOff.sack_rate : 0,
        q ? q.int - ownOff.int_rate : 0,
        q ? q.ay : qbPrior.ay,
        q ? q.scr : qbPrior.scr,
        q ? q.exp : 0,
        o ? o.epa - oppOff.epa_dropback : 0,
      );
    }
    if (group === "caller") {
      // The gaps count while the caller is new to the team (his own history vs the offense's, which still holds
      // his predecessor's games); once he's been there a while, the offense's rating is his.
      const c = own?.caller;
      const fresh = own?.callerNew ?? 0;
      x.push(
        c ? fresh * (c.proe - ownOff.neutral_proe) : 0,
        c ? fresh * (c.pace - ownOff.neutral_sec_snap) : 0,
        c ? fresh * (c.epa - ownOff.epa_dropback) : 0,
        fresh,
        own?.hcNew ?? 0,
      );
    }
  }
  return x;
}

export const contextFeatureNames = (groups: readonly ContextGroup[]): string[] =>
  CONTEXT_GROUPS.filter((g) => groups.includes(g)).flatMap((g) => [...CONTEXT_FEATURES[g]]);

// ── The shipped history ──────────────────────────────────────

/** Per-season sums of every QB and play-caller in the given rows (for contextHistory.json). */
export function buildContextHistory(
  playerRows: readonly PlayerGameRow[], games: readonly ContextGame[],
  caller: ContextInputs["caller"], seasons: number[]
): ContextHistory {
  const qb: ContextHistory["qb"] = {};
  const qbAcc = new Map<string, QbSums>();
  for (const r of playerRows) {
    if ((r.stats?.pass_att ?? 0) + (r.stats?.pass_sack ?? 0) <= 0) continue;
    const k = `${r.gsis_id}|${r.season}`;
    const a = qbAcc.get(k) ?? (qbAcc.set(k, zeroQb()), qbAcc.get(k)!);
    addInto(a, qbGameSums(r));
  }
  for (const [k, s] of qbAcc) {
    const [id, season] = k.split("|");
    (qb[id] ??= {})[season] = toArray(QB_SUM_KEYS, s);
  }
  const callers: ContextHistory["caller"] = {};
  const cAcc = new Map<string, CallerSums>();
  for (const g of games) {
    if (!g.row) continue;
    const c = caller(g.season, g.week, g.team, g.headCoach);
    if (!c) continue;
    const k = `${c.name}|${g.season}`;
    const a = cAcc.get(k) ?? (cAcc.set(k, zeroCaller()), cAcc.get(k)!);
    addInto(a, callerGameSums(g.row));
  }
  for (const [k, s] of cAcc) {
    const i = k.lastIndexOf("|");
    (callers[k.slice(0, i)] ??= {})[k.slice(i + 1)] = toArray(CALLER_SUM_KEYS, s);
  }
  return { builtAt: new Date().toISOString(), seasons, qb, caller: callers };
}

/** What a context group added to an offense, in words: "pass yards −18, points −1.1" (only the parts worth a mention). */
export function effectText(e: Record<string, number> | undefined): string {
  if (!e) return "";
  const sign = (x: number, d: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}`;
  const parts: string[] = [];
  if (Math.abs(e.dropbacks ?? 0) >= 1) parts.push(`dropbacks ${sign(e.dropbacks, 1)}`);
  if (Math.abs(e.designed_rushes ?? 0) >= 1) parts.push(`designed runs ${sign(e.designed_rushes, 1)}`);
  if (Math.abs(e.pass_yd ?? 0) >= 4) parts.push(`pass yards ${sign(e.pass_yd, 0)}`);
  if (Math.abs(e.rush_yd ?? 0) >= 4) parts.push(`rush yards ${sign(e.rush_yd, 0)}`);
  if (Math.abs(e.points ?? 0) >= 0.4) parts.push(`points ${sign(e.points, 1)}`);
  return parts.join(", ");
}
