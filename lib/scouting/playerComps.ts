// ============================================================
// Player comps: which of the user's own charted prospects is used most like
// this one (player comps C1, 2026-12-11). Pure; client-safe. The prospect
// page's "Closest prospects" card reads it (C2, ClosestProspects.tsx); it
// feeds no score.
// ============================================================
// The user, 2026-12-11, after Reception Perception's comp page: "I really only
// want to do a comp based on my own players i dont want to tie it into RP's i
// just kinda wanted to mirror the RP idea". So the pool is his own charted
// prospects at the position, never a pro list.
//
// A prospect's FINGERPRINT is how he is used, as a set of mixes: each mix is
// the share of his plays in each of a few categories (a WR's snaps outside on
// the line / outside off it / in the slot / in the backfield; a back's
// carries by run concept; a QB's dropbacks by how they end). Mixes sit in
// groups for reading ("Where he lines up", "Route tree").
//
// Only games charted in the app count (scouting_games.created_at from
// 2026-05-01, playEra.ts gameSource): the April import entered whole games,
// so its alignment and route × coverage are not a per-play record. A prospect
// needs COMP_MIN_GAMES in-app games to have comps or be one.
//
// Two prospects' distance, mix by mix:
//   1. Each share is pulled toward the pool's by a prior counted in plays
//      (`prior`): (plays in the category + prior × pool share) ÷ (plays +
//      prior). The prior is measured, not chosen: how far a prospect's own
//      two halves of games sit apart against how far two prospects do
//      (scripts/model/fit-player-comps.ts). A mix that follows the game plan
//      (a WR's route tree) has a large prior and so says little until many
//      games are in; one that is the player (where he lines up) has a small
//      one.
//   2. The mixes are compared as mixes: the Hellinger distance between the
//      two sets of shares (1 − Σ √(p × q); 0 = the same, 1 = nothing shared),
//      over the pool's usual distance for that mix (`scale`), so every mix is
//      read on the same footing.
//   3. Mixes are averaged at their `weight`: how much of the mix is the
//      player at the pool's usual sample (its reliability), shared out so
//      each group counts once. A mix either prospect has too few plays for
//      is left out of the pair, and a pair with under COMP_MIN_COVERAGE of
//      the weight in hand gets no match.
//
// Match 0–100 = 100 × 0.5^((distance ÷ typical)²): 100 = the same
// fingerprint, 50 = as far apart as two of his prospects at the position
// usually are. Numbers are per position in models/playerComps.json, written
// by the fit script.
//
// To say plainly on any screen: every in-app prospect is class 2027 or later,
// so a comp is "used like this other prospect", with no NFL result behind it
// until charted classes are drafted.
// ============================================================
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../types";
import type { ProspectGameAlignmentRow, ProspectGameRouteCellsRow } from "./aggregateMerge";
import type { ProspectGameRouteCountsRow } from "./chartedComponents";
import { gameSource, isTaggedPlay } from "./playEra";
import MODEL_JSON from "./models/playerComps.json";

export type CompPosition = "QB" | "RB" | "WR" | "TE";
export const COMP_POSITIONS: readonly CompPosition[] = ["QB", "RB", "WR", "TE"];

/** In-app games a prospect needs to have comps, or to be one. */
export const COMP_MIN_GAMES = 4;
/** Prospects with that many games a position needs before its comps are shown. */
export const COMP_MIN_POOL = 10;
/** The share of the weight a pair must have plays for. */
export const COMP_MIN_COVERAGE = 0.5;

export interface CompMixSpec {
  key: string;
  label: string;
  /** What the shares are of, for a sentence: "62% of his snaps". */
  of: string;
  /** Category key and label, in display order. */
  cats: readonly (readonly [string, string])[];
  /** Plays a prospect needs in the mix for it to count in a pair. */
  min: number;
}
export interface CompGroupSpec { key: string; label: string; mixes: readonly CompMixSpec[] }

const mix = (key: string, label: string, of: string, cats: readonly (readonly [string, string])[], min = 20): CompMixSpec => ({ key, label, of, cats, min });
const YES_NO = (yes: string, no: string): readonly (readonly [string, string])[] => [["yes", yes], ["no", no]];

