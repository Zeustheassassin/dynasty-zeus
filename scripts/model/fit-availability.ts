// ============================================================
// Offline: the availability model (stage 9 of the 2026-11-29 prediction-
// model plan) → lib/projections/models/availability.json.
// ============================================================
//   npx jiti scripts/model/fit-availability.ts [firstTest=2022] [lastTest=2025] [--no-ship]
//
// Reads .model-data/nflverse 2018–2025 (games, player_games, depth_charts,
// injuries, roster_status, ids) and the player layer's held-out projections
// (.model-data/backtest/player-layer-<S>.json, "vegas") for the usage fits.
//
// Candidates (the live run's "who might suit up", liveTeamGames): for every
// team-game after the team's first, everyone who played in one of its last
// RECENT_GAMES games (the games he missed since count as "missed") plus the
// week's chart starters (a QB only as the chart's QB1 or the last game's
// starter), on the team's roster that week as active or game-day inactive
// (Sleeper shows the rest as IR / PUP / no team, which the live run rules
// out). Label: he played (offensive snaps or any stat).
//
//   pre        P(plays) before the inactives: ridge logistic on
//              availabilityFeatures, rolling folds 2022–2025 (fit on the
//              seasons before), graded by log loss / Brier / calibration
//              against the old rules: the Simulator's (Q 75% / D 25% /
//              O 3% / else 93.5% play) and the live run's (Q plays, D / O
//              don't), and the designation alone.
//   active     P(plays | active once the inactives are out), starter / backup.
//   usage      first game back (missed 1 / 2–3 / 4+) and playing through a
//              tag (report cell) by position: real ÷ projected targets +
//              carries (QB: attempts + carries) in the held-out projections,
//              each test season's multiplier from the other seasons (leave one
//              season out), shrunk toward 1; graded by the fantasy-point miss
//              on the rows it touches.
//   unlisted   (stage 10b) the share of a listed player's line held back for
//              players the live run doesn't list: 1 − real ÷ projected
//              targets / carries / attempts over the listed players who
//              played, before and after the inactives, by position. Read from
//              .model-data/backtest/unlisted-<first>-<last>.json, which
//              availability-backtest.ts writes (so run that first; without
//              the file nothing is held back).
//   missAhead  played game g → missed game g + k hurt (on the report or IR),
//              k = 1–8, by position; age lift by band.
//   returns    out-hurt spells: P(back next game | out k games), by injury
//              group (shrunk toward all).
//   durability missed-hurt share of the two seasons before → next season's
//              weekly new-miss rate vs expected; two edges, lift per tag.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import type { InjuryRow, PlayerGameRow, GameRow } from "../../lib/nflverse/ingest";
import type { RosterStatusRow } from "../../lib/nflverse/weekly";
import {
  AGE_BANDS, ageBand, availabilityFeatures, backBucket, DURABILITY_TAGS, injuryGroup, INJURY_GROUPS, practiceCode, reportCell, reportCode,
  UNLISTED_FAMILIES, UNLISTED_PHASES, UNLISTED_POSITIONS,
  type AvailabilityInput, type AvailabilityModel, type BackBucket, type DurabilityTag, type InjuryGroup, type UnlistedFamily, type UnlistedPhase,
} from "../../lib/projections/availability";
import { depthTierIndex, tierKey, MODEL_POSITIONS, type ModelPosition } from "../../lib/projections/playerLayer";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../lib/helpers/scoring";
import {
  BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadInjuries, loadPlayerGames, loadPlayerIds, loadRosterStatus, playedGame,
  playerLayerFile, reportPosition, rollingFolds, type PlayerLayerSeasonFile,
} from "./history";
import { featureList, fitLogistic, predictLogistic, probabilityScores, type LogisticRow } from "./logisticFit";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const NO_SHIP = args.includes("--no-ship");
/** A player who played in one of his team's last this-many games is a candidate (the live run's RECENT_GAMES). */
const RECENT_GAMES = 4;
const LAMBDA = Number(args.find((a) => a.startsWith("--lambda="))?.slice("--lambda=".length) ?? 2);
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/availability.json");
/** Usage multipliers shrink toward 1 with this many projected opportunities. */
const USAGE_K = 150;
/** Return hazards by group shrink toward all with this many spells at risk. */
const RETURN_K = 25;
const RETURN_MAX = 12;
const MISS_AHEAD_MAX = 8;
/** Durability edges: share of his team's games missed hurt over the two seasons before. */
const DURABILITY_EDGES: [number, number] = [0.08, 0.2];
/** Team games over the two seasons before that a durability tag needs. */
const DURABILITY_MIN_GAMES = 8;

// ── Observations ─────────────────────────────────────────────

export interface Obs {
  season: number;
  week: number;
  team: string;
  gameId: string;
  gsis: string;
  sleeper: string | null;
  input: AvailabilityInput;
  played: 0 | 1;
  /** Roster status that week: INA = game-day inactive. */
  inactive: boolean;
  age: number | null;
}

interface TeamGame { week: number; gameId: string; kickoff: string | null }

