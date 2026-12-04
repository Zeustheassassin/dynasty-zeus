// ============================================================
// Availability (stage 9 of the 2026-11-29 prediction-model plan): will he
// play, and how much of his usual role does he get when he does. Pure; the
// fitted numbers come from scripts/model/fit-availability.ts (2018–2025
// nflverse injury reports + weekly roster status + who played), shipped as
// models/availability.json.
// ============================================================
// playProbability   P(plays) before the inactives: a logistic on the final
//                   injury report (Questionable or none), the last practice
//                   (DNP / limited / full), the injury type, his position,
//                   starter or not, the games he just missed and whether he
//                   was listed the week before. Out and Doubtful on the
//                   report read their own fitted rates (~0.1% / ~1%: a
//                   ridge would pull a coefficient that big toward 0); once
//                   the inactives are out, inactive = 0 and active = the
//                   fitted active rate.
// usageFactor       × his target / carry share when he plays: the first game
//                   back after missing games, and playing through a
//                   Questionable tag by practice (fitted on the held-out
//                   backtest projections: real ÷ projected usage).
// designationPlay   the designation alone (no practice, no history): what the
//                   Simulator and Gameday read in the browser, replacing the
//                   old 25 / 75 / 97% misses and Gameday's 20%.
// weeklyMissRate    a player expected to play: his chance of missing a game
//                   k weeks ahead (new injuries), by position and age band.
// returnChance      a player out now: his chance of being back within k
//                   games, by injury type and how long he's been out (the
//                   "no return date" case).
// durability        games missed to injury over the last two seasons → a
//                   light tag and its fitted lift on his weekly miss rate.
// ============================================================

import type { ModelPosition } from "./playerLayer";

// ── Inputs ───────────────────────────────────────────────────

export type ReportCode = "Out" | "Doubtful" | "Questionable";
export type PracticeCode = "DNP" | "LP" | "FP";

/** nflverse's report_status → a code (Note / blank = none). */
export function reportCode(status: string | null | undefined): ReportCode | null {
  const s = (status ?? "").trim().toLowerCase();
  if (s === "out" || s === "o") return "Out";
  if (s === "doubtful" || s === "d") return "Doubtful";
  if (s === "questionable" || s === "q") return "Questionable";
  return null;
}

/** nflverse's practice_status ("Full Participation in Practice" …) → a code. */
export function practiceCode(status: string | null | undefined): PracticeCode | null {
  const s = (status ?? "").trim().toLowerCase();
  if (s.startsWith("full")) return "FP";
  if (s.startsWith("limited")) return "LP";
  if (s.startsWith("did not") || s === "dnp" || s === "out") return "DNP";
  return null;
}

export const INJURY_GROUPS = [
  "hamstring", "ankle", "knee", "foot", "concussion", "illness", "rest", "personal", "back", "shoulder", "hip_groin", "calf_quad",
  "chest_ribs", "hand", "achilles", "other",
] as const;
export type InjuryGroup = (typeof INJURY_GROUPS)[number];

const GROUP_RULES: [RegExp, InjuryGroup][] = [
  [/rest|load management|resting/, "rest"],
  [/personal|travel|team decision|coach|suspension|not injury related/, "personal"],
  [/hamstring/, "hamstring"],
  [/achilles/, "achilles"],
  [/ankle/, "ankle"],
  [/knee|acl|mcl|pcl|meniscus|patella|tibia|fibula|lower leg|shin/, "knee"],
  [/foot|feet|toe|heel|lisfranc|plantar/, "foot"],
  [/concussion|head/, "concussion"],
  [/illness|ill\b|flu|covid|sick|kidney|heat|cramp|throat|headache/, "illness"],
  [/back|neck|stinger/, "back"],
  [/shoulder|collarbone|clavicle|sternoclavicular|ac joint|pectoral|elbow|biceps|tricep|arm/, "shoulder"],
  [/hip|groin|glute|pelvis|abdomen|oblique|core|hernia/, "hip_groin"],
  [/calf|quad|thigh/, "calf_quad"],
  [/chest|rib|lung/, "chest_ribs"],
  [/hand|wrist|thumb|finger|forearm/, "hand"],
];

/** A report's injury text ("Right Hamstring", "Not Injury Related - Resting Player") → its group (null = none given). */
export function injuryGroup(text: string | null | undefined): InjuryGroup | null {
  const s = (text ?? "").trim().toLowerCase();
  if (!s) return null;
  for (const [re, g] of GROUP_RULES) if (re.test(s)) return g;
  return "other";
}