const ROUTE_CATS: readonly (readonly [string, string])[] = [
  ["nine", "Nine"], ["post", "Post"], ["corner", "Corner"], ["dig", "Dig"], ["curl", "Curl"], ["comeback", "Comeback"],
  ["out", "Out"], ["slant", "Slant"], ["flat", "Flat"], ["screen", "Screen"], ["other", "Other"],
];
const DEPTH_CATS: readonly (readonly [string, string])[] = [["quick", "Quick game"], ["intermediate", "Intermediate"], ["deep", "Deep"]];
/** A route's family, for the route depth mix (Other has none). */
const ROUTE_FAMILY: Readonly<Record<string, string>> = {
  screen: "quick", flat: "quick", slant: "quick",
  curl: "intermediate", out: "intermediate", dig: "intermediate", comeback: "intermediate",
  nine: "deep", post: "deep", corner: "deep",
};

export const COMP_GROUPS: Readonly<Record<CompPosition, readonly CompGroupSpec[]>> = {
  WR: [
    { key: "alignment", label: "Where he lines up", mixes: [
      mix("spot", "Alignment", "snaps", [["outside_on", "Outside, on the line"], ["outside_off", "Outside, off the line"], ["slot", "Slot"], ["backfield", "Backfield"]], 40),
    ] },
    { key: "routes", label: "Routes and targets", mixes: [
      mix("depth", "Route depth", "routes", DEPTH_CATS, 40),
      mix("tree", "Routes", "routes", ROUTE_CATS, 40),
      mix("target", "Targeted", "routes", YES_NO("Targeted", "Not targeted"), 40),
    ] },
    { key: "coverage", label: "Coverage he sees", mixes: [
      mix("coverage", "Coverage", "routes", [["man", "Man"], ["zone", "Zone"], ["press", "Press"]], 40),
    ] },
  ],
  RB: [
    { key: "role", label: "What he is asked to do", mixes: [
      mix("role", "Snap role", "snaps", [["carry", "Carry"], ["route", "Route"], ["pass_block", "Pass block"], ["run_block", "Run block"], ["decoy", "Decoy"]], 40),
    ] },
    { key: "runs", label: "Run game", mixes: [
      mix("concept", "Run concept", "carries", [["inside_zone", "Inside zone"], ["outside_zone", "Outside zone"], ["inside_man_gap", "Inside gap"], ["outside_man_gap", "Outside gap"]]),
      mix("formation", "Backfield set", "snaps", [["gun", "Shotgun"], ["pistol", "Pistol"], ["under_center", "Under center"]], 40),
      mix("box", "Loaded box", "carries", YES_NO("Loaded box", "Light box")),
    ] },
    { key: "style", label: "Run style", mixes: [
      mix("explosive", "Explosive runs", "carries", YES_NO("Explosive", "Not explosive")),
      mix("broken", "Broken tackles", "carries", YES_NO("Broken tackle", "No broken tackle")),
    ] },
    { key: "receiving", label: "Passing game", mixes: [
      mix("route", "Routes", "routes", [["flats", "Flat"], ["mid_curl", "Curl / middle"], ["big_boy_route", "Downfield"]]),
      mix("wide", "Split out wide", "routes", YES_NO("Split wide", "From the backfield")),
      mix("target", "Targeted", "routes", YES_NO("Targeted", "Not targeted")),
    ] },
  ],
  QB: [
    { key: "offense", label: "The offense he runs", mixes: [
      mix("play", "Play type", "snaps", [["pass", "Pass"], ["rpo", "RPO"], ["run", "Designed run"]], 40),
      mix("snap", "Snap from", "snaps", [["shotgun", "Shotgun"], ["pistol", "Pistol"], ["under_center", "Under center"]], 40),
      mix("action", "Play action", "pass plays", YES_NO("Play action", "Straight dropback")),
    ] },
    { key: "reads", label: "How his dropbacks end", mixes: [
      mix("timing", "Dropback ends", "dropbacks", [
        ["first_option", "First read"], ["second_option", "Second read"], ["checkdown", "Checkdown"], ["extended_play", "Extended play"],
        ["scramble", "Scramble"], ["throw_away", "Throwaway"], ["sack", "Sack"],
      ], 40),
    ] },
    { key: "throws", label: "Where he throws", mixes: [
      mix("depth", "Throw depth", "throws", [["short", "Short"], ["mid", "Intermediate"], ["deep", "Deep"]], 40),
      mix("side", "Side of the field", "throws", [["left", "Left"], ["center", "Middle"], ["right", "Right"]], 40),
      mix("target", "Thrown to", "throws", [["wr", "Receivers"], ["te", "Tight ends"], ["rb", "Backs"]], 40),
      mix("tree", "Routes thrown", "throws", ROUTE_CATS, 40),
      mix("window", "Tight windows", "throws", YES_NO("Tight window", "Open window")),
    ] },
    { key: "pocket", label: "In the pocket", mixes: [
      mix("pressure", "Pressure", "dropbacks", YES_NO("Pressured", "Clean pocket"), 40),
      mix("handling", "Under pressure", "pressured dropbacks", [["step_up", "Steps up"], ["bail", "Bails out"], ["backpedal", "Backpedals"]]),
      mix("platform", "Platform", "throws", [["on_platform", "On platform"], ["off_platform", "Off platform"], ["on_the_run", "On the run"]], 40),
    ] },
  ],
  TE: [
    { key: "role", label: "What he is asked to do", mixes: [
      mix("role", "Snap role", "snaps", [["route", "Route"], ["run_block", "Run block"], ["pass_block", "Pass block"], ["decoy", "Decoy"]], 40),
    ] },
    { key: "alignment", label: "Where he lines up", mixes: [
      mix("spot", "Alignment", "snaps", [["inline", "In line"], ["wing", "Wing"], ["slot", "Slot"], ["wide", "Out wide"], ["backfield", "Backfield"]], 40),
    ] },
    { key: "routes", label: "Routes and targets", mixes: [
      mix("depth", "Route depth", "routes", DEPTH_CATS),
      mix("tree", "Routes", "routes", ROUTE_CATS),
      mix("target", "Targeted", "routes", YES_NO("Targeted", "Not targeted")),
    ] },
    { key: "coverage", label: "Coverage he sees", mixes: [
      mix("coverage", "Coverage", "routes", [["man", "Man"], ["zone", "Zone"], ["press", "Press"]]),
    ] },
    { key: "blocking", label: "Blocking", mixes: [
      mix("block", "Block type", "blocks", [["inline", "In line"], ["movement", "On the move"]]),
      mix("blocked", "Who he blocks", "blocks", [["dl", "Linemen"], ["lb", "Linebackers"], ["db", "Defensive backs"]]),
    ] },
  ],
};