export interface SeasonData {
  season: number;
  obs: Obs[];
  /** team → its games in order. */
  teamGames: Map<string, TeamGame[]>;
  /** `${week}|${team}` → who played (gsis → row). */
  playedBy: Map<string, Map<string, PlayerGameRow>>;
  injBy: Map<string, InjuryRow>;
  rosterBy: Map<string, RosterStatusRow>;
  posOf: Map<string, ModelPosition>;
  birth: Map<string, string>;
}

/** A Thursday kickoff (US Eastern): the report's practices are estimates. */
const thursday = (kickoff: string | null) => kickoff != null && new Date(Date.parse(kickoff) - 5 * 3600_000).getUTCDay() === 4;

const ageAt = (birth: string | undefined, kickoff: string | null, season: number) => {
  if (!birth) return null;
  const at = kickoff ? Date.parse(kickoff) : Date.parse(`${season}-10-15`);
  return (at - Date.parse(birth)) / (365.25 * 86400_000);
};

export function seasonData(season: number): SeasonData {
  const games: GameRow[] = loadGames(season);
  const pg = loadPlayerGames(season);
  const tiers = depthTierIndex(loadDepthCharts(season));
  const injBy = new Map(loadInjuries(season).map((r) => [`${r.week}|${r.gsis_id}`, r]));
  const rosterBy = new Map(loadRosterStatus(season).map((r) => [`${r.week}|${r.gsis_id}`, r]));
  const birth = new Map<string, string>();
  for (const i of loadPlayerIds(season)) if (i.birth_date) birth.set(i.gsis_id, i.birth_date);

  const teamGames = new Map<string, TeamGame[]>();
  const starterQb = new Map<string, string>();
  for (const g of games) {
    for (const [team, qb] of [[g.home_team, g.home_qb_gsis], [g.away_team, g.away_qb_gsis]] as const) {
      (teamGames.get(team) ?? teamGames.set(team, []).get(team)!).push({ week: g.week, gameId: g.game_id, kickoff: g.kickoff_at });
      if (qb) starterQb.set(`${g.week}|${team}`, qb);
    }
  }
  for (const list of teamGames.values()) list.sort((a, b) => a.week - b.week);
  const playedBy = new Map<string, Map<string, PlayerGameRow>>();
  const posOf = new Map<string, ModelPosition>();
  for (const r of pg) {
    const pos = reportPosition(r.position);
    if (!pos || !r.team) continue;
    posOf.set(r.gsis_id, pos);
    if (!playedGame(r)) continue;
    const k = `${r.week}|${r.team}`;
    (playedBy.get(k) ?? playedBy.set(k, new Map()).get(k)!).set(r.gsis_id, r);
  }
  const sleeperOf = new Map<string, string>();
  for (const r of pg) if (r.sleeper_id) sleeperOf.set(r.gsis_id, r.sleeper_id);

  const obs: Obs[] = [];
  for (const [team, list] of teamGames) {
    for (let i = 1; i < list.length; i++) {
      const g = list[i], prev = list[i - 1];
      const chart = tiers.get(tierKey(season, g.week, team));
      const cand = new Map<string, { pos: ModelPosition; starter: boolean }>();
      for (let j = i - 1; j >= Math.max(0, i - RECENT_GAMES); j--) {
        for (const [id] of playedBy.get(`${list[j].week}|${team}`) ?? []) {
          const pos = posOf.get(id);
          if (pos && pos !== "QB" && !cand.has(id)) cand.set(id, { pos, starter: chart?.get(id)?.tier === 1 });
        }
      }
      let chartQb = false;
      for (const [id, c] of chart ?? []) {
        if (c.tier !== 1) continue;
        cand.set(id, { pos: c.pos, starter: true });
        if (c.pos === "QB") chartQb = true;
      }
      const lastQb = starterQb.get(`${prev.week}|${team}`);
      if (!chartQb && lastQb) cand.set(lastQb, { pos: "QB", starter: true });

      const playedNow = playedBy.get(`${g.week}|${team}`) ?? new Map();
      for (const [id, c] of cand) {
        const r = rosterBy.get(`${g.week}|${id}`);
        if (!r || r.team !== team || (r.status !== "ACT" && r.status !== "INA")) continue;
        let missed = 0;
        for (let j = i - 1; j >= 0; j--) {
          const w = list[j].week;
          if (playedBy.get(`${w}|${team}`)?.has(id)) break;
          if (rosterBy.get(`${w}|${id}`)?.team !== team) break;
          missed++;
        }
        const inj = injBy.get(`${g.week}|${id}`);
        const last = injBy.get(`${prev.week}|${id}`);
        obs.push({
          season, week: g.week, team, gameId: g.gameId, gsis: id, sleeper: sleeperOf.get(id) ?? null,
          input: {
            pos: c.pos, starter: c.starter, report: reportCode(inj?.report_status), practice: practiceCode(inj?.practice_status),
            injury: injuryGroup(inj?.report_primary ?? inj?.practice_primary), missed, listedLastWeek: reportCode(last?.report_status) != null,
            thursday: thursday(g.kickoff),
          },
          played: playedNow.has(id) ? 1 : 0, inactive: r.status === "INA", age: ageAt(birth.get(id), g.kickoff, season),
        });
      }
    }
  }
  return { season, obs, teamGames, playedBy, injBy, rosterBy, posOf, birth };
}

