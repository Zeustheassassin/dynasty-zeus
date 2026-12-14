// ============================================================
// Compensatory picks in the coming draft (follow-up to D8b of the 2026-12-13
// depth chart picks plan). Pure, client-safe. The user, 12/14: "Its not
// showing the Comp Picks for teams. which it needs to do that".
// ============================================================
// The NFL awards the 32 compensatory picks (rounds 3–7, for free agents lost)
// and the Resolution JC-2A picks (end of round 3, for minority coaches and
// executives hired away) in March. Before then only projections exist, so the
// picks come from OverTheCap's compensatory picks table (the same site as the
// contracts), its rows in draft order: team, round, the departure that earns
// the pick. Rows past the 32-pick limit (class "excess-compensatory") aren't
// awarded and are skipped. OverTheCap titles the table "Projected" even after
// the awards (its 2026 table still did on 12/14), so every pick read from it
// is shown as its projection.
//
// Places: each round's comp picks come after its 32 regular picks, in the
// table's order, so a comp pick is slot 33, 34, … of its round and every pick
// of a later round moves down by the comp picks before it.
//
// Identity: a team can hold its own pick and comp picks in one round (GB held
// two projected 5th-round comp picks on 12/14), so a comp pick is named by its
// round, its team and which of that team's comp picks in the round it is
// (lib/depthChartBuilder.ts pickKey: "p5t9c2").
// ============================================================

import { nflTeamId } from "./nflDraft";
import { PICKS_PER_ROUND } from "./nflDraftOrder";

/** The rounds compensatory picks are awarded in. */
export const COMP_ROUNDS = [3, 4, 5, 6, 7] as const;
const DRAFT_ROUNDS = 7;

export interface CompPick {
  round: number;
  /** The team awarded it (ESPN id, NFL_TEAMS). */
  teamId: number;
  /** Which of this team's comp picks in the round it is, from 1. */
  n: number;
  /** Its place among the round's comp picks, from 1 (its slot in the round is 32 + place). */
  place: number;
  /** The player (or, for a JC-2A pick, the coach or executive) whose leaving earns it. */
  departure: string;
}

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** The awarded rows of OverTheCap's compensatory picks table (its admin-ajax answer), in draft order. Rows whose team
 *  or round can't be read are skipped. */
export function parseCompPicks(html: string): CompPick[] {
  // The table ends before the cancellation charts that follow it.
  const table = /<table[^>]*compensatory-picks[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1] ?? "";
  const out: CompPick[] = [];
  for (const m of table.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/gi)) {
    if (/excess-compensatory/i.test(m[1])) continue;
    const cells = [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => text(c[1]));
    if (cells.length < 3) continue;
    const teamId = nflTeamId(cells[0]);
    const round = Number(cells[1]);
    if (teamId == null || !Number.isInteger(round) || round < 1 || round > DRAFT_ROUNDS) continue;
    const before = out.filter((p) => p.round === round);
    out.push({ round, teamId, n: before.filter((p) => p.teamId === teamId).length + 1, place: before.length + 1, departure: cells[2] });
  }
  return out;
}

/** How many comp picks each round holds: index = round (0 unused). */
export function compCounts(comp: readonly Pick<CompPick, "round">[]): number[] {
  const out = Array(DRAFT_ROUNDS + 1).fill(0);
  for (const p of comp) if (p.round >= 1 && p.round <= DRAFT_ROUNDS) out[p.round]++;
  return out;
}

/** The overall number of the pick at `slot` of `round` (a comp pick's slot is 32 + its place), counting the comp
 *  picks of earlier rounds. With no comp picks, lib/nflDraftOrder.ts overallPick. */
export function overallWithComp(round: number, slot: number, counts: readonly number[]): number {
  let before = 0;
  for (let r = 1; r < round; r++) before += PICKS_PER_ROUND + (counts[r] ?? 0);
  return before + slot;
}