/** Every mix of a position, in group order. */
export function compMixes(position: CompPosition): CompMixSpec[] {
  return COMP_GROUPS[position].flatMap((g) => g.mixes);
}

// ── Tallies ──────────────────────────────────────────────────

/** Plays per category of each mix (mix key → counts in the mix's category order). */
export type CompTally = Record<string, number[]>;

const CAT_INDEX: Record<CompPosition, Map<string, Map<string, number>>> = Object.fromEntries(
  COMP_POSITIONS.map((pos) => [pos, new Map(compMixes(pos).map((m) => [m.key, new Map(m.cats.map(([k], i) => [k, i]))]))]),
) as Record<CompPosition, Map<string, Map<string, number>>>;

export function emptyTally(position: CompPosition): CompTally {
  return Object.fromEntries(compMixes(position).map((m) => [m.key, m.cats.map(() => 0)]));
}

/** Adds `n` plays to a category; a category the mix doesn't have (null, "other" where it has none) is not counted. */
function bump(position: CompPosition, t: CompTally, mixKey: string, cat: string | null | undefined, n = 1): void {
  if (cat == null || !(n > 0)) return;
  const i = CAT_INDEX[position].get(mixKey)?.get(cat);
  if (i != null) t[mixKey][i] += n;
}

function tallyOf(position: CompPosition, out: Map<string, CompTally>, gameId: string): CompTally {
  let t = out.get(gameId);
  if (!t) { t = emptyTally(position); out.set(gameId, t); }
  return t;
}

export function sumTallies(position: CompPosition, list: readonly CompTally[]): CompTally {
  const out = emptyTally(position);
  for (const t of list) for (const key of Object.keys(out)) { const from = t[key]; if (from) from.forEach((n, i) => { out[key][i] += n; }); }
  return out;
}