// ── Rules to beat ────────────────────────────────────────────

/** The Simulator's rule before stage 9: this week's miss = max(6.5%, Q 25% / D 75% / any other tag 97%). */
const oldSimRule = (x: AvailabilityInput) => (x.report === "Questionable" ? 0.75 : x.report === "Doubtful" ? 0.25 : x.report === "Out" ? 0.03 : 0.935);
/** The live run before stage 9 (stage 6): Questionable plays, Doubtful / Out don't. */
const liveRule = (x: AvailabilityInput) => (x.report === "Doubtful" || x.report === "Out" ? 0 : 1);

const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** P(plays) by the designation alone, for the chart's starters (the players a fantasy lineup holds). */
export function designationTable(obs: readonly Obs[], keep: (o: Obs) => boolean = (o) => o.input.starter): AvailabilityModel["designation"] {
  const rate = (code: string) => {
    const rows = obs.filter((o) => o.input.report === code && keep(o));
    return rows.length ? rows.reduce((s, o) => s + o.played, 0) / rows.length : 0;
  };
  return { Questionable: rate("Questionable"), Doubtful: rate("Doubtful"), Out: rate("Out") };
}

/** The logistic's rows: Out and Doubtful read their own rates. */
const logisticRows = (obs: readonly Obs[]): LogisticRow[] =>
  obs.filter((o) => o.input.report !== "Out" && o.input.report !== "Doubtful").map((o) => ({ x: availabilityFeatures(o.input), y: o.played }));

/** How often a player with this game status played (+½ a game played, so never exactly 0). */
const statusRate = (obs: readonly Obs[], code: "Out" | "Doubtful") => {
  const rows = obs.filter((o) => o.input.report === code);
  return (rows.reduce((s, o) => s + o.played, 0) + 0.5) / (rows.length + 1);
};

export function fitPre(obs: readonly Obs[]) {
  const rows = logisticRows(obs);
  const features = featureList(rows, 25);
  const fit = fitLogistic(rows, features, LAMBDA);
  return { fit, outRate: statusRate(obs, "Out"), doubtfulRate: statusRate(obs, "Doubtful") };
}

export function preProbability(pre: ReturnType<typeof fitPre>, x: AvailabilityInput) {
  return x.report === "Out" ? pre.outRate : x.report === "Doubtful" ? pre.doubtfulRate : predictLogistic(pre.fit, availabilityFeatures(x));
}

function gradePre(test: readonly Obs[], pre: ReturnType<typeof fitPre>, table: AvailabilityModel["designation"], out: string[]) {
  const rules: [string, (x: AvailabilityInput) => number][] = [
    ["model", (x) => preProbability(pre, x)],
    ["designation alone", (x) => (x.report ? table[x.report] : 0.97)],
    ["old Simulator rule", oldSimRule],
    ["live rule (stage 6)", liveRule],
  ];
  const slices: [string, (o: Obs) => boolean][] = [
    ["every candidate", () => true],
    ["listed (report or practice)", (o) => o.input.report != null || o.input.practice != null],
    ["Questionable", (o) => o.input.report === "Questionable"],
    ["starters", (o) => o.input.starter],
  ];
  for (const [label, keep] of slices) {
    const rows = test.filter(keep);
    out.push(`  ${label} (${rows.length}, played ${pct(rows.reduce((s, o) => s + o.played, 0) / Math.max(1, rows.length))}):`);
    for (const [name, f] of rules) {
      const s = probabilityScores(rows.map((o) => ({ p: f(o.input), y: o.played })));
      const wrong = rows.filter((o) => (f(o.input) >= 0.5 ? 1 : 0) !== o.played).length;
      out.push(`    ${name.padEnd(22)} log loss ${fmt(s.logLoss)}  Brier ${fmt(s.brier, 4)}  wrong calls ${wrong} (${pct(wrong / Math.max(1, rows.length))})`);
    }
  }
  // Calibration of the model by report cell.
  const cells = new Map<string, { n: number; p: number; y: number }>();
  for (const o of test) {
    const k = reportCell(o.input.report, o.input.practice);
    const c = cells.get(k) ?? { n: 0, p: 0, y: 0 };
    c.n++; c.p += preProbability(pre, o.input); c.y += o.played;
    cells.set(k, c);
  }
  out.push("  model by report cell (n, predicted, real):");
  for (const [k, c] of [...cells].sort((a, b) => b[1].n - a[1].n)) out.push(`    ${k.padEnd(10)} ${String(c.n).padStart(6)}  ${pct(c.p / c.n).padStart(6)}  ${pct(c.y / c.n).padStart(6)}`);
}

// ── Usage when he plays ──────────────────────────────────────

