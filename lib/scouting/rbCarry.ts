// What a charted RB carry says about its own play: the user's two bars, and whether it was run on short
// yardage, and the four run splits a back's carries are read by. Pure; no imports, so the score models, the
// play-by-play reader, the board and the public player page can all read it.
//
// Since migration 147 a carry keeps its line from the play-by-play: the down, the yards to go and what the run
// gained (rb_plays.down / distance / yards; NULL on a carry with no line). That splits "short yardage" in two:
//
//   - the SITUATION: 3 or fewer to go, whatever the run then did. Known before the snap.
//   - the TAG (rb_plays.short_yardage), by the user's rule of 2026-12-30: the situation AND a gain under his
//     normal 4-yard bar. "if a guy breaks like a 30 yarder on a 'short distance/goaline' run i want it to not
//     have the short distance tag. I basically use the short distance tag as a way to say hey this guy
//     technically had a successfull run but it was also technically under my normal 4 yard metric." A failed
//     run keeps it, a 3-yard gain on 3rd & 2 keeps it, a 5-yard gain on 3rd & 2 loses it "and just counts as a
//     normal successful run". 3rd/4th down is untouched: "all third downs will always keep a 3rd down tag".
//
// RB SRAE judges a carry by the tag (tagCorrection.ts: his call, "the scores should follow the new tag"), and
// learns how much easier short yardage is from the situation. Anything that asks how a back does WHEN it is
// short yardage (the Run Stuff evening, the goal-line role, the shared page's split) reads the situation, so a
// back who breaks a short-yardage run long isn't counted as not having converted it.

/** The user's rule (2026-12-23): a run of this many yards is a success… */
export const SUCCESS_YARDS = 4;
/** …and short yardage / goal line is this many yards to go or fewer, on any down. */
export const SHORT_YARDAGE_TO_GO = 3;

/** The Short yardage tag a carry's line sets: 3 or fewer to go and under the 4-yard bar. */
export function shortYardageTag(distance: number, yards: number): boolean {
  return distance <= SHORT_YARDAGE_TO_GO && yards < SUCCESS_YARDS;
}

interface CarrySituation {
  short_yardage?: boolean | null;
  distance?: number | null;
}

/**
 * Whether a carry was run with 3 or fewer to go: true / false, or null when nothing says (charted before the
 * tags, with no line from the play-by-play). The saved yards to go answers it; without them the tag does (a
 * tagged carry is always one, and an untagged carry with no line was charted by hand as not one).
 */
export function shortYardageSituation(row: object): boolean | null {
  const r = row as CarrySituation;
  if (r.short_yardage === true) return true;
  if (typeof r.distance === "number") return r.distance <= SHORT_YARDAGE_TO_GO;
  return r.short_yardage == null ? null : false;
}

// ── The run splits ───────────────────────────────────────────
//
// The user, 2026-12-30: the two blocking schemes and the two directions, each one two of the four run types,
// with a success rate and a yards per carry apiece. Read side by side: high success with middling yards "means
// hes just clearing the bar everytime", low success with high yards "he doesnt win them alot but when he does he
// takes them to the house". No loaded-box split, his call: where a back meets the loaded box (the red zone or
// his own 20) sets the yards there more than he does.
//
// One place for the four splits and their counts, so the prospect report (overviewStats.ts), the RB stats table
// and the shared player page all show the same numbers.

export type RBRunSplitKey = "zone" | "gap" | "in" | "out";

export const RB_RUN_SPLITS: readonly { key: RBRunSplitKey; label: string; what: string; types: readonly string[] }[] = [
  { key: "zone", label: "Zone", what: "zone runs", types: ["inside_zone", "outside_zone"] },
  { key: "gap", label: "Man / gap", what: "man / gap runs", types: ["inside_man_gap", "outside_man_gap"] },
  { key: "in", label: "Inside", what: "inside runs", types: ["inside_zone", "inside_man_gap"] },
  { key: "out", label: "Outside", what: "outside runs", types: ["outside_zone", "outside_man_gap"] },
];

/** Carries a split needs before it is ranked (the user, 2026-12-30: "how about 15"). For yards per carry they
 *  are the carries that have their yards (rb_plays.yards, migration 147). */
export const RB_SPLIT_MIN_CARRIES = 15;

export interface RunSplitTotals {
  key: RBRunSplitKey;
  label: string;
  /** "zone runs", for a sentence. */
  what: string;
  /** Carries in the split, and those marked a success. */
  carries: number;
  won: number;
  /** The carries that kept their yards from the play-by-play, and the yards on them (a loss counts against). */
  yardCarries: number;
  yards: number;
}

interface SplitPlay {
  run_type?: string | null;
  success?: boolean | null;
  yards?: number | null;
}

/** A back's four run splits, in RB_RUN_SPLITS order. Takes his plays as they are: only the four run types count. */
export function rbRunSplitTotals(plays: readonly SplitPlay[]): RunSplitTotals[] {
  return RB_RUN_SPLITS.map(({ key, label, what, types }) => {
    let carries = 0, won = 0, yardCarries = 0, yards = 0;
    for (const p of plays) {
      if (!p.run_type || !types.includes(p.run_type)) continue;
      carries++;
      if (p.success === true) won++;
      if (typeof p.yards === "number") {
        yardCarries++;
        yards += p.yards;
      }
    }
    return { key, label, what, carries, won, yardCarries, yards };
  });
}

/** Yards per carry of a split; null before any of its carries has its yards. */
export const yardsPerCarry = (t: Pick<RunSplitTotals, "yardCarries" | "yards">): number | null =>
  t.yardCarries > 0 ? t.yards / t.yardCarries : null;