const yesNo = (v: boolean | null | undefined): string | null => (v == null ? null : v ? "yes" : "no");
const RB_CARRIES = new Set(["inside_zone", "outside_zone", "inside_man_gap", "outside_man_gap"]);

/** Each charted RB game's tally. */
export function rbGameTallies(plays: readonly RBPlay[]): Map<string, CompTally> {
  const out = new Map<string, CompTally>();
  for (const p of plays) {
    const t = tallyOf("RB", out, p.game_id);
    const carry = RB_CARRIES.has(p.run_type);
    bump("RB", t, "role", carry ? "carry" : p.run_type);
    bump("RB", t, "formation", p.formation);
    if (carry) {
      bump("RB", t, "concept", p.run_type);
      bump("RB", t, "box", yesNo(p.loaded_box));
      bump("RB", t, "explosive", yesNo(p.explosive_play));
      bump("RB", t, "broken", yesNo(p.broken_tackle));
    } else if (p.run_type === "route") {
      bump("RB", t, "route", p.route_type);
      bump("RB", t, "wide", yesNo(p.aligned_as_wr));
      bump("RB", t, "target", yesNo(p.targeted));
    }
  }
  return out;
}

const QB_HANDLING: Readonly<Record<string, string>> = { step_up: "step_up", bail_front_side: "bail", bail_backside: "bail", backpedal: "backpedal" };

/**
 * Each charted QB game's tally. Play action and tight windows are per-play
 * tags, read on tagged plays only (playEra.ts isTaggedPlay): migration 067
 * turned play action on for every RPO charted before the tags and left the
 * rest of those plays blank, so an untagged play's play action says nothing.
 * Play action is of his pass plays (an RPO always has it, and is already in
 * the play type mix).
 */
export function qbGameTallies(plays: readonly QBPlay[]): Map<string, CompTally> {
  const out = new Map<string, CompTally>();
  for (const p of plays) {
    const t = tallyOf("QB", out, p.game_id);
    bump("QB", t, "play", p.play_type);
    bump("QB", t, "snap", p.snap_position);
    if (p.play_type === "run") continue;
    const tagged = isTaggedPlay(p, "QB");
    bump("QB", t, "timing", p.timing);
    if (tagged && p.play_type === "pass") bump("QB", t, "action", yesNo(p.play_action));
    if (p.pressure) bump("QB", t, "pressure", p.pressure === "clean" ? "no" : "yes");
    if (p.pressure_handling) bump("QB", t, "handling", QB_HANDLING[p.pressure_handling]);
    if (p.depth_zone) {
      const [depth, side] = p.depth_zone.split("_");
      bump("QB", t, "depth", depth);
      bump("QB", t, "side", side);
    }
    bump("QB", t, "target", p.target_pos);
    bump("QB", t, "tree", p.route_type);
    if (tagged) bump("QB", t, "window", yesNo(p.tight_window));
    bump("QB", t, "platform", p.platform);
  }
  return out;
}

const TE_SPOT: Readonly<Record<string, string>> = { inline: "inline", wing_back: "wing", slot: "slot", wide: "wide", full_back: "backfield", running_back: "backfield" };

/** Each charted TE game's tally. */
export function teGameTallies(plays: readonly TEPlay[]): Map<string, CompTally> {
  const out = new Map<string, CompTally>();
  for (const p of plays) {
    const t = tallyOf("TE", out, p.game_id);
    bump("TE", t, "role", p.play_type === "route_run" ? "route" : p.play_type);
    bump("TE", t, "spot", TE_SPOT[p.positioning]);
    if (p.play_type === "route_run") {
      bump("TE", t, "tree", p.route_type);
      bump("TE", t, "depth", p.route_type ? ROUTE_FAMILY[p.route_type] : null);
      bump("TE", t, "coverage", p.coverage);
      bump("TE", t, "target", yesNo(p.targeted));
    } else if (p.play_type === "run_block" || p.play_type === "pass_block") {
      bump("TE", t, "block", p.block_type);
      bump("TE", t, "blocked", p.blocked_defender);
    }
  }
  return out;
}

/**
 * Each charted WR game's tally, from the per-game views the Scouting hub
 * loads: where he lined up on every snap (prospect_game_alignment, 060), his
 * routes by type and coverage (prospect_game_route_cells, 058: key
 * route|coverage|alignment|on_line → [routes, open]) and his targets
 * (prospect_game_route_counts, 064).
 */