const opportunity = (pos: ModelPosition, stats: Record<string, number> | undefined) =>
  !stats ? 0 : pos === "QB" ? (stats.pass_att ?? 0) + (stats.rush_att ?? 0) : (stats.rec_tgt ?? 0) + (stats.rush_att ?? 0);

export interface UsageRow { season: number; pos: ModelPosition; back: BackBucket | null; cell: string; proj: number; real: number; projFp: number; realFp: number; projStats: Record<string, number> }

export function usageRows(data: readonly SeasonData[]): UsageRow[] {
  const out: UsageRow[] = [];
  for (const d of data) {
    const file = playerLayerFile(d.season);
    if (!fs.existsSync(file)) continue;
    const proj = (JSON.parse(fs.readFileSync(file, "utf8")) as PlayerLayerSeasonFile).variants.vegas;
    for (const o of d.obs) {
      if (!o.played || !o.sleeper) continue;
      const p = proj[String(o.week)]?.[o.sleeper];
      const real = d.playedBy.get(`${o.week}|${o.team}`)?.get(o.gsis);
      if (!p || !real) continue;
      const pos = o.input.pos;
      out.push({
        season: d.season, pos, back: backBucket(o.input.missed), cell: reportCell(o.input.report, o.input.practice),
        proj: opportunity(pos, p), real: opportunity(pos, real.stats), projFp: computeLeagueFpts(p, DEFAULT_SCORING, pos),
        realFp: computeLeagueFpts(real.stats ?? {}, DEFAULT_SCORING, pos), projStats: p,
      });
    }
  }
  return out;
}

const HURT_CELLS = ["Q|DNP", "Q|LP", "Q|FP", "Q|none", "none|DNP", "none|LP"];

/** Shrunk real ÷ projected opportunities of the rows (toward 1 with USAGE_K projected). */
const usageRatio = (rows: readonly UsageRow[]) => {
  const real = rows.reduce((s, r) => s + r.real, 0), proj = rows.reduce((s, r) => s + r.proj, 0);
  return (real + USAGE_K) / (proj + USAGE_K);
};

export function usageModel(rows: readonly UsageRow[]): AvailabilityModel["usage"] {
  const usage: AvailabilityModel["usage"] = { back: {}, hurt: {} };
  for (const pos of MODEL_POSITIONS) {
    for (const b of ["1", "2-3", "4+"] as const) {
      const sel = rows.filter((r) => r.pos === pos && r.back === b);
      if (sel.length) (usage.back[b] ??= {})[pos] = round3(usageRatio(sel));
    }
    for (const cell of HURT_CELLS) {
      // Playing through a tag, his first game back aside (that's the other multiplier).
      const sel = rows.filter((r) => r.pos === pos && r.cell === cell && r.back == null);
      if (sel.length) (usage.hurt[cell] ??= {})[pos] = round3(usageRatio(sel));
    }
  }
  return usage;
}

// ── Players the live run doesn't list (stage 10b) ────────────

/** One season × phase × family × position of the live-style backtest (availability-backtest.ts): the listed players who
 *  played, their lines given they play (nothing held back) next to their real counts, and what went to players the run
 *  hadn't listed. pre / post = weeks 2 on, before / after the inactives; week1 = week 1 (before the inactives). */
export interface UnlistedCell {
  season: number; phase: UnlistedPhase; family: UnlistedFamily; pos: ModelPosition;
  projected: number; real: number; unlisted: number;
}

export const unlistedFile = (first: number, last: number) => path.join(BACKTEST_DIR, `unlisted-${first}-${last}.json`);

/** A held-back share shrinks toward 0 with this many projected targets / carries / attempts. */
const UNLISTED_K = 300;

const unlistedSums = (cells: readonly UnlistedCell[], phase: UnlistedPhase, family: UnlistedFamily, pos: ModelPosition) => {
  let projected = 0, real = 0, unlisted = 0;
  for (const c of cells) {
    if (c.phase !== phase || c.family !== family || c.pos !== pos) continue;
    projected += c.projected; real += c.real; unlisted += c.unlisted;
  }
  return { projected, real, unlisted };
};

/** The held-back shares of the cells: 1 − real ÷ projected over the listed players who played, shrunk toward 0 and
 *  never under it (a share held back for other players; listed lines that ran low are the stat lines' to fix). */
export function unlistedModel(cells: readonly UnlistedCell[]): NonNullable<AvailabilityModel["unlisted"]> {
  const out: Record<UnlistedPhase, NonNullable<AvailabilityModel["unlisted"]>["pre"]> = { pre: {}, post: {}, week1: {} };
  for (const phase of UNLISTED_PHASES) {
    for (const family of UNLISTED_FAMILIES) {
      for (const pos of UNLISTED_POSITIONS[family]) {
        const s = unlistedSums(cells, phase, family, pos);
        if (!(s.projected > 0)) continue;
        (out[phase][family] ??= {})[pos] = Math.max(0, round4(1 - (s.real + UNLISTED_K) / (s.projected + UNLISTED_K)));
      }
    }
  }
  const { week1, ...rest } = out;
  return Object.keys(week1).length ? out : rest;
}

