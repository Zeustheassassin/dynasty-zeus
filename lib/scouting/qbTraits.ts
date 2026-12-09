// QB trait grades: seven overall grades the user gives a quarterback off the
// tape, each moving his AE Score by a fixed amount (the user, 2026-12-09:
// "I want there to be 7 Traits that effect QB AE Score. ALWAYS").
//
// One grade per trait for the whole prospect, not per game (prospects.qb_traits,
// migration 136), entered on his board's Chart Game tab. Each grade is one of
// seven levels, Weak (1) to Gold (7), and each trait has its own value per
// level, straight from the user's sheet. Above Avg (4) is 0 on every trait.
//
// The values add up and the total goes onto the AE Score after everything else
// (like the middle-of-the-field adjustment), so the Dynasty Score and Dynasty+
// carry it too. A trait he hasn't been graded on counts 0, the way the user's
// sheet adds them (Rocco Becht, graded on arm strength only, totals -0.40); the
// board marks a QB who's missing any, so a 0 from a blank never passes for a
// grade.

export const QB_TRAIT_KEYS = [
  "toughness",
  "arm_elasticity",
  "creation_capacity",
  "pocket_management",
  "arm_strength",
  "decision_making",
  "processing",
] as const;

export type QBTraitKey = (typeof QB_TRAIT_KEYS)[number];

/** A grade per trait, 1 (Weak) to 7 (Gold). A missing key = not graded. */
export type QBTraitGrades = Partial<Record<QBTraitKey, number>>;

export const QB_TRAIT_LABEL: Record<QBTraitKey, string> = {
  toughness: "Toughness",
  arm_elasticity: "Arm Elasticity",
  creation_capacity: "Creation Capacity",
  pocket_management: "Pocket Management",
  arm_strength: "Arm Strength",
  decision_making: "Decision Making",
  processing: "Processing",
};

/** The seven levels, grade 1 to 7. */
export const QB_TRAIT_LEVELS = ["Weak", "Below Avg", "Avg", "Above Avg", "Elite", "Blue Chip", "Gold"] as const;
export const QB_TRAIT_MIN = 1;
export const QB_TRAIT_MAX = QB_TRAIT_LEVELS.length;

/** AE Score points per grade, Weak → Gold (the user's sheet, 2026-12-09). */
export const QB_TRAIT_VALUES: Record<QBTraitKey, readonly number[]> = {
  toughness:         [-0.20, -0.10, -0.01, 0, 0.01, 0.02, 0.03],
  arm_elasticity:    [-0.09, -0.06, -0.03, 0, 0.03, 0.06, 0.09],
  creation_capacity: [-0.18, -0.12, -0.06, 0, 0.06, 0.12, 0.18],
  pocket_management: [-0.15, -0.10, -0.05, 0, 0.05, 0.10, 0.15],
  arm_strength:      [-0.60, -0.40, -0.20, 0, 0.10, 0.20, 0.30],
  decision_making:   [-0.15, -0.10, -0.05, 0, 0.05, 0.10, 0.15],
  processing:        [-0.15, -0.10, -0.05, 0, 0.05, 0.10, 0.15],
};

const isGrade = (g: unknown): g is number =>
  typeof g === "number" && Number.isInteger(g) && g >= QB_TRAIT_MIN && g <= QB_TRAIT_MAX;

/** The saved grades, keeping only known traits with a whole grade 1–7 (the column is free-form jsonb). */
export function readQBTraits(raw: unknown): QBTraitGrades {
  const out: QBTraitGrades = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const k of QB_TRAIT_KEYS) if (isGrade(r[k])) out[k] = r[k];
  return out;
}

/** What one grade is worth on the AE Score. */
export function traitValue(key: QBTraitKey, grade: number): number {
  return isGrade(grade) ? QB_TRAIT_VALUES[key][grade - 1] : 0;
}

/** The traits he has no grade on, in the sheet's order. */
export function missingQBTraits(raw: unknown): QBTraitKey[] {
  const g = readQBTraits(raw);
  return QB_TRAIT_KEYS.filter((k) => g[k] == null);
}

export interface QBTraitAdjustment {
  /** "5 of 7 graded" or "all 7 graded". */
  label: string;
  /** The sum, in AE Score points (rounded to the cent, as the sheet's are). */
  value: number;
  /** How many of the seven he's graded on. */
  graded: number;
}

/** His trait total for the AE Score. Every QB gets one; with nothing graded it's 0 and says so. */
export function qbTraitAdjustment(raw: unknown): QBTraitAdjustment {
  const g = readQBTraits(raw);
  let sum = 0;
  let graded = 0;
  for (const k of QB_TRAIT_KEYS) {
    const v = g[k];
    if (v == null) continue;
    sum += traitValue(k, v);
    graded++;
  }
  const label = graded === QB_TRAIT_KEYS.length
    ? `all ${graded} graded`
    : graded === 0 ? "none graded yet" : `${graded} of ${QB_TRAIT_KEYS.length} graded`;
  return { label, value: Math.round(sum * 100) / 100, graded };
}