export function wrGameTallies(inp: {
  alignment: readonly ProspectGameAlignmentRow[];
  routeCells: readonly ProspectGameRouteCellsRow[];
  routeCounts: readonly ProspectGameRouteCountsRow[];
}): Map<string, CompTally> {
  const out = new Map<string, CompTally>();
  for (const r of inp.alignment) {
    const t = tallyOf("WR", out, r.game_id);
    bump("WR", t, "spot", "outside_on", r.left_on + r.right_on);
    bump("WR", t, "spot", "outside_off", r.left_off + r.right_off);
    bump("WR", t, "spot", "slot", r.slot_on + r.slot_off);
    bump("WR", t, "spot", "backfield", r.backfield);
  }
  for (const r of inp.routeCells) {
    const t = tallyOf("WR", out, r.game_id);
    for (const [key, counts] of Object.entries(r.cells ?? {})) {
      const [route, coverage] = key.split("|");
      const n = Array.isArray(counts) ? counts[0] : 0;
      bump("WR", t, "tree", route, n);
      bump("WR", t, "depth", ROUTE_FAMILY[route], n);
      bump("WR", t, "coverage", coverage, n);
    }
  }
  for (const r of inp.routeCounts) {
    if (!(r.routes > 0)) continue;
    const t = tallyOf("WR", out, r.game_id);
    const targets = Math.min(r.routes, Math.max(0, r.targets ?? 0));
    bump("WR", t, "target", "yes", targets);
    bump("WR", t, "target", "no", r.routes - targets);
  }
  return out;
}

/** A prospect's in-app games that have charted plays. */
export interface CompPlayer {
  id: string;
  /** One tally per game, oldest charted first. */
  games: CompTally[];
}

const tallyPlays = (t: CompTally): number => Object.values(t).reduce((most, counts) => Math.max(most, counts.reduce((a, b) => a + b, 0)), 0);

/**
 * Every prospect of the position with the games that count: charted in the
 * app, with plays. Prospects under COMP_MIN_GAMES are returned too (a screen
 * says how many more they need); buildCompPool leaves them out.
 */
export function compPlayers(
  position: CompPosition,
  prospects: readonly Pick<Prospect, "id" | "position">[],
  games: readonly Pick<ScoutingGame, "id" | "prospect_id" | "created_at">[],
  tallies: ReadonlyMap<string, CompTally>,
): CompPlayer[] {
  const byProspect = new Map<string, { at: string; tally: CompTally }[]>();
  for (const g of games) {
    if (gameSource(g) !== "in_app") continue;
    const tally = tallies.get(g.id);
    if (!tally || !(tallyPlays(tally) > 0)) continue;
    const list = byProspect.get(g.prospect_id);
    if (list) list.push({ at: g.created_at, tally }); else byProspect.set(g.prospect_id, [{ at: g.created_at, tally }]);
  }
  return prospects.filter((p) => p.position === position).map((p) => ({
    id: p.id,
    games: (byProspect.get(p.id) ?? []).sort((a, b) => a.at.localeCompare(b.at)).map((x) => x.tally),
  }));
}

// ── The model ────────────────────────────────────────────────

export interface CompMixModel {
  /** Its share of the distance (0 = not read). */
  weight: number;
  /** Plays of pull toward the pool's shares. */
  prior: number;
  /** The pool's usual squared distance in this mix. */
  scale: number;
}
export interface CompPositionModel {
  /** False = too few prospects to measure: every mix at an even weight and DEFAULT_PRIOR. */
  fitted: boolean;
  /** The distance of a usual pair: match 50. */
  typical: number;
  mixes: Record<string, CompMixModel>;
}
export type CompModel = Record<CompPosition, CompPositionModel>;

export const COMP_MODEL: CompModel = (MODEL_JSON as { positions: CompModel }).positions;

// ── Profiles and distance ────────────────────────────────────

export interface CompProfile {
  id: string;
  games: number;
  /** Plays behind each mix. */
  n: Record<string, number>;
  /** Each mix's shares as charted (null with no plays). */
  raw: Record<string, number[] | null>;
  /** Each mix's shares after the pull to the pool: what is compared. */
  share: Record<string, number[]>;
}

