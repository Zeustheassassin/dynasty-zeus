// ============================================================
// The projection model's rules popout (stage 11 of the 2026-11-29
// prediction-model plan; the user's Q7: every coefficient shown). Pure:
// the shipped model files and the code's constants in, labelled tables
// out, so the popout can't drift from what the cron runs. Not per player
// (a player's own numbers are in his reasons).
// ============================================================
// Sections, in the order a projection is built:
//   who suits up      the live list's rules and the availability model
//   team layer        each team number's ridge regression (per SD, + Vegas
//                     and alone), rating weights, context
//   player layer      each rate's window and shrinkage, group averages, the
//                     target-share regression, refill, tier weights, TD split,
//                     league constants
//   defense           each defense tilt's window, shrinkage and size
//   ranges            the simulation's spreads, correlations, early exits,
//                     spike / dud rule
//   your calls        CB shadow prior, the role and work calls
//   rest of season    (stage 14) how a later week's list, chances and lines
//                     are made, the scale by weeks ahead, the season
//                     simulation's spreads
//   next season       (stage 14) every stat's ridge per position, the games
//                     ridge, the age curves
//   rookies           (stage 16) the capital curves, what the room and a
//                     tight end's weight add, the range and hit chance, and
//                     the factors on a rookie's weekly line
// ============================================================

import type { AvailabilityModel } from "./availability";
import { DUD_MIN_PROJECTION, DUD_RATIO, FACTOR_LABEL, FACTORS, SPIKE_MIN_POINTS, SPIKE_RATIO, type RangesModel } from "./gameSim";
import { MAX_FLIPS, MIN_PLAY, MIX_SURE, RECENT_GAMES } from "./modelRun";
import { RATES, ROLE_RATES, type PlayerLayerModel } from "./playerLayer";
import { DEFAULT_CORNER_BASELINE, SHADOW_PRIOR } from "./shadow";
import type { TeamLayerModel } from "./teamLayer";
import { USAGE_CALLS } from "./playerCalls";
import { AHEAD_BUCKETS, FINISH_CUTS, FINISH_POOL, FINISH_SIMS, PLAYOFF_WEEKS, type SeasonSimModel } from "./outlook";
import { LAST_WEEK_PLAY, MISS_PAST_CURVE, ROS_MAX_FLIPS, ROS_MIN_PLAY, ROS_MIX_SURE } from "./restOfSeason";
import { AGE_MID, GAMES_FEATURES, LATE_GAMES, LOST_FULL_MISSED, NEXT_COMPONENTS, NEXT_FEATURES, NEXT_MIN_GAMES, SHRINK_GAMES, type NextSeasonModel } from "./nextSeason";
import { INJURY_GROUPS } from "./availability";
import { MODEL_POSITIONS } from "./playerLayer";
import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import { CURVE_FLOOR, CURVE_KNOTS, EARLY_PICK, projectRookie, WEIGHT_FROM_PICK, type RookieModel } from "./rookieModel";
import { FACTOR_PRIOR, ROOKIE_BANDS, ROOKIE_PHASES, type RookieWeeklyModel } from "./rookieWeekly";
import { ROOKIE_FULL_GAMES } from "./outlook";
import { GAP_FLOOR_VALUE, GAP_MIN, GAP_SHARE, SHORT_SEASON_GAMES, VALUE_DECAY, type ModelValueModel } from "./modelValue";
import { JUMP_BASE_FROM, JUMP_BASE_TO, JUMP_DOWN_RATIO, JUMP_FLOOR, JUMP_MIN_BASE_WEEKS, JUMP_MIN_POINTS, JUMP_UP_RATIO } from "./modelJumps";

export interface RuleTable {
  title?: string;
  note?: string;
  head: string[];
  rows: (string | number | null)[][];
}

export interface RuleSection {
  key: string;
  title: string;
  note: string;
  /** label → value lines. */
  facts?: Array<[string, string]>;
  tables?: RuleTable[];
}

export interface ModelFiles {
  team: TeamLayerModel;
  player: PlayerLayerModel;
  availability: AvailabilityModel;
  ranges: RangesModel;
  /** Stage 16 (absent = the section is left out). */
  rookies?: RookieModel;
  rookieWeekly?: RookieWeeklyModel;
  /** Stage 14 (absent = the sections are left out). */
  seasonSim?: SeasonSimModel;
  nextSeason?: NextSeasonModel;
  /** Stage 17 (absent = the section is left out). */
  modelValue?: ModelValueModel;
}

const r = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const when = (m: { builtAt: string; trainedOn: number[] }) =>
  `fit ${m.builtAt.slice(0, 10)} on ${m.trainedOn.length ? `${Math.min(...m.trainedOn)}–${Math.max(...m.trainedOn)}` : "–"}`;

// ── Labels ───────────────────────────────────────────────────

