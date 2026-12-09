// ============================================================
// The title-odds guide: what a change in lineup points does to this season's
// title odds, in two parts (2026-12-08). Pure.
// ============================================================
// The user, on a Finder card that read "Title odds 18% → 35%" over a
// Simulator preview of 25.7% → 27.9%: "Why is the simulator showing different
// results". Until then the guide was one curve: a team's title odds × e^(beta
// × its change ÷ the league's average lineup), with the beta of a season
// before any game is played (direction.json `beta.now`, 12.69). A season under
// way isn't that season: a team that is already in can't gain from making the
// playoffs, and a team with a bye has two games to win, not three. Measured
// against the Simulator on the user's 36 leagues (scripts/model/
// title-guide-measure.ts), the one curve read almost twice the Simulator's
// change in the last week of the regular season.
//
// Title odds = playoff odds × the chance of winning the bracket once in.
//   playoff odds   move on the log-odds scale by kappa × the change in lineup
//                  points over the regular-season weeks left (a share of the
//                  league's average lineup). kappa grows with the weeks left
//                  (`kappa.one` × weeks ^ `kappa.power`): more games for the
//                  points to win. A team that is in or out already doesn't
//                  move.
//   bracket chance × e^(bracket beta × the change in the fantasy-playoff
//                  weeks), the bracket beta = `bracket.a` + `bracket.b` ×
//                  ln(1 ÷ the bracket chance): a team with more games to win,
//                  or closer ones, moves more; the favorite with a bye less.
//   seeding        the regular-season weeks left also move the bracket chance
//                  itself (a better seed, a bye): × e^(`seed` × √(weeks left −
//                  1) × the change over those weeks). Nothing in the last
//                  regular-season week (2026-12-09): by then the seeds are all
//                  but set. Fitted freely for each number of weeks left, the
//                  term's whole coefficient read 0.05 with one week left
//                  (1.2 / 2.6 / 3.9 with 4 / 7 / 11), and no more than 0.2 even
//                  for a team whose bye was still open. Until the refit it was
//                  `seed` × √weeks left, 1.25 in the last week: the fit then
//                  read the full lineup's change for both parts, so the term
//                  was standing in for the bracket's.
// The league is then made to add up to what it added up to before.
//
// The numbers are fitted by scripts/model/fit-title-guide.ts on the
// Simulator's own change in lineup points, at five points of a season (before
// it, weeks 4, 8 and 11 as set-back states, and the last regular-season week).
// Since 2026-12-09 the fit reads that change in the same two parts the engine
// hands over here: what a team fields over the regular-season weeks left
// (`regular`) and in the playoff rounds (`bracket`), simulateLeague's
// `fielded`. They differ for a player who plays only some of the weeks left.
// A guide still: the engine and the Simulator read a player's points from
// different lines, so the card and the Simulator preview differ by that much
// whatever the curve.
// ============================================================

import titleGuideJson from "./models/titleGuide.json";

export interface TitleGuideModel {
  builtAt: string;
  /** Playoff log-odds moved per share of the league's average lineup: `one` × (regular-season weeks left) ^ `power`. */
  kappa: { one: number; power: number };
  /** The bracket beta: `a` + `b` × ln(1 ÷ the bracket chance), the chance never read under `floor`. */
  bracket: { a: number; b: number; floor: number };
  /** Seeding: what the regular-season weeks left add to the bracket chance itself (a better seed, a bye), per share
   *  of the league's average lineup × √(weeks left − 1): nothing in the last week. Absent = none. */
  seed?: number;
  notes?: Record<string, unknown>;
}

export const TITLE_GUIDE_MODEL = titleGuideJson as unknown as TitleGuideModel;

export interface TitleGuideTeam {
  id: number;
  /** This season's title and playoff odds before the change, percent. */
  title: number;
  playoff: number;
  /** The change in lineup points a week as a share of the league's average lineup: over the regular-season weeks
   *  left, and in the fantasy-playoff weeks. */
  regular: number;
  bracket: number;
}

/** Playoff odds (percent) after the log-odds move by `shift`. A team that is in or out already stays there. */
export function playoffOddsAfter(playoff: number, shift: number): number {
  const q = playoff / 100;
  if (!(q > 0.0005) || !(q < 0.9995) || shift === 0) return playoff;
  return 100 / (1 + Math.exp(-(Math.log(q / (1 - q)) + shift)));
}

/** kappa for the regular-season weeks left (0 once the regular season is over). */
export function kappaAt(weeksLeft: number, model: TitleGuideModel = TITLE_GUIDE_MODEL): number {
  return weeksLeft > 0 ? model.kappa.one * Math.pow(weeksLeft, model.kappa.power) : 0;
}

/** The seeding term's coefficient on the regular-season change: `seed` × √(weeks left − 1), nothing in the last week. */
export function seedingAt(weeksLeft: number, model: TitleGuideModel = TITLE_GUIDE_MODEL): number {
  return weeksLeft > 1 ? (model.seed ?? 0) * Math.sqrt(weeksLeft - 1) : 0;
}

/**
 * Every team's title odds (percent) after the changes in lineup points, the league adding up to what it did before.
 * `weeksLeft`: regular-season weeks still to play (the whole regular season before it starts).
 * `seeding`: the seeding term's coefficient, the model's own unless the fit is checking its shape.
 */
export function titleOddsAfter(
  teams: readonly TitleGuideTeam[], weeksLeft: number, model: TitleGuideModel = TITLE_GUIDE_MODEL, seeding: number = seedingAt(weeksLeft, model),
): Map<number, number> {
  const kappa = kappaAt(weeksLeft, model);
  const seed = seeding;
  const raw = new Map<number, number>();
  let before = 0, after = 0;
  for (const t of teams) {
    let v = 0;
    if (t.title > 0) {
      // Playoff odds under the title odds (a rounded or missing reading) are read as the title odds: once in, the
      // title is certain.
      const playoff = t.playoff > 0 ? Math.max(t.playoff, t.title) : t.title;
      const chance = Math.min(1, t.title / playoff);
      const beta = model.bracket.a + model.bracket.b * Math.log(1 / Math.max(chance, model.bracket.floor));
      v = playoffOddsAfter(playoff, kappa * t.regular) * chance * Math.exp(beta * t.bracket + seed * t.regular);
    }
    raw.set(t.id, v);
    before += Math.max(0, t.title);
    after += v;
  }
  const out = new Map<number, number>();
  for (const [id, v] of raw) out.set(id, after > 0 ? (before * v) / after : 0);
  return out;
}