export const UNLISTED_PHASE_LABEL: Record<UnlistedPhase, string> = { pre: "pre-inactives", post: "post-inactives", week1: "week 1" };

/** The table of what's shipped: each cell's held-back share, the share that went to unlisted players, and the share
 *  each season would have read from the others. */
export function unlistedTable(cells: readonly UnlistedCell[], out: string[]) {
  const seasons = [...new Set(cells.map((c) => c.season))].sort();
  const all = unlistedModel(cells);
  out.push(`Held back for players the live run doesn't list (1 − real ÷ projected over the listed players who played; ${seasons[0]}–${seasons[seasons.length - 1]}; pre / post = weeks 2 on):`);
  out.push(`  ${"".padEnd(22)}${"held back".padStart(10)}${"to unlisted".padStart(13)}   each season from the others (${seasons.join(" / ")})`);
  for (const phase of UNLISTED_PHASES) {
    for (const family of UNLISTED_FAMILIES) {
      for (const pos of UNLISTED_POSITIONS[family]) {
        const s = unlistedSums(cells, phase, family, pos);
        if (!(s.projected > 0)) continue;
        const loo = seasons.map((x) => unlistedModel(cells.filter((c) => c.season !== x))[phase]?.[family]?.[pos] ?? 0);
        out.push(`  ${`${UNLISTED_PHASE_LABEL[phase]} ${pos} ${family}`.padEnd(22)}${pct(all[phase]?.[family]?.[pos] ?? 0).padStart(10)}${pct(s.unlisted / Math.max(1, s.real + s.unlisted)).padStart(13)}   ${loo.map(pct).join(" / ")}`);
      }
    }
  }
}

function gradeUsage(rows: readonly UsageRow[], out: string[]) {
  const seasons = [...new Set(rows.map((r) => r.season))].sort();
  out.push("Usage when he plays (leave one season out; MAE in fantasy points on the rows a multiplier touches):");
  let before = 0, after = 0, n = 0;
  for (const s of seasons) {
    const m = usageModel(rows.filter((r) => r.season !== s));
    const test = rows.filter((r) => r.season === s);
    let b = 0, a = 0, k = 0;
    for (const r of test) {
      const back = r.back ? m.back[r.back]?.[r.pos] ?? 1 : 1;
      const hurt = r.back == null ? m.hurt[r.cell]?.[r.pos] ?? 1 : 1;
      const f = back * hurt;
      if (f === 1) continue;
      b += Math.abs(r.projFp - r.realFp);
      a += Math.abs(r.projFp * f - r.realFp);
      k++;
    }
    out.push(`  ${s}: ${k} player-games, MAE ${fmt(b / Math.max(1, k))} → ${fmt(a / Math.max(1, k))}`);
    before += b; after += a; n += k;
  }
  out.push(`  all: ${n} player-games, MAE ${fmt(before / Math.max(1, n))} → ${fmt(after / Math.max(1, n))}`);
  const all = usageModel(rows);
  for (const pos of MODEL_POSITIONS) {
    const back = (["1", "2-3", "4+"] as const).map((b) => {
      const sel = rows.filter((r) => r.pos === pos && r.back === b);
      return `${b}: ×${fmt(all.back[b]?.[pos] ?? 1)} (${sel.length})`;
    }).join(", ");
    const hurt = HURT_CELLS.map((c) => {
      const sel = rows.filter((r) => r.pos === pos && r.cell === c && r.back == null);
      return `${c} ×${fmt(all.hurt[c]?.[pos] ?? 1)} (${sel.length})`;
    }).join(", ");
    out.push(`  ${pos} first game back ${back}`);
    out.push(`  ${pos} through a tag ${hurt}`);
  }
}

// ── Missing games ahead, returns, durability ─────────────────

/** Out hurt at a team-game: didn't play, and a game status on the report or IR / PUP that week. */
function outHurt(d: SeasonData, id: string, team: string, week: number): boolean | null {
  if (d.playedBy.get(`${week}|${team}`)?.has(id)) return false;
  const r = d.rosterBy.get(`${week}|${id}`);
  if (!r || r.team !== team) return null; // left the team: not an injury question
  if (r.status === "RES") return true;
  return reportCode(d.injBy.get(`${week}|${id}`)?.report_status) != null;
}