const STAT_LABEL: Record<string, string> = {
  plays: "plays", dropbacks: "dropbacks", designed_rushes: "designed runs", drives: "drives", points: "points", pass_yd: "passing yards",
  rush_yd: "rushing yards", pass_td: "passing TDs", rush_td: "rushing TDs", neutral_proe: "pass rate over expected (neutral)",
  neutral_sec_snap: "seconds a snap (neutral)", epa_dropback: "EPA a dropback", epa_rush: "EPA a rush", success_pass: "pass success rate",
  success_rush: "rush success rate", sack_rate: "sack rate", int_rate: "INT rate", points_drive: "points a drive", td_drive: "TDs a drive",
  rz_drive: "red-zone trips a drive",
};
const SITUATION_LABEL: Record<string, string> = {
  home: "Home (1) / away (−1)", rest: "Days of rest", opp_rest: "Opponent's days of rest", short_week: "Short week", off_bye: "Off a bye",
  opp_off_bye: "Opponent off a bye", indoor: "Dome or closed roof", tz_shift: "Time zones traveled", west_early: "West-coast team at 1 pm ET",
  div_game: "Division game", new_qb: "New starting QB", opp_new_qb: "Opponent's new starting QB", wx_wind: "Wind (mph)", wx_wind_hi: "High wind",
  wx_cold: "Cold", wx_wet: "Rain", wx_snow: "Snow", qb_epa_gap: "Starting QB's EPA vs the offense's", qb_sack_gap: "Starting QB's sack rate vs the offense's",
  qb_int_gap: "Starting QB's INT rate vs the offense's", qb_ay_att: "Starting QB's air yards an attempt", qb_scr_rate: "Starting QB's scramble rate",
  qb_exp: "Starting QB's experience", opp_qb_epa_gap: "Opponent QB's EPA vs his offense's", vegas_team_total: "Vegas: implied team total",
  vegas_margin: "Vegas: expected margin", vegas_total: "Vegas: game total",
};
const SIDE_LABEL: Array<[string, string]> = [["opp_def_", "Opponent defense"], ["own_def_", "His defense"], ["opp_off_", "Opponent offense"], ["off_", "His offense"]];

/** A team-layer feature in words. */
export function teamFeatureLabel(name: string): string {
  if (SITUATION_LABEL[name]) return SITUATION_LABEL[name];
  for (const [prefix, side] of SIDE_LABEL) if (name.startsWith(prefix)) return `${side}: ${STAT_LABEL[name.slice(prefix.length)] ?? name.slice(prefix.length)}`;
  return name;
}

const TARGET_LABEL: Record<string, string> = {
  dropbacks: "Dropbacks", designed_rushes: "Designed runs", points: "Points", pass_yd: "Pass yds", rush_yd: "Rush yds", pass_td: "Pass TD", rush_td: "Rush TD",
};

const RATE_LABEL = new Map(RATES.map((x) => [x.key, x.label]));

/** A share-regression feature in words ("WR:log_route" → "WR: log route share"). */
export function shareFeatureLabel(name: string): string {
  const words: Record<string, string> = {
    log_tgt: "log target share (his estimate)", log_snap: "log snap share", log_snap_refill: "log snap refill", log_route: "log route share",
    log_tprr: "log targets per route", log_route_refill: "log route refill", def_tgt: "the defense's tilt on his alignment", man_edge: "man vs zone edge",
    slot: "slot rate", inline: "inline rate",
  };
  const m = /^(QB|RB|WR|TE):(.+)$/.exec(name);
  if (m) return `${m[1]}: ${words[m[2]] ?? m[2]}`;
  const tier = /^is_(QB|RB|WR|TE)(\d)$/.exec(name);
  if (tier) return `${tier[1]} at depth tier ${tier[2] === "0" ? "0 (off the chart)" : tier[2]}`;
  return name;
}

const AVAIL_WORDS: Record<string, string> = {
  backup: "a backup", "backup*healthy": "a backup, not on the report", missed1: "missed his team's last game", "missed2+": "missed 2+ of its games",
  "missed*unlisted": "missed games, not on the report", "Q*starter": "Questionable starter", "Q*thursday": "Questionable, Thursday game",
  "Q*listedLast": "Questionable, listed last week too", "Q*missed": "Questionable, missed games", "cell:O": "Out",
};

/** An availability feature in words. */
export function availabilityFeatureLabel(name: string): string {
  if (AVAIL_WORDS[name]) return AVAIL_WORDS[name];
  const cell = /^cell:(Q|none)\|(DNP|LP|FP|none)$/.exec(name);
  if (cell) return `${cell[1] === "Q" ? "Questionable" : "Not listed"}, last practice ${cell[2] === "none" ? "unknown" : cell[2]}`;
  const inj = /^(Q|list)\*inj:(.+)$/.exec(name);
  if (inj) return `${inj[1] === "Q" ? "Questionable" : "Listed"} with ${inj[2].replace("_", " / ")}`;
  const pos = /^(Q\*)?pos:(QB|RB|WR|TE)$/.exec(name);
  if (pos) return `${pos[1] ? "Questionable " : ""}${pos[2]}`;
  return name;
}

// ── Sections ─────────────────────────────────────────────────