const total = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** The pool's shares in every mix: the mean of the prospects' own shares (each counts once), over those with the
 *  mix's minimum plays; an even split when nobody has them. */
export function compMeans(position: CompPosition, tallies: readonly CompTally[]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const m of compMixes(position)) {
    const sum = m.cats.map(() => 0);
    let players = 0;
    for (const t of tallies) {
      const counts = t[m.key];
      const n = counts ? total(counts) : 0;
      if (n < m.min) continue;
      counts.forEach((c, i) => { sum[i] += c / n; });
      players++;
    }
    out[m.key] = players ? sum.map((s) => s / players) : m.cats.map(() => 1 / m.cats.length);
  }
  return out;
}

export function compProfile(
  position: CompPosition, id: string, games: number, tally: CompTally, means: Readonly<Record<string, number[]>>, model: CompPositionModel,
): CompProfile {
  const n: Record<string, number> = {}, raw: Record<string, number[] | null> = {}, share: Record<string, number[]> = {};
  for (const m of compMixes(position)) {
    const counts = tally[m.key] ?? m.cats.map(() => 0);
    const plays = total(counts);
    const prior = Math.max(0, model.mixes[m.key]?.prior ?? 0);
    const mean = means[m.key];
    n[m.key] = plays;
    raw[m.key] = plays > 0 ? counts.map((c) => c / plays) : null;
    share[m.key] = plays + prior > 0 ? counts.map((c, i) => (c + prior * mean[i]) / (plays + prior)) : [...mean];
  }
  return { id, games, n, raw, share };
}

/** Squared Hellinger distance between two sets of shares: 0 = the same mix, 1 = no category in common. */
export function mixDistance(p: readonly number[], q: readonly number[]): number {
  let bc = 0;
  for (let i = 0; i < p.length; i++) bc += Math.sqrt(Math.max(0, p[i]) * Math.max(0, q[i]));
  return Math.max(0, 1 - bc);
}

export interface CompDistance {
  /** The weighted distance: 0 = the same fingerprint, `typical` = a usual pair. */
  distance: number;
  /** The share of the model's weight the pair has plays for. */
  coverage: number;
  /** Each counted mix's squared distance over the pool's usual one (1 = a usual pair in that mix). */
  byMix: Record<string, number>;
}

/** Two profiles' distance, or null when they share plays for under COMP_MIN_COVERAGE of the weight. */
export function compDistance(position: CompPosition, model: CompPositionModel, a: CompProfile, b: CompProfile): CompDistance | null {
  let sum = 0, weight = 0, all = 0;
  const byMix: Record<string, number> = {};
  for (const m of compMixes(position)) {
    const mm = model.mixes[m.key];
    if (!mm || !(mm.weight > 0) || !(mm.scale > 0)) continue;
    all += mm.weight;
    if (a.n[m.key] < m.min || b.n[m.key] < m.min) continue;
    const d = mixDistance(a.share[m.key], b.share[m.key]) / mm.scale;
    byMix[m.key] = d;
    sum += mm.weight * d;
    weight += mm.weight;
  }
  if (!(all > 0) || weight / all < COMP_MIN_COVERAGE) return null;
  return { distance: Math.sqrt(sum / weight), coverage: weight / all, byMix };
}

/** 100 = the same fingerprint, 50 = a usual pair at the position (distance = typical). */
export function matchFromDistance(distance: number, typical: number): number {
  if (!(typical > 0) || !(distance >= 0)) return 0;
  return 100 * Math.pow(0.5, (distance / typical) ** 2);
}

export type CompTier = "Elite" | "Strong" | "Moderate" | "Loose";
/** Best first, each with the lowest match it takes. */
export const COMP_TIERS: readonly { tier: CompTier; min: number }[] = [
  { tier: "Elite", min: 90 }, { tier: "Strong", min: 80 }, { tier: "Moderate", min: 65 }, { tier: "Loose", min: 0 },
];
export function compTier(match: number): CompTier {
  return (COMP_TIERS.find((t) => match >= t.min) ?? COMP_TIERS[COMP_TIERS.length - 1]).tier;
}

// ── The pool and a prospect's comps ──────────────────────────