function missAhead(data: readonly SeasonData[]) {
  const counts = new Map<string, { n: number; miss: number }>();
  const add = (k: string, miss: boolean) => {
    const c = counts.get(k) ?? { n: 0, miss: 0 };
    c.n++; if (miss) c.miss++;
    counts.set(k, c);
  };
  for (const d of data) {
    for (const [team, list] of d.teamGames) {
      for (let i = 0; i < list.length; i++) {
        for (const [id, row] of d.playedBy.get(`${list[i].week}|${team}`) ?? []) {
          const pos = d.posOf.get(id);
          if (!pos || (row.offense_snaps ?? 0) < 10) continue;
          const band = ageBand(ageAt(d.birth.get(id), list[i].kickoff, d.season));
          for (let k = 1; k <= MISS_AHEAD_MAX && i + k < list.length; k++) {
            const o = outHurt(d, id, team, list[i + k].week);
            if (o == null) break;
            add(`${pos}|${k}`, o);
            if (k === 1) add(`${pos}|age${band}`, o);
          }
        }
      }
    }
  }
  const rate = (k: string) => { const c = counts.get(k); return c && c.n ? c.miss / c.n : 0; };
  const curve = {} as Record<ModelPosition, number[]>;
  const lift = {} as Record<ModelPosition, number[]>;
  for (const pos of MODEL_POSITIONS) {
    curve[pos] = Array.from({ length: MISS_AHEAD_MAX }, (_, j) => round4(rate(`${pos}|${j + 1}`)));
    const base = rate(`${pos}|1`);
    lift[pos] = Array.from({ length: AGE_BANDS.length + 1 }, (_, b) => {
      const c = counts.get(`${pos}|age${b}`);
      // Shrunk toward 1 with 400 player-games.
      return round3(c && base > 0 ? (c.miss + 400 * base) / ((c.n + 400) * base) : 1);
    });
  }
  return { curve, lift, counts };
}

interface Spell { group: InjuryGroup; length: number; returned: boolean }

function spells(data: readonly SeasonData[]): Spell[] {
  const out: Spell[] = [];
  for (const d of data) {
    for (const [team, list] of d.teamGames) {
      for (let i = 1; i < list.length; i++) {
        for (const [id, row] of d.playedBy.get(`${list[i - 1].week}|${team}`) ?? []) {
          if ((row.offense_snaps ?? 0) < 10 || !d.posOf.get(id)) continue;
          if (outHurt(d, id, team, list[i].week) !== true) continue;
          const inj = d.injBy.get(`${list[i].week}|${id}`) ?? d.injBy.get(`${list[i - 1].week}|${id}`);
          const group = injuryGroup(inj?.report_primary ?? inj?.practice_primary) ?? "other";
          let length = 1, returned = false;
          for (let j = i + 1; j < list.length; j++) {
            const o = outHurt(d, id, team, list[j].week);
            if (o === false) { returned = true; break; }
            if (o == null) break;
            length++;
          }
          out.push({ group, length, returned });
        }
      }
    }
  }
  return out;
}

function returnHazards(list: readonly Spell[]): AvailabilityModel["returnHazard"] {
  const hazard = (sel: readonly Spell[]) => {
    const h: { atRisk: number; back: number }[] = [];
    for (let k = 1; k <= RETURN_MAX; k++) {
      // At risk after k games out: spells at least k long that saw game k + 1 (returned at k + 1, or longer).
      const atRisk = sel.filter((s) => s.length > k || (s.length === k && s.returned)).length;
      const back = sel.filter((s) => s.length === k && s.returned).length;
      h.push({ atRisk, back });
    }
    return h;
  };
  const all = hazard(list);
  const allRate = all.map((x) => (x.atRisk ? x.back / x.atRisk : 0));
  const out: AvailabilityModel["returnHazard"] = { all: allRate.map(round4) };
  for (const g of INJURY_GROUPS) {
    const sel = list.filter((s) => s.group === g);
    if (sel.length < 20) continue;
    out[g] = hazard(sel).map((x, k) => round4((x.back + RETURN_K * allRate[k]) / (x.atRisk + RETURN_K)));
  }
  return out;
}

/** Per player-season (`${season}|${gsis}`): his team's games he played or missed hurt, and the ones missed hurt. */
export function hurtHistory(data: readonly SeasonData[]): Map<string, { games: number; hurt: number }> {
  const history = new Map<string, { games: number; hurt: number }>();
  for (const d of data) {
    for (const [team, list] of d.teamGames) {
      for (const g of list) {
        for (const [id] of d.playedBy.get(`${g.week}|${team}`) ?? []) {
          const k = `${d.season}|${id}`;
          const h = history.get(k) ?? { games: 0, hurt: 0 };
          h.games++;
          history.set(k, h);
        }
      }
    }
    for (const r of d.rosterBy.values()) {
      const team = r.team;
      if (!team || !d.teamGames.get(team)?.some((g) => g.week === r.week)) continue;
      if (outHurt(d, r.gsis_id, team, r.week) !== true) continue;
      const k = `${d.season}|${r.gsis_id}`;
      const h = history.get(k) ?? { games: 0, hurt: 0 };
      h.games++; h.hurt++;
      history.set(k, h);
    }
  }
  return history;
}

/** His tag for `season`: the two seasons before it (null under DURABILITY_MIN_GAMES team games). */
export function durabilityTagFrom(history: ReadonlyMap<string, { games: number; hurt: number }>, season: number, id: string): DurabilityTag | null {
  let games = 0, hurt = 0;
  for (const s of [season - 1, season - 2]) { const h = history.get(`${s}|${id}`); if (h) { games += h.games; hurt += h.hurt; } }
  if (games < DURABILITY_MIN_GAMES) return null;
  const share = hurt / games;
  return share >= DURABILITY_EDGES[1] ? "often" : share >= DURABILITY_EDGES[0] ? "some" : "durable";
}

