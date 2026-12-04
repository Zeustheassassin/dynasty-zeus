// ============================================================
// League dues paid ahead (stage 28a of the 2026-11-30 Trade Finder rework
// plan). Pure: the Management Hub's row for a league in; the generator's
// `dues` input out (./tradeBoard.ts LeagueDues, duesSeasons).
// ============================================================
// The user, 2026-12-02: "I personally rarely trade my draft picks if they are
// more than a year out because we generally have to pay for years that picks
// are traded from. If it's $25 a year … we generally pay for a year in
// advance but not 2 years in advance. So if you have me trading a 2029 1st
// rounder for a guy I probably am forced to pay both 2028 and 2029 which just
// isn't worth it to me … It also will deter other owners sometimes."
//
// What the Management Hub holds per league (league_management):
//
//   picks_traded   read here as "this league makes an owner pay for the
//                  season of a pick he trades" (ticked in 30 of the user's 37
//                  leagues on 2026-12-02). Unticked on a saved row = no such
//                  rule: nothing is counted. No row at all = the rule is
//                  assumed (the user's "generally")
//   paid_<year>    a season the user has already paid: it costs nothing more
//   amount         the dues, in dollars
//
// A season of dues is turned into value at `perDollar` (generator.json
// `dues`): $25 counts as 1,500, about what a late second-round pick is worth.
// It is a price, not a wall, and a call, not a fit: the dues are owed anyway
// if the user stays, so what is priced is tying the money up early in a
// league that may not last. Counted once a season, however many picks of that
// season move.
//
// Which picks count (the user, 2026-12-03, asked which of the two rules was
// right: "make it when they traded a 1st and 2nd for both"): only the giver's
// own 1st or 2nd (tradeBoard.ts duesPickSeasons, PICK_DUES_ROUNDS in
// ../money/dues.ts), the rule the Management screen reads who owes by. Until
// then any pick given counted here, own or acquired, any round.
//
// The other owner's side ("it also will deter other owners sometimes") was
// counted at half in stage 28a and is not counted since stage 27b: on the
// user's own offers an owner asked for a pick two or more seasons out said
// yes at least as often as to any other offer (scripts/model/fit-acceptance.ts,
// "A pick two or more seasons out"). The share is generator.json's
// `dues.otherShare`.
// ============================================================

import type { LeagueMgmtRow } from "../../types";
import { GENERATOR_MODEL, type GeneratorModel, type LeagueDues } from "./tradeBoard";

/** "$25", "25.00", "25 / yr" → 25. Null when the cell holds no number. */
export function duesAmount(raw: string | null | undefined): number | null {
  const m = String(raw ?? "").replace(/,/g, "").match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** What the league's dues come to for the generator. Null: the league has no rule on dues for traded picks. */
export function leagueDues(row: LeagueMgmtRow | null | undefined, model: GeneratorModel = GENERATOR_MODEL): (LeagueDues & { amount: number; known: boolean }) | null {
  if (row && row.picks_traded === false) return null;
  const read = duesAmount(row?.amount);
  const amount = read ?? model.dues.amount;
  if (!(amount > 0)) return null;
  return {
    perSeason: Math.round(model.dues.perDollar * amount),
    paid: (season) => row?.[`paid_${season}`] === true,
    amount,
    known: read != null,
  };
}

/** "2028" / "2028 and 2029" / "2028, 2029 and 2030". */
export function seasonList(seasons: readonly number[]): string {
  if (seasons.length <= 1) return seasons.join("");
  return `${seasons.slice(0, -1).join(", ")} and ${seasons[seasons.length - 1]}`;
}