function whoSuitsUp(a: AvailabilityModel): RuleSection {
  const held = (key: "pre" | "post" | "week1") => a.unlisted?.[key];
  const heldRows: RuleTable["rows"] = [];
  for (const fam of ["tgt", "carry", "pass"] as const) {
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      const v = [held("pre"), held("post"), held("week1")].map((h) => (h?.[fam] as Record<string, number> | undefined)?.[pos]);
      if (v.every((x) => x == null)) continue;
      heldRows.push([`${pos} ${fam === "tgt" ? "targets" : fam === "carry" ? "carries" : "passing"}`, ...v.map((x) => (x == null ? null : `${(x * 100).toFixed(1)}%`))]);
    }
  }
  return {
    key: "suits", title: "Who suits up (stage 9 availability)", note: `${when(a)}. Each player's chance to play; his line is given he plays, mixed over who else might sit.`,
    facts: [
      ["Candidates", `everyone in his team's last game, a starter on this week's chart, a player traded in, anyone from its last ${RECENT_GAMES} games`],
      ["Ruled out under", `${(MIN_PLAY * 100).toFixed(0)}% to play`],
      ["Counted as sure from", `${(MIX_SURE * 100).toFixed(0)}% (his own chance still scales expected points)`],
      ["Flips per offense", `${MAX_FLIPS} at most (closest to 50% first)`],
      ["Out on the final report", `plays ${(a.outRate * 100).toFixed(1)}%`],
      ["Doubtful on the final report", `plays ${(a.doubtfulRate * 100).toFixed(1)}%`],
      ["Designation alone (browser)", Object.entries(a.designation).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join(" · ")],
      ["Active once the inactives are out", `starter ${(a.active.starter * 100).toFixed(1)}%, backup ${(a.active.backup * 100).toFixed(1)}%`],
      ["Durability tag", `games missed hurt over two seasons: under ${(a.durability.edges[0] * 100).toFixed(0)}% durable, ${(a.durability.edges[1] * 100).toFixed(0)}%+ often; miss rate × ${Object.entries(a.durability.lift).map(([k, v]) => `${k} ${v}`).join(" / ")}`],
    ],
    tables: [
      { title: "Chance to play before the inactives (logistic)", note: `Intercept ${a.pre.intercept}; positive = likelier to play.`, head: ["Input", "Coefficient"],
        rows: a.pre.features.map((f, i) => [availabilityFeatureLabel(f), r(a.pre.coef[i])]) },
      ...(a.post ? [{ title: "Once the inactives are out (logistic)", note: `Intercept ${a.post.intercept}.`, head: ["Input", "Coefficient"],
        rows: a.post.features.map((f, i) => [availabilityFeatureLabel(f), r(a.post!.coef[i])]) }] : []),
      { title: "Usage when he plays (× his shares)", head: ["Case", "QB", "RB", "WR", "TE"],
        rows: [
          ...Object.entries(a.usage.back).map(([k, v]) => [`First game back after ${k} missed`, v?.QB ?? null, v?.RB ?? null, v?.WR ?? null, v?.TE ?? null]),
          ...Object.entries(a.usage.hurt).map(([k, v]) => [`Playing through ${availabilityFeatureLabel(`cell:${k}`)}`, v?.QB ?? null, v?.RB ?? null, v?.WR ?? null, v?.TE ?? null]),
        ] },
      { title: "Missing a game k weeks ahead (the Simulator)", head: ["Position", ...Array.from({ length: 8 }, (_, i) => `+${i + 1}`)],
        rows: (["QB", "RB", "WR", "TE"] as const).map((p) => [p, ...(a.missAhead[p] ?? []).map((x) => `${(x * 100).toFixed(1)}%`)]) },
      ...(heldRows.length ? [{ title: "Held back for players the live list misses (stage 10b)", head: ["Line", "Before inactives", "After", "Week 1"], rows: heldRows }] : []),
    ],
  };
}

function teamLayer(t: TeamLayerModel): RuleSection {
  const targets = Object.keys(t.targets);
  const table = (variant: "vegas" | "alone"): RuleTable => {
    const features = [...new Set(targets.flatMap((k) => t.targets[k].models[variant].features))];
    return {
      title: variant === "vegas" ? "Coefficients, + Vegas (per standard deviation of the input)" : "Coefficients, model alone (per standard deviation)",
      note: variant === "vegas" ? "Points start from the implied team total and fit only the correction." : "Weeks without a posted line.",
      head: ["Input", ...targets.map((k) => TARGET_LABEL[k] ?? k)],
      rows: features.map((f) => [teamFeatureLabel(f), ...targets.map((k) => {
        const m = t.targets[k].models[variant];
        const i = m.features.indexOf(f);
        return i < 0 ? null : r(m.beta[i]);
      })]),
    };
  };
  return {
    key: "team", title: "Team layer (stage 4, context stage 8)", note: `${when(t)}. Each offense's numbers per game: a ridge regression per number on both teams' ratings (their earlier games), the situation, weather and the starting QB.`,
    facts: [
      ["Context groups in the model", (t.context?.groups ?? []).join(", ") || "none"],
      ...(t.context ? [
        ["Inexperienced-QB prior", `${t.context.qbK} pseudo-dropbacks of what QBs under ${t.context.qbPriorBelow} career dropbacks did (EPA ${t.context.qbPrior.epa}, sack ${t.context.qbPrior.sack}, INT ${t.context.qbPrior.int})`] as [string, string],
        ["Last season's weight", String(t.context.carry)] as [string, string],
      ] : []),
    ],
    tables: [
      { title: "Each number's fit", head: ["Number", "Half-life (games)", "Last season ×", "Prior (games)", "λ (ridge)", "Team-games", "Vegas start"],
        rows: targets.map((k) => {
          const m = t.targets[k];
          return [TARGET_LABEL[k] ?? k, `${m.params.vegas.halfLife} / ${m.params.alone.halfLife}`, `${m.params.vegas.carry} / ${m.params.alone.carry}`,
            `${m.params.vegas.prior} / ${m.params.alone.prior}`, `${m.models.vegas.lambda} / ${m.models.alone.lambda}`, m.models.vegas.n, m.vegasOffset ? "yes" : "no"];
        }), note: "+ Vegas / alone." },
      table("vegas"),
      table("alone"),
    ],
  };
}