export interface AvailabilityInput {
  pos: ModelPosition;
  /** Depth tier 1 (a starter on the week's chart). Always true for a QB: the fit's QB rows are the QB who starts, so
   *  the `backup` terms are the other positions' (the live run reads a fill-in QB as the starter he is). */
  starter: boolean;
  /** The final game status on the week's injury report. */
  report: ReportCode | null;
  /** The last practice of the week (null = not on the practice report). */
  practice: PracticeCode | null;
  injury: InjuryGroup | null;
  /** His team's games in a row he missed just before this one (0 = played its last game). */
  missed: number;
  /** On last week's report with a game status. */
  listedLastWeek: boolean;
  /** A Thursday game (the report's practices are estimates). */
  thursday?: boolean;
}

// ── Features ─────────────────────────────────────────────────

/** The report + practice cell: Q|LP, none|DNP, D (any practice), … ("none|none" = not listed: the intercept). */
export function reportCell(report: ReportCode | null, practice: PracticeCode | null): string {
  if (report === "Doubtful") return "D";
  if (report === "Out") return "O";
  return `${report === "Questionable" ? "Q" : "none"}|${practice ?? "none"}`;
}

const AFFECTED_GROUPS: readonly InjuryGroup[] = ["hamstring", "ankle", "knee", "foot", "concussion", "illness", "rest", "personal", "back", "shoulder", "hip_groin", "calf_quad", "achilles"];

/** Named features (a value of 1 unless noted); the fit picks which it uses. */
export function availabilityFeatures(x: AvailabilityInput): Record<string, number> {
  const f: Record<string, number> = {};
  const cell = reportCell(x.report, x.practice);
  if (cell !== "none|none") f[`cell:${cell}`] = 1;
  const q = x.report === "Questionable";
  const listed = x.report != null || x.practice != null;
  if (x.pos !== "QB") f[`pos:${x.pos}`] = 1;
  if (q) f[`Q*pos:${x.pos}`] = 1;
  if (!x.starter) {
    f.backup = 1;
    if (!listed) f["backup*healthy"] = 1;
  }
  if (q && x.starter) f["Q*starter"] = 1;
  if (x.missed >= 1) {
    f[x.missed >= 2 ? "missed2+" : "missed1"] = 1;
    if (q) f["Q*missed"] = 1;
    if (!listed) f["missed*unlisted"] = 1;
  }
  if (x.listedLastWeek && q) f["Q*listedLast"] = 1;
  if (x.thursday && q) f["Q*thursday"] = 1;
  if (listed && x.report !== "Doubtful" && x.report !== "Out" && x.injury && AFFECTED_GROUPS.includes(x.injury)) f[`${q ? "Q" : "list"}*inj:${x.injury}`] = 1;
  return f;
}

// ── The model ────────────────────────────────────────────────

export const AGE_BANDS = [24, 27, 30] as const; // ≤ 24, 25–27, 28–30, 31+
export const ageBand = (age: number | null | undefined): number => {
  if (age == null || !Number.isFinite(age)) return 1;
  const i = AGE_BANDS.findIndex((edge) => age <= edge);
  return i < 0 ? AGE_BANDS.length : i;
};

export type BackBucket = "1" | "2-3" | "4+";
export const backBucket = (missed: number): BackBucket | null => (missed <= 0 ? null : missed === 1 ? "1" : missed <= 3 ? "2-3" : "4+");
export const DURABILITY_TAGS = ["durable", "some", "often"] as const;
export type DurabilityTag = (typeof DURABILITY_TAGS)[number];

