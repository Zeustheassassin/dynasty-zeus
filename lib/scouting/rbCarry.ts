// What a charted RB carry says about its own play: the user's two bars, and whether it was run on short
// yardage. Pure; no imports, so the score models, the play-by-play reader and the board can all read it.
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