function playerLayer(p: PlayerLayerModel): RuleSection {
  const rateKeys = Object.keys(p.params);
  const priorText = (key: string) => Object.entries(p.priors[key] ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([g, v]) => `${g} ${r(v.mean, 3)}`).join(" · ");
  const fit = p.shareFit?.tgt;
  const mixRows: RuleTable["rows"] = [];
  for (const [kind, parts] of [["rec", ["target share", "red-zone targets", "end-zone targets", "past TD share"]], ["rush", ["carry share", "red-zone carries", "inside-5 carries", "past TD share"]]] as const) {
    for (const [pos, w] of Object.entries(p.tdMix[kind] ?? {})) {
      const scale = p.tdMix.scale?.[kind] as Record<string, number> | undefined;
      mixRows.push([`${kind === "rec" ? "Receiving" : "Rushing"} TDs, ${pos}`, ...w.map((x, i) => `${parts[i]} ${x}`), scale?.[pos] ?? 1]);
    }
  }
  return {
    key: "player", title: "Player layer (stage 5)", note: `${when(p)}. Each player's shares of his team's numbers and his per-touch rates from his own games (this season and last), pulled toward his group's average, then split from the team layer.`,
    facts: [
      ["Refill (teammates out)", `targets × (refilled ÷ usual snaps)^${p.refill.tgt}, carries ^${p.refill.carry}`],
      ["League constants", Object.entries(p.league).map(([k, v]) => `${k} ${r(v)}`).join(" · ")],
      ["A role call moves", ROLE_RATES.map((k) => RATE_LABEL.get(k) ?? k).join(", ")],
    ],
    tables: [
      { title: "Each rate's window", note: "Half-life in his games; last season / another team / another depth tier count that much; k = games of his group's average mixed in. Left hurt / short game back: how much the part he missed counts when a regular plays under 60% of his usual snaps and then misses his team's next game, or in his first game back from one (1 = the game as it was, 0 = only the part he played; blank = 1).",
        head: ["Rate", "Half-life", "Last season ×", "Other team ×", "Other tier ×", "k", "Shape power", "Left hurt ×", "Short game back ×"],
        rows: rateKeys.map((k) => [RATE_LABEL.get(k) ?? k, p.params[k].halfLife, p.params[k].carry, p.params[k].moved, p.params[k].roleChange, p.params[k].k, p.shape[k] ?? null, p.params[k].hurt ?? null, p.params[k].ramp ?? null]) },
      { title: "Group averages (what a rate shrinks to)", note: "Shares by position × depth tier (WR1 = a starter), per-touch rates by position.", head: ["Rate", "Averages"],
        rows: rateKeys.map((k) => [RATE_LABEL.get(k) ?? k, priorText(k)]) },
      ...(fit ? [{ title: "Target-share regression (conditional logit)", note: "share = e^score over the teammates who suit up; score = Σ coefficient × input.", head: ["Input", "Coefficient"],
        rows: fit.features.map((f, i) => [shareFeatureLabel(f), r(fit.coef[i])]) }] : []),
      ...(p.tierWeight ? [{ title: "Depth-tier weights (core splits)", head: ["Share", ...Object.keys(Object.values(p.tierWeight)[0] ?? {})],
        rows: Object.entries(p.tierWeight).map(([k, w]) => [RATE_LABEL.get(k) ?? k, ...Object.keys(Object.values(p.tierWeight!)[0] ?? {}).map((g) => w[g] ?? null)]) }] : []),
      { title: "TD split", note: "Each position's TD share = a mix of these shares, × its scale (stage 10b), renormalized over who suits up.", head: ["TDs", "Part 1", "Part 2", "Part 3", "Part 4", "Scale"], rows: mixRows },
    ],
  };
}

function defenseLayer(p: PlayerLayerModel): RuleSection | null {
  if (!p.defense) return null;
  return {
    key: "defense", title: "Defense by alignment (stage 7)", note: "Each defense's tilt = its real numbers ÷ what the player layer expected of the same players, over its earlier games; the rate × tilt^β.",
    tables: [{ head: ["Tilt", "Half-life (games)", "Last season ×", "k (games of average)", "β", "League bias ÷"],
      rows: Object.entries(p.defense.stats).map(([k, v]) => [k.replace("_", " "), v.halfLife, v.carry, v.k, v.beta, r(v.cal)]) }],
  };
}

function ranges(m: RangesModel): RuleSection {
  const label = (f: string) => FACTOR_LABEL[f as keyof typeof FACTOR_LABEL] ?? f;
  return {
    key: "ranges", title: "Ranges: the simulated games (stage 10)", note: `${when(m)}. Every game simulated: both offenses' realized numbers drawn together, split to players, scored with the league's rules.`,
    facts: [
      ["Bust / boom", "20th / 80th percentile of his simulated games, given he plays"],
      ["Spike", `${SPIKE_RATIO}× his projection and at least ${SPIKE_MIN_POINTS} points`],
      ["Dud", `under ${DUD_RATIO}× his projection, rated when he's projected ${DUD_MIN_PROJECTION}+`],
      ["Split concentration (κ)", `targets ${m.kappa.tgt}, carries ${m.kappa.carry} (higher = shares closer to projected)`],
      ["Early exit", Object.entries(m.exit).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join(" · ")],
      ["Yards shape (gamma)", `receiving ${Object.entries(m.yardShape.rec).map(([k, v]) => `${k} ${v}`).join(", ")}; rushing ${Object.entries(m.yardShape.rush).map(([k, v]) => `${k} ${v}`).join(", ")}`],
      ["TDs tilted to the bigger day", `receiving ^${m.tdPower.rec}, rushing ^${m.tdPower.rush}`],
    ],
    tables: [
      { title: "Spread of each team number (SD of its log)", head: ["Number", "σ"], rows: Object.entries(m.sigma).map(([k, v]) => [label(k), v]) },
      { title: "Correlation within an offense", head: ["", ...FACTORS.map(label)], rows: m.own.map((row, i) => [label(FACTORS[i]), ...row]) },
      { title: "Correlation with the opponent's offense", note: "Rows = his offense, columns = the opponent's.", head: ["", ...FACTORS.map(label)], rows: m.cross.map((row, i) => [label(FACTORS[i]), ...row]) },
    ],
  };
}