export interface CompPool {
  position: CompPosition;
  model: CompPositionModel;
  /** The pool's shares in every mix. */
  means: Record<string, number[]>;
  /** How far the pool's prospects spread around each share (SD of the compared shares). */
  spread: Record<string, number[]>;
  /** The prospects with COMP_MIN_GAMES in-app games. */
  profiles: CompProfile[];
  /** False while the position has under COMP_MIN_POOL of them: show no comps. */
  ready: boolean;
}

export function buildCompPool(position: CompPosition, players: readonly CompPlayer[], model: CompPositionModel = COMP_MODEL[position]): CompPool {
  const eligible = players.filter((p) => p.games.length >= COMP_MIN_GAMES).map((p) => ({ p, tally: sumTallies(position, p.games) }));
  const means = compMeans(position, eligible.map((e) => e.tally));
  const profiles = eligible.map((e) => compProfile(position, e.p.id, e.p.games.length, e.tally, means, model));
  const spread: Record<string, number[]> = {};
  for (const m of compMixes(position)) {
    const have = profiles.filter((pr) => pr.n[m.key] >= m.min);
    spread[m.key] = m.cats.map((_, i) => {
      if (have.length < 2) return 0;
      const mean = total(have.map((pr) => pr.share[m.key][i])) / have.length;
      return Math.sqrt(total(have.map((pr) => (pr.share[m.key][i] - mean) ** 2)) / (have.length - 1));
    });
  }
  return { position, model, means, spread, profiles, ready: profiles.length >= COMP_MIN_POOL };
}

/** One thing two prospects share that sets them apart from the pool. */
export interface CompTrait {
  mix: string;
  cat: string;
  /** The category, and what its share is of: "Slot", "snaps". */
  label: string;
  of: string;
  /** Shares as charted. */
  his: number;
  theirs: number;
  pool: number;
  /** How far from the pool the nearer of the two sits, in the pool's SDs (signed: + = more than the pool). */
  z: number;
}

export interface CompGroupMatch { key: string; label: string; match: number; weight: number }

export interface CompMatch {
  id: string;
  games: number;
  match: number;
  tier: CompTier;
  distance: number;
  coverage: number;
  /** Each group's own match, best first: what drove it. */
  groups: CompGroupMatch[];
  /** What the two share that the pool doesn't, strongest first. */
  shared: CompTrait[];
}

/** Shared = both a pool SD or more to the same side of the pool, and both 5 points or more from its share (so "3%
 *  each against the pool's 6%" isn't a trait). */
const SHARED_MIN_Z = 1;
const SHARED_MIN_GAP = 0.05;
const SHARED_MAX = 4;

function sharedTraits(pool: CompPool, a: CompProfile, b: CompProfile): CompTrait[] {
  const out: CompTrait[] = [];
  for (const m of compMixes(pool.position)) {
    if (!(pool.model.mixes[m.key]?.weight > 0) || a.n[m.key] < m.min || b.n[m.key] < m.min) continue;
    // A yes / no mix says one thing: read its "yes" only.
    const cats = m.cats.length === 2 && m.cats[0][0] === "yes" ? [0] : m.cats.map((_, i) => i);
    for (const i of cats) {
      const sd = pool.spread[m.key][i];
      if (!(sd > 0)) continue;
      const ga = a.share[m.key][i] - pool.means[m.key][i], gb = b.share[m.key][i] - pool.means[m.key][i];
      const za = ga / sd, zb = gb / sd;
      if (Math.sign(za) !== Math.sign(zb) || Math.min(Math.abs(za), Math.abs(zb)) < SHARED_MIN_Z) continue;
      if (Math.min(Math.abs(ga), Math.abs(gb)) < SHARED_MIN_GAP) continue;
      out.push({
        mix: m.key, cat: m.cats[i][0], label: m.cats[i][1], of: m.of,
        his: a.raw[m.key]?.[i] ?? 0, theirs: b.raw[m.key]?.[i] ?? 0, pool: pool.means[m.key][i],
        z: Math.sign(za) * Math.min(Math.abs(za), Math.abs(zb)),
      });
    }
  }
  return out.sort((x, y) => Math.abs(y.z) - Math.abs(x.z)).slice(0, SHARED_MAX);
}