function durability(data: readonly SeasonData[], ahead: ReturnType<typeof missAhead>, out: string[]): AvailabilityModel["durability"] {
  const bySeason = new Map(data.map((d) => [d.season, d]));
  const history = hurtHistory(data);
  const tagOf = (season: number, id: string) => durabilityTagFrom(history, season, id);
  const obs = new Map<DurabilityTag, { n: number; miss: number; exp: number }>();
  for (const d of data) {
    if (!bySeason.has(d.season - 2)) continue;
    for (const [team, list] of d.teamGames) {
      for (let i = 0; i + 1 < list.length; i++) {
        for (const [id, row] of d.playedBy.get(`${list[i].week}|${team}`) ?? []) {
          const pos = d.posOf.get(id);
          if (!pos || (row.offense_snaps ?? 0) < 10) continue;
          const tag = tagOf(d.season, id);
          if (!tag) continue;
          const o = outHurt(d, id, team, list[i + 1].week);
          if (o == null) continue;
          const band = ageBand(ageAt(d.birth.get(id), list[i].kickoff, d.season));
          const exp = ahead.curve[pos][0] * ahead.lift[pos][band];
          const c = obs.get(tag) ?? { n: 0, miss: 0, exp: 0 };
          c.n++; c.exp += exp; if (o) c.miss++;
          obs.set(tag, c);
        }
      }
    }
  }
  const lift = {} as Record<DurabilityTag, number>;
  out.push(`Durability (missed hurt over the two seasons before: < ${pct(DURABILITY_EDGES[0])} durable, < ${pct(DURABILITY_EDGES[1])} some, else often):`);
  for (const tag of DURABILITY_TAGS) {
    const c = obs.get(tag) ?? { n: 0, miss: 0, exp: 0 };
    // Shrunk toward 1 with 30 expected misses.
    lift[tag] = round3((c.miss + 30) / (c.exp + 30));
    out.push(`  ${tag.padEnd(8)} ${String(c.n).padStart(6)} player-games, next game missed hurt ${pct(c.miss / Math.max(1, c.n))} vs expected ${pct(c.exp / Math.max(1, c.n))} → ×${fmt(lift[tag])}`);
  }
  return { edges: DURABILITY_EDGES, lift };
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
const round4 = (x: number) => Math.round(x * 10000) / 10000;

// ── Main ─────────────────────────────────────────────────────

/** P(plays | active once the inactives are out): the same features on the active rows of seasons that mark inactives. */
export function fitPost(all: readonly Obs[]) {
  const rows: LogisticRow[] = marksInactives(all).filter((o) => !o.inactive).map((o) => ({ x: availabilityFeatures(o.input), y: o.played }));
  return fitLogistic(rows, featureList(rows, 25), LAMBDA);
}

/** Seasons whose weekly rosters mark the game-day inactives (2018's don't: every inactive reads as active). */
const marksInactives = (obs: readonly Obs[]) => {
  const seasons = new Set(obs.filter((o) => o.inactive).map((o) => o.season));
  return obs.filter((o) => seasons.has(o.season));
};

export function activeRates(all: readonly Obs[]): AvailabilityModel["active"] {
  const obs = marksInactives(all);
  const rate = (starter: boolean) => {
    const rows = obs.filter((o) => !o.inactive && o.input.starter === starter);
    return round4((rows.reduce((s, o) => s + o.played, 0) + 1) / (rows.length + 1));
  };
  return { starter: rate(true), backup: rate(false) };
}

async function main() {
  const t0 = Date.now();
  const data: SeasonData[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) data.push(seasonData(s));
  const all = data.flatMap((d) => d.obs);
  const out: string[] = [`Availability ${firstTest}–${lastTest} (fit on the seasons before each; λ ${LAMBDA}) · ${all.length} candidate player-games ${HISTORY_FROM}–${lastTest} · ${((Date.now() - t0) / 1000).toFixed(1)} s`];
  const inactiveCheck = all.filter((o) => o.inactive);
  out.push(`Game-day inactive (roster INA): ${inactiveCheck.length}, played ${pct(inactiveCheck.reduce((s, o) => s + o.played, 0) / Math.max(1, inactiveCheck.length))}`);

  for (const fold of rollingFolds(firstTest, lastTest)) {
    const train = all.filter((o) => fold.train.includes(o.season));
    const test = all.filter((o) => o.season === fold.test);
    const pre = fitPre(train);
    out.push("", `${fold.test} (fit on ${fold.train[0]}–${fold.train[fold.train.length - 1]}, ${pre.fit.features.length} features, ${pre.fit.iterations} Newton steps):`);
    gradePre(test, pre, designationTable(train), out);
    const act = activeRates(train);
    const actTest = test.filter((o) => !o.inactive);
    const post = fitPost(train);
    const postScores = probabilityScores(actTest.map((o) => ({ p: predictLogistic(post, availabilityFeatures(o.input)), y: o.played })));
    const flatScores = probabilityScores(actTest.map((o) => ({ p: o.input.starter ? act.starter : act.backup, y: o.played })));
    out.push(`  after the inactives (${actTest.length} active): post fit log loss ${fmt(postScores.logLoss)} Brier ${fmt(postScores.brier, 4)} vs the active rates ${fmt(flatScores.logLoss)} / ${fmt(flatScores.brier, 4)}`);
    out.push(`  after the inactives: active starters play ${pct(actTest.filter((o) => o.input.starter).reduce((s, o) => s + o.played, 0) / Math.max(1, actTest.filter((o) => o.input.starter).length))} (fit ${pct(act.starter)}), backups ${pct(actTest.filter((o) => !o.input.starter).reduce((s, o) => s + o.played, 0) / Math.max(1, actTest.filter((o) => !o.input.starter).length))} (fit ${pct(act.backup)})`);
  }

  out.push("");
  const usage = usageRows(data);
  gradeUsage(usage, out);

  out.push("");
  const unlistedPath = unlistedFile(firstTest, lastTest);
  const unlistedCells = fs.existsSync(unlistedPath) ? (JSON.parse(fs.readFileSync(unlistedPath, "utf8")) as { cells: UnlistedCell[] }).cells : null;
  if (unlistedCells) unlistedTable(unlistedCells, out);
  else out.push(`No ${path.basename(unlistedPath)} (run availability-backtest.ts first): shipping with nothing held back for unlisted players`);

  const ahead = missAhead(data);
  out.push("", "Missed hurt k games after playing (k = 1…8):");
  for (const pos of MODEL_POSITIONS) out.push(`  ${pos} ${ahead.curve[pos].map((x) => pct(x)).join(" ")} · age lift (≤24 / 25–27 / 28–30 / 31+) ${ahead.lift[pos].map((x) => fmt(x, 2)).join(" ")}`);
  const sp = spells(data);
  const returns = returnHazards(sp);
  out.push("", `Out-hurt spells: ${sp.length} (${sp.filter((s) => s.returned).length} ended with a return in-season)`, "P(back next game | out k games), k = 1…6:");
  for (const [g, h] of Object.entries(returns)) out.push(`  ${g.padEnd(11)} ${h!.slice(0, 6).map((x) => pct(x)).join(" ")}  (${g === "all" ? sp.length : sp.filter((s) => s.group === g).length} spells)`);
  out.push("");
  const dur = durability(data, ahead, out);

  const shipped = fitPre(all);
  const model: AvailabilityModel = {
    builtAt: new Date().toISOString(),
    trainedOn: data.map((d) => d.season),
    pre: { intercept: round4(shipped.fit.intercept), features: shipped.fit.features, coef: shipped.fit.coef.map(round4) },
    outRate: round4(shipped.outRate),
    doubtfulRate: round4(shipped.doubtfulRate),
    active: activeRates(all),
    post: (() => { const f = fitPost(all); return { intercept: round4(f.intercept), features: f.features, coef: f.coef.map(round4) }; })(),
    usage: usageModel(usage),
    designation: Object.fromEntries(Object.entries(designationTable(all)).map(([k, v]) => [k, round4(v)])) as AvailabilityModel["designation"],
    missAhead: ahead.curve,
    ageLift: ahead.lift,
    returnHazard: returns,
    durability: dur,
    ...(unlistedCells ? { unlisted: unlistedModel(unlistedCells) } : {}),
  };
  out.push("", `Shipped (fit on ${model.trainedOn[0]}–${model.trainedOn[model.trainedOn.length - 1]}): designation alone Q ${pct(model.designation.Questionable)} / D ${pct(model.designation.Doubtful)} / O ${pct(model.designation.Out)} play; active starters ${pct(model.active.starter)}, backups ${pct(model.active.backup)}; Out on the report ${pct(model.outRate)}, Doubtful ${pct(model.doubtfulRate)}`);
  const everyone = designationTable(all, () => true);
  out.push(`  (every candidate: Q ${pct(everyone.Questionable)} / D ${pct(everyone.Doubtful)} / O ${pct(everyone.Out)})`);
  out.push(`  intercept ${fmt(model.pre.intercept)}; ${model.pre.features.map((f, k) => `${f} ${fmt(model.pre.coef[k], 2)}`).join(", ")}`);

  const text = out.join("\n");
  console.log(text);
  fs.writeFileSync(path.join(BACKTEST_DIR, `availability-${firstTest}-${lastTest}.md`), "```\n" + text + "\n```\n");
  if (NO_SHIP) return;
  fs.writeFileSync(MODEL_FILE, JSON.stringify(model) + "\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)} (${(fs.statSync(MODEL_FILE).size / 1024).toFixed(1)} KB) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

// Run only as the script (availability-backtest.ts imports the fit functions).
if (/fit-availability.ts$/.test(process.argv[1] ?? "")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