function calls(): RuleSection {
  return {
    key: "calls", title: "Your calls (stages 7 and 11)", note: "Never in the model's own line: the line with them is saved beside it and graded on its own.",
    facts: [
      ["Plays / sits", "this week only; plays = sure to suit up (a QB who plays starts), sits = out (teammates refill his snaps)"],
      ["Takes a teammate's role", `his ${ROLE_RATES.map((k) => RATE_LABEL.get(k) ?? k).join(", ")} = the teammate's, at the teammate's depth tier; his per-touch rates stay his`],
      ["More / less work", `× his shares: ${USAGE_CALLS.join(", ")}`],
      ["CB shadow prior", `${SHADOW_PRIOR.covSnaps} coverage snaps / ${SHADOW_PRIOR.targets} targets of the league's outside corners, his games' weight halving every ${SHADOW_PRIOR.halfLife}`],
      ["Outside-corner baseline", `${DEFAULT_CORNER_BASELINE.tgtPerCov} targets a coverage snap, ${DEFAULT_CORNER_BASELINE.ypt} yards a target, ${(DEFAULT_CORNER_BASELINE.catch * 100).toFixed(1)}% caught`],
    ],
  };
}

// ── Stage 14: rest of season, next season ────────────────────

const NEXT_FEATURE_LABEL: Record<string, string> = {
  cur: "this season, per game (pulled toward the position's average)", late: "his last six games, per game", prev: "last season, per game",
  no_prev: "no earlier season", no_prev_cur: "no earlier season × this season", games: "games this season (a 17-game pace)",
  age: "age vs the middle age", age2: "age vs the middle age, squared", cur_age: "this season × age", cur_age2: "this season × age squared",
  second_year: "coming off his rookie season", second_year_cur: "coming off his rookie season × this season", moved: "changed teams",
  moved_cur: "changed teams × this season", vacated: "touches a game opened up at his spots",
  ppg: "points per game this season", prev_games: "games last season",
  sy_late: "coming off his rookie season as a late pick or undrafted (0 through round 2, 1 = undrafted)",
  missed_hurt: "games missed while on a reserve list (injured reserve, PUP)", missed_hurt_ppg: "games missed on a reserve list × points per game",
  sy_capital_missed: "coming off his rookie season: draft capital (1 = the first pick, 0 = undrafted) × games missed",
  rk: "rookies arriving: the draft capital his next team spends at his position that spring (pick 16 = 0.50, 48 = 0.31)",
  rk_cur: "rookies arriving × this season's number",
};
export const nextFeatureLabel = (f: string) => NEXT_FEATURE_LABEL[f] ?? f;

/** The positions the next-season fit keeps a draft slot's line for. */
const rookiePositions = (n: NextSeasonModel) => MODEL_POSITIONS.filter((p) => !!n.pos[p].rookie);

function restOfSeason(a: AvailabilityModel, s: SeasonSimModel): RuleSection {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return {
    key: "ros", title: "Rest of season (stage 14)",
    note: `${when(s)}. Every game still ahead projected from what's known now, with its real opponent; the finish odds simulate the season from those lines.`,
    facts: [
      ["A later week's list", "who played for the team this season and is still on it, the chart's starters, trades; this week's injury report read as of now"],
      ["A healthy player's chance", `1 − the chance of missing a game that many weeks ahead (the table under Who suits up), − ${MISS_PAST_CURVE} a week past week 8; never above his chance this week`],
      ["A hurt player's chance", "he plays this week, or is back by then (the return rates below, by injury type and games already missed) × the same miss rate"],
      ["The season's last week", `× ${LAST_WEEK_PLAY} (starters rested)`],
      ...(s.qbJob ? [["A QB keeping the job", `his chance × (1 − the weekly rate)^weeks ahead; the rate by his line this week: ${s.qbJob.hazard.map((h, i) =>
        `${i === 0 ? `under ${s.qbJob!.edges[0]} points` : i < s.qbJob!.edges.length ? `${s.qbJob!.edges[i - 1]}–${s.qbJob!.edges[i]}` : `${s.qbJob!.edges[i - 1]}+`} ${(100 * h).toFixed(1)}%`).join(", ")}`] as [string, string]] : []),
      ["No line that week", `under a ${pct(ROS_MIN_PLAY)} chance to play it`],
      ["Teammates' absences", `everyone under ${pct(ROS_MIX_SURE)} is mixed in: his line is the average over each of up to ${ROS_MAX_FLIPS} teammates sitting or playing`],
      ["The matchup", "his line (the model alone) ÷ the same line against a league-average opponent with no defense tilts"],
      ["Fantasy-playoff weeks", PLAYOFF_WEEKS.join(", ")],
      ["Finish odds", `${FINISH_SIMS} simulated seasons per scoring; the top ${MODEL_POSITIONS.map((p) => `${FINISH_POOL[p]} ${p}s`).join(", ")} by expected points; top ${FINISH_CUTS.join(" / ")}`],
      ["A missed week carries into the next", `${s.phi} (0 = every week on its own; 1 = out once, out for good)`],
    ],
    tables: [
      ...(s.scale ? [{ title: "× a later week's line, by weeks ahead", note: "Real ÷ projected points of the players who played, 2022–2025: the lines far out ran high (roles fade).",
        head: ["Position", ...AHEAD_BUCKETS.map((b) => `+${b}`)], rows: MODEL_POSITIONS.map((p) => [p, ...(s.scale![p] ?? [])]) }] : []),
      { title: "The season simulation's spreads", note: "How he turns out: one draw per player for the rest of the season (log scale). One game: a + b × his line.",
        head: ["Position", "How he turns out (±)", "One game: a", "b"], rows: MODEL_POSITIONS.map((p) => [p, s.pos[p].talentSd, s.pos[p].weekSd[0], s.pos[p].weekSd[1]]) },
      { title: "Back for the next game, after k games out", head: ["Injury", ...Array.from({ length: 8 }, (_, i) => `${i + 1}`)],
        rows: (["all", ...INJURY_GROUPS] as const).filter((g) => a.returnHazard[g]).map((g) => [g === "all" ? "all injuries" : g.replace("_", " / "), ...a.returnHazard[g]!.slice(0, 8).map((x) => r(x, 2))]) },
    ],
  };
}