function groupMatches(pool: CompPool, d: CompDistance): CompGroupMatch[] {
  const out: CompGroupMatch[] = [];
  for (const g of COMP_GROUPS[pool.position]) {
    let sum = 0, weight = 0;
    for (const m of g.mixes) {
      const w = pool.model.mixes[m.key]?.weight ?? 0;
      if (!(w > 0) || d.byMix[m.key] == null) continue;
      sum += w * d.byMix[m.key];
      weight += w;
    }
    if (weight > 0) out.push({ key: g.key, label: g.label, match: matchFromDistance(Math.sqrt(sum / weight), pool.model.typical), weight });
  }
  return out.sort((a, b) => b.match - a.match);
}

/**
 * The prospects used most like `id`, closest first. Empty when the pool isn't
 * ready, he isn't in it (under COMP_MIN_GAMES), or nobody shares enough plays
 * with him.
 */
export function closestComps(pool: CompPool, id: string, limit = 5): CompMatch[] {
  const me = pool.profiles.find((p) => p.id === id);
  if (!pool.ready || !me) return [];
  const out: CompMatch[] = [];
  for (const other of pool.profiles) {
    if (other.id === id) continue;
    const d = compDistance(pool.position, pool.model, me, other);
    if (!d) continue;
    const match = matchFromDistance(d.distance, pool.model.typical);
    out.push({
      id: other.id, games: other.games, match, tier: compTier(match), distance: d.distance, coverage: d.coverage,
      groups: groupMatches(pool, d), shared: sharedTraits(pool, me, other),
    });
  }
  return out.sort((a, b) => b.match - a.match || a.id.localeCompare(b.id)).slice(0, limit);
}

// ── A prospect's comps on his page (player comps C2) ─────────

/** What the hub already loads that the tallies read: every position's plays and the three WR per-game views. */
export interface CompSources {
  rbPlays: readonly RBPlay[];
  qbPlays: readonly QBPlay[];
  tePlays: readonly TEPlay[];
  alignment: readonly ProspectGameAlignmentRow[];
  /** Null when the view didn't load: a WR is then compared on where he lines up and his targets alone. */
  routeCells: readonly ProspectGameRouteCellsRow[] | null;
  routeCounts: readonly ProspectGameRouteCountsRow[];
}

/** Each charted game's tally at one position. */
export function compGameTallies(position: CompPosition, src: CompSources): Map<string, CompTally> {
  switch (position) {
    case "RB": return rbGameTallies(src.rbPlays);
    case "QB": return qbGameTallies(src.qbPlays);
    case "TE": return teGameTallies(src.tePlays);
    case "WR": return wrGameTallies({ alignment: src.alignment, routeCells: src.routeCells ?? [], routeCounts: src.routeCounts });
  }
}

/**
 * What his page shows, in the order it is checked:
 * - `pool_small`: under COMP_MIN_POOL prospects at the position have COMP_MIN_GAMES in-app games (TE today).
 * - `not_fitted`: there are enough, but the fit hasn't been run on them yet (models/playerComps.json says so):
 *   the even weights it falls back on were never measured, so nothing is shown.
 * - `needs_games`: he has under COMP_MIN_GAMES in-app games.
 * - `none`: nobody in the pool shares enough charted plays with him (COMP_MIN_COVERAGE).
 * - `comps`: the closest, best first.
 * `games` is always his own in-app games with plays; `pool` the prospects with enough of them.
 */
export type ProspectComps =
  | { kind: "pool_small"; games: number; pool: number }
  | { kind: "not_fitted"; games: number; pool: number }
  | { kind: "needs_games"; games: number; pool: number }
  | { kind: "none"; games: number; pool: number }
  | { kind: "comps"; games: number; pool: number; comps: CompMatch[] };

export function prospectComps(
  position: CompPosition, players: readonly CompPlayer[], id: string, model: CompPositionModel = COMP_MODEL[position], limit = 5,
): ProspectComps {
  const games = players.find((p) => p.id === id)?.games.length ?? 0;
  const pool = buildCompPool(position, players, model);
  const n = pool.profiles.length;
  if (!pool.ready) return { kind: "pool_small", games, pool: n };
  if (!model.fitted) return { kind: "not_fitted", games, pool: n };
  if (games < COMP_MIN_GAMES) return { kind: "needs_games", games, pool: n };
  const comps = closestComps(pool, id, limit);
  return comps.length ? { kind: "comps", games, pool: n, comps } : { kind: "none", games, pool: n };
}