export interface AvailabilityModel {
  builtAt: string;
  trainedOn: number[];
  /** P(plays) before the inactives: logistic on availabilityFeatures (+ intercept). */
  pre: { intercept: number; features: string[]; coef: number[] };
  /** Out on the final report: P(plays). */
  outRate: number;
  /** Doubtful on the final report: P(plays). */
  doubtfulRate: number;
  /** Active once the inactives are out: P(plays) (an active player can still sit: a backup who gets no snap). */
  active: { starter: number; backup: number };
  /** P(plays | active once the inactives are out): logistic on availabilityFeatures (a backup back from a healthy
   *  scratch is active but often gets no snap). Absent = the active rates. */
  post?: { intercept: number; features: string[]; coef: number[] };
  /** × his usage share when he plays. `hurt` by report cell (Q|DNP, Q|LP, Q|FP, none|LP, none|DNP). */
  usage: { back: Partial<Record<BackBucket, Partial<Record<ModelPosition, number>>>>; hurt: Partial<Record<string, Partial<Record<ModelPosition, number>>>> };
  /** P(plays) by the designation alone (Sleeper's tag), for the browser. */
  designation: { Questionable: number; Doubtful: number; Out: number };
  /** Played his last game, not on the report: P(misses the game k weeks ahead), k = 1… by position, × the age band's lift. */
  missAhead: Record<ModelPosition, number[]>;
  ageLift: Record<ModelPosition, number[]>;
  /** Out now (k games so far): P(back for the next game) by injury group, k = 1…; "all" when the group is thin. */
  returnHazard: Partial<Record<InjuryGroup | "all", number[]>>;
  /** Games missed to injury over the last two seasons (share of his team's games) → tag and × on missAhead. */
  durability: { edges: [number, number]; lift: Record<DurabilityTag, number> };
  /** Stage 10b: the part of a listed player's line held back for players the live run doesn't list (heldBackFor),
   *  before and after the inactives, and in week 1 (the list starts from last season's final game and the chart's
   *  starters, so rookies and signings are off it). Absent = nothing held back. */
  unlisted?: { pre: UnlistedShares; post: UnlistedShares; week1?: UnlistedShares };
}

// ── Players the live run doesn't list (stage 10b) ────────────

/** What a held-back share scales: his receiving line, his rushing line, a QB's passing line. */
export const UNLISTED_FAMILIES = ["tgt", "carry", "pass"] as const;
export type UnlistedFamily = (typeof UNLISTED_FAMILIES)[number];
/** The positions each family is fitted for. */
export const UNLISTED_POSITIONS: Readonly<Record<UnlistedFamily, readonly ModelPosition[]>> = {
  tgt: ["RB", "WR", "TE"], carry: ["QB", "RB", "WR"], pass: ["QB"],
};
export const UNLISTED_STATS: Readonly<Record<UnlistedFamily, readonly string[]>> = {
  tgt: ["rec_tgt", "rec", "rec_yd", "rec_td", "rec_fd", "rec_2pt"],
  carry: ["rush_att", "rush_yd", "rush_td", "rush_fd", "rush_2pt"],
  pass: ["pass_att", "pass_cmp", "pass_inc", "pass_yd", "pass_td", "pass_int", "pass_sack", "pass_fd", "pass_2pt"],
};
/** The count each family is measured on. */
export const UNLISTED_COUNT: Readonly<Record<UnlistedFamily, string>> = { tgt: "rec_tgt", carry: "rush_att", pass: "pass_att" };

/**
 * Family → position → the share held back (0.04 = his line × 0.96). The live run splits a team's targets and
 * carries among the players it lists, but every week some go to players it didn't (a back off injured reserve, a
 * practice-squad call-up, a signing, a backup QB after an injury or in a blowout), so the listed players' lines
 * given they play ran high. Fitted on the held-out live-style backtest (availability-backtest.ts): 1 − real ÷
 * projected over the listed players who played, never under 0.
 */
export type UnlistedShares = Partial<Record<UnlistedFamily, Partial<Record<ModelPosition, number>>>>;

export type UnlistedPhase = "pre" | "post" | "week1";
export const UNLISTED_PHASES: readonly UnlistedPhase[] = ["pre", "post", "week1"];

/** Which shares a line reads: week 1's when the model has them, else before / after his team's inactives. */
export const unlistedPhase = (model: Pick<AvailabilityModel, "unlisted"> | null | undefined, when: { post: boolean; week?: number }): UnlistedPhase =>
  when.week === 1 && model?.unlisted?.week1 ? "week1" : when.post ? "post" : "pre";

/** One player's held-back shares (0 where none is fitted). `post`: his team's inactives are out. */
export function heldBackFor(
  model: Pick<AvailabilityModel, "unlisted"> | null | undefined, when: { post: boolean; week?: number }, pos: ModelPosition
): Record<UnlistedFamily, number> {
  const shares = model?.unlisted?.[unlistedPhase(model, when)];
  const of = (f: UnlistedFamily) => {
    const h = shares?.[f]?.[pos];
    return h != null && Number.isFinite(h) ? h : 0;
  };
  return { tgt: of("tgt"), carry: of("carry"), pass: of("pass") };
}