function nextSeason(n: NextSeasonModel): RuleSection {
  const perSd = (m: { features: string[]; beta: number[] }, f: string) => { const j = m.features.indexOf(f); return j < 0 ? null : r(m.beta[j], 3); };
  return {
    key: "next", title: "Next season (stage 14)",
    note: `${when(n)}. Each stat per game played next season is its own ridge regression per position; expected games is another. Veterans only (4+ games): a rookie's first season is the Rookies section's.`,
    facts: [
      ["Who gets a line", `${NEXT_MIN_GAMES}+ games this season${n.lost ? "; a veteran who lost the season to injury, from the season before it" : ""}${rookiePositions(n).length ? `; and a rookie taken in rounds 1–2 at ${rookiePositions(n).join(" or ")} with fewer, or none, from his draft slot's line` : ""}`],
      ...(n.lost ? [["A lost season", `a veteran on a reserve list with under ${NEXT_MIN_GAMES} games, who has missed ${NEXT_MIN_GAMES} or more of his team's, is read from the season before it (${n.lost.minGames}+ games there), at the age he comes back at. Each stat × what players who lost a season went on to post next to that line: ${MODEL_POSITIONS.map((p) => `${p} ${n.lost!.rate[p].toFixed(2)}`).join(", ")} (from ${MODEL_POSITIONS.map((p) => `${n.lost!.n[p]} ${p}s`).join(", ")}; running backs and receivers are fitted together, quarterbacks and tight ends together). While the season is still being played the markdown counts for his missed games ÷ ${LOST_FULL_MISSED}. His games: the games fit, with the games he did play, last season's line for how good he is, and every missed game an injury`] as [string, string]] : []),
      ...(rookiePositions(n).length ? [["A short rookie year", `${rookiePositions(n).join(" and ")} taken in the first ${n.pos[rookiePositions(n)[0]].rookie!.maxPick} picks: his own games count for games ÷ ${n.pos[rookiePositions(n)[0]].rookie!.full} of each stat, the rest is what second-year players drafted where he was went on to post (a pick above the ${n.pos[rookiePositions(n)[0]].rookie!.topPick ?? 1}th reads as that one). From ${n.pos[rookiePositions(n)[0]].rookie!.full} games on the line is all his own. Quarterbacks and tight ends are read from their own games only: tested, the blend didn't help them`] as [string, string]] : []),
      ["This season's number", `pulled toward the position's average by ${SHRINK_GAMES} games' worth; "late" = his last ${LATE_GAMES} games`],
      ["Middle ages", MODEL_POSITIONS.map((p) => `${p} ${AGE_MID[p]}`).join(", ")],
      ["Everything else on his line", "first downs, sacks, 2-point tries and fumbles follow their parent stat at this season's ratio"],
      ["Expected games", "this season's games (a season in progress at its 17-game pace), his points per game, his age, last season's games"],
      ...(n.rookiesIn ? [["Rookies arriving", `the draft capital his next team spends at his position that spring, in every position's fit. The real picks once the class's draft is in; before it, your depth chart's draft adds in that room (an add tied to a pick on the team's strip = that pick's projected number while the team holds it; otherwise Round 1 = pick 16, Round 2 = 48, Round 3 = 80, Day 3 = 160); else the position's average (${MODEL_POSITIONS.map((p) => `${p} ${n.rookiesIn!.mean[p].toFixed(2)}`).join(", ")})`] as [string, string]] : []),
      ...(n.chart ? [["Your depth chart", `a player in a room you ordered (Players → Depth Charts) gets his place (the starter, the next two, below that) read by a second fit trained on the real Week-1 charts: his line is (1 − w) × the line above + w × that fit's. w: ${MODEL_POSITIONS.map((p) => `${p} ${n.chart!.trust[p]}`).join(", ")}. Measured on 2022–2025 with a chart wrong about some players: at QB half weight keeps most of the gain; the RB, WR and TE order didn't make lines better, so it isn't read. A player your chart sends to another team is projected there`] as [string, string]] : []),
    ],
    tables: [
      ...MODEL_POSITIONS.map((p) => ({
        title: `${p}: each stat's coefficients (per standard deviation of the input)`, head: ["Input", ...NEXT_COMPONENTS[p]],
        rows: NEXT_FEATURES.map((f) => [nextFeatureLabel(f), ...NEXT_COMPONENTS[p].map((stat) => perSd(n.pos[p].stats[stat], f))]),
      })),
      { title: "Expected games (per standard deviation of the input)", head: ["Input", ...MODEL_POSITIONS],
        rows: [["average (the intercept)", ...MODEL_POSITIONS.map((p) => r(n.pos[p].games.intercept, 2))], ...GAMES_FEATURES.map((f) => [nextFeatureLabel(f), ...MODEL_POSITIONS.map((p) => perSd(n.pos[p].games, f))])] },
      { title: "Age curves", note: "Next season's points per game for the same season's line at each age ÷ the same at the middle age.",
        head: ["Age", ...MODEL_POSITIONS], rows: n.pos.QB.curve.map((c) => [c.age, ...MODEL_POSITIONS.map((p) => n.pos[p].curve.find((x) => x.age === c.age)?.mult ?? null)]) },
    ],
  };
}

const ROOKIE_INPUT: Record<string, string> = {
  vac: "work that left his room, net of veterans who came", top: "the best veteran there (points a game)", wt_late: "weight, past round 1",
  age: "age", held: "the share his room's veterans hold", ahead: "same-position rookies drafted ahead of him", vol: "the team's volume",
};
const CURVE_PICKS: readonly (number | null)[] = [1, 5, 10, 20, 32, 50, 64, 100, 140, 200, 250, null];

function rookies(m: RookieModel, weekly: RookieWeeklyModel | undefined): RuleSection {
  const pts = (st: Record<string, number>, p: (typeof MODEL_POSITIONS)[number]) => computeLeagueFpts(st, DEFAULT_SCORING, p);
  const line = (p: (typeof MODEL_POSITIONS)[number], pick: number | null) => projectRookie(m, { pos: p, pick, age: null, ahead: 0, room: null });
  const key: Record<(typeof MODEL_POSITIONS)[number], string> = { QB: "pass_att", RB: "rush_att", WR: "rec_tgt", TE: "rec_tgt" };
  const extra = (f: { features: string[]; beta: number[] }, asPct: boolean) => f.features
    .map((name, j) => ({ name, b: f.beta[j] })).filter((x) => ROOKIE_INPUT[x.name] && Math.abs(x.b) > 1e-6)
    .map((x) => `${ROOKIE_INPUT[x.name]} ${asPct ? `${x.b >= 0 ? "+" : "−"}${Math.abs(100 * (Math.exp(x.b) - 1)).toFixed(0)}%` : `${x.b >= 0 ? "+" : "−"}${Math.abs(x.b).toFixed(2)}`}`).join("; ") || "the pick alone";
  return {
    key: "rookies", title: "Rookies (stage 16)",
    note: `Fitted ${m.builtAt.slice(0, 10)} on the ${m.trainedOn[0]}–${m.trainedOn[m.trainedOn.length - 1]} draft classes, an older class counting half every 2 classes (rookies do more than they did). A first-year player's line comes from where he was drafted and the room he joined; before the draft, from his place on the consensus big board with no team.`,
    facts: [
      ["The capital curve", `each stat per game he plays = e^(a line in ln pick), straight between pick ${CURVE_KNOTS.RB[0]} and ${CURVE_KNOTS.RB[1]} for RB / WR / TE and between ${CURVE_KNOTS.QB[0]} and ${CURVE_KNOTS.QB[1]} for QBs (a first-round QB is drafted to start); an undrafted rookie has his own level`],
      ["A pick earlier than any fitted", `reads as the earliest one: ${MODEL_POSITIONS.filter((p) => CURVE_FLOOR[p] > 1).map((p) => `${p} pick ${CURVE_FLOOR[p]}`).join(", ")}`],
      ["Expected games", "games of 17 from the same curve (healthy or not, playing or not), as a share between 0 and 1"],
      ["A projected pick (before the draft)", "the picks within 25% of his consensus place, averaged; past pick 257, or not on the consensus board, undrafted; no team, the average room"],
      ["The room", "read from last season and today's rosters: the share of the team's carries (backs), targets (catchers) or pass attempts (QBs) that left, net of the veterans who came, and the best veteran still there"],
      ["A tight end's weight", `read past pick ${WEIGHT_FROM_PICK} only (a first-round tight end was drafted to catch passes whatever he weighs); the average drafted TE weighs ${Math.round(m.pos.TE.wt)} lb`],
      ["Range", `his points a game × the 20th / 50th / 80th percentile of real ÷ projected among rookies with 4+ games, held out; picks 1–${EARLY_PICK} and later picks apart`],
      ["Hit chance", `a top-${m.pos.QB.hit.cut} (QB, TE) or top-${m.pos.RB.hit.cut} (RB, WR) season at his position by points a game (8+ games) within three years`],
      ["Years 2 and 3", "the same curve fitted on second and third seasons, from the pick alone (what players drafted there went on to do)"],
      ["In the Simulator", `his points a game × expected games ÷ ${ROOKIE_FULL_GAMES} (never above his points a game): a rookie plays the games he's expected to`],
      ["What didn't earn a place (held-out classes 2019–2025)", "age, the team's volume, a second rookie in the room, the 40, and the room weighted by where he really lined up as a rookie (a perfect read of his role)"],
    ],
    tables: [
      ...MODEL_POSITIONS.map((p) => ({
        title: `${p}: the curve in the average room (default scoring)`,
        note: `Beside the pick: ${extra(m.pos[p].stats[key[p]], true)} on his ${key[p] === "pass_att" ? "attempts" : key[p] === "rush_att" ? "carries" : "targets"} a game per standard deviation; games: ${extra(m.pos[p].games, false)} (log-odds).`,
        head: ["Pick", "Points a game", "Games", "Season", "Hit chance", "Year 2 a game", "Year 3 a game"],
        rows: CURVE_PICKS.map((pick) => {
          const l = line(p, pick), ppg = pts(l.st, p);
          return [pick == null ? "undrafted" : pick, r(ppg, 1), r(l.games, 1), r(ppg * l.games, 0), `${Math.round(100 * l.hit)}%`, r(ppg * l.later[0].mult, 1), r(ppg * l.later[1].mult, 1)];
        }),
      })),
      { title: "Range: × his points a game (bust / median / boom)", head: ["Position", `Picks 1–${EARLY_PICK}`, "Later picks"],
        rows: MODEL_POSITIONS.map((p) => [p, m.pos[p].range.early.map((x) => `×${x.toFixed(2)}`).join(" / "), m.pos[p].range.late.map((x) => `×${x.toFixed(2)}`).join(" / ")]) },
      ...(weekly ? [{
        title: "In season: × a rookie's weekly line, by draft round and week",
        note: `Real ÷ projected points of the rookies who played, ${weekly.trainedOn[0]}–${weekly.trainedOn[weekly.trainedOn.length - 1]} (the weekly model doesn't know where a player was drafted), each cell pulled toward 1 by ${FACTOR_PRIOR} player-games. RB / WR / TE, and first-round QBs. It corrects the average: held out, rookies' lean went from −0.32 points to 0 and the miss didn't change.`,
        head: ["Drafted", ...ROOKIE_PHASES.map((ph) => `Weeks ${ph}`)],
        rows: ROOKIE_BANDS.map((b) => [b === "UDFA" ? "undrafted" : b.replace("R", "round ").replace("-", "–"), ...ROOKIE_PHASES.map((ph) => `×${weekly.factor[b][ph].toFixed(2)} (${weekly.n[b][ph]})`)]),
      }] : []),
    ],
  };
}

// ── Model value and jumps (stage 17) ─────────────────────────

const VALUE_AGES = [22, 24, 26, 28, 30, 32, 34];

function modelValueSection(m: ModelValueModel): RuleSection {
  return {
    key: "value", title: "Model value, buy / sell, breakouts (stage 17)",
    note: `The Data Hub's Model vs Market tab, Power Rankings' ROS / Playoffs / Next Yr columns, Waiver Watch's Breakout badge, the To-Do pickup and the Alert Hub's model-jump alerts. Later seasons ${when(m)}.`,
    facts: [
      ["Seasons", "the rest of this season (the rest-of-season lines × each week's chance to play), next season (points a game × expected games), then the 3 seasons after it: next season × the ratio in the table below by position and age"],
      ["Replacement", "per position, the best player left once every team fills its starting lineup from the whole pool (the league's slots, flexes and Superflex); seasons after next use next season's level"],
      ["Points above replacement", "counted with the season's spread (lognormal around the expected points: E[max(0, points − replacement)]), so a player projected at replacement keeps some value"],
      ["Dynasty", `this season's rest + each later season, each × ${VALUE_DECAY} of the one before (the D5 Dynasty weights, 40 / 35 / 25)`],
      ["Redraft", "this season's rest in season, next season otherwise"],
      ["Scale", "× one number so the players the model values are worth together what the market (FantasyCalc, league-adjusted) gives them"],
      ["Buy / sell", `a gap of at least ${GAP_MIN.toLocaleString()} and ${Math.round(GAP_SHARE * 100)}% of the larger side, on a player either side has at ${GAP_FLOOR_VALUE.toLocaleString()}+; "Short season" under ${SHORT_SEASON_GAMES} games this season`],
      ["Model jump (breakout)", `his line for the week ahead (default scoring, given he plays) vs his average over the weeks ${JUMP_BASE_FROM}–${JUMP_BASE_TO} before it (${JUMP_MIN_BASE_WEEKS}+ of them): up = +${JUMP_MIN_POINTS} points, ×${JUMP_UP_RATIO}+ and ${JUMP_FLOOR}+ now; down = −${JUMP_MIN_POINTS}, ×${JUMP_DOWN_RATIO} or less from ${JUMP_FLOOR}+`],
      ["To-Do pickup", "the best free agent breaking out in a league, one per league, not where your playoff odds are under 5%"],
    ],
    tables: [
      {
        title: "Later seasons ÷ next season, by age next September",
        note: "Σ points in each later season ÷ Σ points next season, players with 50+ points over 4+ games the season before (retirements and lost jobs count as what they scored), smoothed by age.",
        head: ["Age", ...MODEL_POSITIONS.map((p) => `${p} +1 / +2 / +3`)],
        rows: VALUE_AGES.map((age) => [age, ...MODEL_POSITIONS.map((p) => {
          const row = m.pos[p].later.find((l) => l.age === age);
          return row ? row.k.map((k) => k.toFixed(2)).join(" / ") : null;
        })]),
      },
      {
        title: "Spread (log scale)",
        head: ["Position", "Next season", "Wider each season after"],
        rows: MODEL_POSITIONS.map((p) => [p, r(m.pos[p].sigmaNext, 2), r(m.pos[p].sigmaYear, 2)]),
      },
    ],
  };
}

/** Every section of the rules popout. */
export function modelRules(m: ModelFiles): RuleSection[] {
  return [
    whoSuitsUp(m.availability), teamLayer(m.team), playerLayer(m.player), defenseLayer(m.player), ranges(m.ranges), calls(),
    m.seasonSim ? restOfSeason(m.availability, m.seasonSim) : null, m.nextSeason ? nextSeason(m.nextSeason) : null,
    m.rookies ? rookies(m.rookies, m.rookieWeekly) : null, m.modelValue ? modelValueSection(m.modelValue) : null,
  ].filter((s): s is RuleSection => s != null);
}