/** A stat line with each family's stats × (1 − its held-back share). The same line back when nothing is held. */
export function applyHeldBack(stats: Readonly<Record<string, number>>, held: Readonly<Record<UnlistedFamily, number>>): Record<string, number> {
  if (UNLISTED_FAMILIES.every((f) => held[f] === 0)) return stats as Record<string, number>;
  const out: Record<string, number> = { ...stats };
  for (const f of UNLISTED_FAMILIES) {
    if (held[f] === 0) continue;
    for (const k of UNLISTED_STATS[f]) if (out[k] != null) out[k] *= 1 - held[f];
  }
  return out;
}

const HELD_NOUN: Record<UnlistedFamily, string> = { tgt: "targets", carry: "carries", pass: "dropbacks" };
const HELD_WHEN: Record<UnlistedPhase, string> = { pre: "before the inactives", post: "after the inactives", week1: "in week 1" };

/** "Held back for players not on this week's list: 3.9% of his carries, 4.2% of his targets (…)". Null when nothing is. */
export function heldBackLine(pos: ModelPosition, held: Readonly<Record<UnlistedFamily, number>>, phase: UnlistedPhase): string | null {
  const parts = UNLISTED_FAMILIES.filter((f) => held[f] >= 0.0005 && (f !== "pass" || pos === "QB") && (f !== "tgt" || pos !== "QB"))
    .map((f) => `${(held[f] * 100).toFixed(1)}% of his ${HELD_NOUN[f]}`);
  if (!parts.length) return null;
  const who = pos === "QB" ? "another QB (an injury, a blowout)" : "players not on this week's list (off injured reserve, a call-up, a signing)";
  return `Held back for ${who}: ${parts.join(", ")} (the listed players' lines ran that much high ${HELD_WHEN[phase]}, 2022–2025)`;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

const logit = (fit: { intercept: number; features: string[]; coef: number[] }, f: Record<string, number>) => {
  let z = fit.intercept;
  fit.features.forEach((name, k) => { if (f[name]) z += fit.coef[k] * f[name]; });
  return sigmoid(z);
};

/** P(plays) before the inactives. */
export function playProbability(model: Pick<AvailabilityModel, "pre" | "outRate" | "doubtfulRate">, x: AvailabilityInput): number {
  if (x.report === "Out") return model.outRate;
  if (x.report === "Doubtful") return model.doubtfulRate;
  return logit(model.pre, availabilityFeatures(x));
}

/** After the inactives: inactive → 0; active → the post fit on his features (the active rate without one). */
export const postInactivesProbability = (
  model: Pick<AvailabilityModel, "active" | "post">, inactive: boolean, starter: boolean, x?: AvailabilityInput | null
): number => {
  if (inactive) return 0;
  if (model.post && x) return logit(model.post, availabilityFeatures(x));
  return starter ? model.active.starter : model.active.backup;
};

/** × his usage share when he plays: first game back × playing through a tag. */
export function usageFactor(model: Pick<AvailabilityModel, "usage">, x: Pick<AvailabilityInput, "pos" | "report" | "practice" | "missed">): number {
  let m = 1;
  const b = backBucket(x.missed);
  if (b) m *= model.usage.back[b]?.[x.pos] ?? 1;
  m *= model.usage.hurt[reportCell(x.report, x.practice)]?.[x.pos] ?? 1;
  return m;
}

/** Sleeper designations a player plays with (active / probable / none). Every other one but Q / D / O keeps him out. */
const PLAYS_TAG = /^(?:active|probable|p)?$/i;

/**
 * P(plays this week) from Sleeper's designation alone (the browser has no practice report): Q / D / O read the
 * fitted table, no tag = 1, any other tag (IR, PUP, Sus, NFI, COV…) = 0.
 */
export function designationPlay(model: Pick<AvailabilityModel, "designation">, status: string | null | undefined): number {
  const s = (status ?? "").trim();
  if (PLAYS_TAG.test(s)) return 1;
  const code = reportCode(s);
  if (code) return model.designation[code];
  return 0;
}

/** A player expected to play: his chance of missing the game k weeks ahead (k ≥ 1), by position, age and durability. */
export function weeklyMissRate(
  model: Pick<AvailabilityModel, "missAhead" | "ageLift" | "durability">, pos: ModelPosition, weeksAhead: number, age?: number | null, tag?: DurabilityTag | null
): number {
  const curve = model.missAhead[pos] ?? model.missAhead.WR;
  const k = Math.max(1, Math.min(curve.length, Math.round(weeksAhead)));
  const lift = (model.ageLift[pos] ?? [])[ageBand(age)] ?? 1;
  const d = tag ? model.durability.lift[tag] ?? 1 : 1;
  return Math.min(0.95, curve[k - 1] * lift * d);
}

/** Out for `gamesOut` games so far (≥ 1): P(he plays one of the next `within` games), by injury group. */
export function returnChance(model: Pick<AvailabilityModel, "returnHazard">, group: InjuryGroup | null, gamesOut: number, within: number): number {
  const h = (group && model.returnHazard[group]) || model.returnHazard.all || [];
  if (h.length === 0) return 0;
  let stillOut = 1;
  for (let j = 0; j < within; j++) {
    const k = Math.min(h.length, Math.max(1, gamesOut + j));
    stillOut *= 1 - h[k - 1];
  }
  return 1 - stillOut;
}

/** His durability tag from the share of his team's games he missed hurt over the last two seasons (null = too few games). */
export function durabilityTag(model: Pick<AvailabilityModel, "durability">, missedHurt: number, teamGames: number): DurabilityTag | null {
  if (teamGames < 8) return null;
  const share = missedHurt / teamGames;
  const [some, often] = model.durability.edges;
  return share >= often ? "often" : share >= some ? "some" : "durable";
}

// ── Reasons ──────────────────────────────────────────────────

const PRACTICE_TEXT: Record<PracticeCode, string> = { DNP: "didn't practice", LP: "limited in practice", FP: "a full practice" };
const pct = (p: number) => `${Math.round(p * 100)}%`;

/** "Questionable (hamstring), limited in practice → plays 71% of the time like this". */
export function availabilityLine(x: AvailabilityInput, p: number, opts: { postInactives?: boolean } = {}): string | null {
  if (opts.postInactives) return p <= 0 ? "Inactive" : null;
  if (x.report == null && x.practice == null && x.missed === 0) return null;
  const parts: string[] = [];
  if (x.report) parts.push(`${x.report}${x.injury ? ` (${x.injury.replace("_", " / ")})` : ""}`);
  else if (x.practice) parts.push(`On the practice report${x.injury ? ` (${x.injury.replace("_", " / ")})` : ""}, no game status`);
  if (x.practice) parts.push(`last practice: ${PRACTICE_TEXT[x.practice]}`);
  if (x.missed > 0) parts.push(`missed his team's last ${x.missed === 1 ? "game" : `${x.missed} games`}`);
  return `${parts.join(", ")} → plays ${pct(p)} of the time like this (2018–2025)`;
}

/** What the live run held back mid-week (modelRun.ts LiveWeekInput.reportAsOf): said, so the chance isn't a mystery. */
export function heldReportLine(held: { tag: boolean; practice: PracticeCode | null }): string {
  const practice = held.practice === "DNP" ? "did not practice" : held.practice === "LP" ? "limited in practice" : held.practice === "FP" ? "practiced in full" : null;
  const what = [held.tag ? "Sleeper lists him Questionable" : null, practice ? `${practice} so far this week` : null].filter(Boolean).join(", ");
  return `${what[0].toUpperCase()}${what.slice(1)}: not counted until his team's game statuses are posted (the chance was fitted on final injury reports; a mid-week tag isn't one)`;
}

export function usageLine(x: Pick<AvailabilityInput, "pos" | "report" | "practice" | "missed">, model: Pick<AvailabilityModel, "usage">): string | null {
  const b = backBucket(x.missed);
  const back = b ? model.usage.back[b]?.[x.pos] ?? 1 : 1;
  const hurt = model.usage.hurt[reportCell(x.report, x.practice)]?.[x.pos] ?? 1;
  const parts: string[] = [];
  if (Math.abs(back - 1) >= 0.005) parts.push(`first game back after ${x.missed === 1 ? "a missed game" : `${x.missed} missed games`} ×${back.toFixed(2)}`);
  if (Math.abs(hurt - 1) >= 0.005) parts.push(`playing through ${x.report ? `a ${x.report} tag` : "a limited week"} ×${hurt.toFixed(2)}`);
  return parts.length ? `His share of the targets / carries when he plays: ${parts.join(", ")}` : null;
}
