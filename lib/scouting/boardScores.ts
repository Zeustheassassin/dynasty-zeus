// The scores the Draft Hub's rookie board shows (prospects.board_scores,
// migration 068). The draft board never computes scores itself: each Big Board
// visit saves every prospect's Dynasty, Dynasty+ and sample dot, and the draft
// board reads them back.
//
// What's saved is the user's call (2026-10-09): live and without traits,
// whatever the Big Board is showing, at the Dynasty sliders' weights in effect
// then. Only rows whose numbers changed are written, so values are rounded
// first and float noise between visits doesn't rewrite every row.
//
// A WR's X / Z / Slot reads go with them (offseason depth chart plan D7b,
// 2026-12-13): his match % at each role, whether it's proven, and his Dynasty
// by role, so the Depth Charts tab and the rookie board can say when his
// chart place is a role his tape doesn't fit (lib/outOfPosition.ts) without
// rebuilding the role fits, which only the Scouting screens can.

import type { BoardScores, ProspectWithStats, SavedRoleFit, SavedRoles } from "../types";
import { gapWeight, type DynastyBreakdown, type DynastyWeights } from "./dynastyScore";
import { matchFor, type RoleFit } from "./roleFit";
import type { RoleDynasty } from "./roleDynasty";
import type { SampleSize } from "./sampleSize";

/** A row's saved scores, before the save stamps saved_at. */
export type BoardScoresValue = Omit<BoardScores, "saved_at">;

const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp;
const roundOrNull = (v: number | null | undefined, dp: number) => (v == null ? null : round(v, dp));

/** The roles saved, in this order. */
export const SAVED_ROLES = ["x", "z", "slot"] as const;
export type SavedRoleKey = (typeof SAVED_ROLES)[number];

/**
 * A WR's saved role reads, or null: not a WR fit (other positions, a WR under
 * the route floor) or a fit missing one of the three roles.
 */
export function savedRolesFrom(fit: RoleFit | null | undefined, byRole: RoleDynasty | null | undefined): SavedRoles | null {
  if (!fit || fit.pos !== "WR") return null;
  const out: Partial<Record<SavedRoleKey, SavedRoleFit>> = {};
  for (const role of SAVED_ROLES) {
    const m = matchFor(fit, role);
    if (!m) return null;
    const dyn = byRole?.roles.find((r) => r.role === role)?.score;
    out[role] = { fit: m.pct, proven: m.proven, dyn: roundOrNull(dyn, 2) };
  }
  return { n: fit.sample.n, ...(out as Record<SavedRoleKey, SavedRoleFit>) };
}

/** What the WR role reads add to a save: the role fits and Dynasty by role, both from the Big Board's live read. */
export interface BoardRoleReads {
  fits: ReadonlyMap<string, RoleFit>;
  byRole: ReadonlyMap<string, RoleDynasty>;
}

/**
 * Every prospect with a sample dot (QB / RB / WR / TE). Dynasty and Dynasty+
 * are null for one without an AE Score, and Dynasty+ until a round is set or
 * the consensus board projects one (then `plus_projected` says so; `plus_nc`
 * too when it's projected undrafted because the board left him off).
 */
export function buildBoardScores(
  prospects: readonly ProspectWithStats[],
  dynasty: ReadonlyMap<string, DynastyBreakdown>,
  samples: ReadonlyMap<string, SampleSize>,
  weights: DynastyWeights,
  roles?: BoardRoleReads,
): Map<string, BoardScoresValue> {
  const out = new Map<string, BoardScoresValue>();
  for (const p of prospects) {
    const s = samples.get(p.id);
    if (!s) continue;
    const d = dynasty.get(p.id);
    const r = roles ? savedRolesFrom(roles.fits.get(p.id), roles.byRole.get(p.id)) : null;
    out.set(p.id, {
      dynasty: roundOrNull(d?.dynasty, 3),
      plus: roundOrNull(d?.plus, 3),
      // The tape-only score under Dynasty (stage 18): the draft-eve record (migration 121) keeps it for the NFL report card.
      ae: roundOrNull(d?.aeScore, 3),
      ...(d?.plus != null && d.projected ? { plus_projected: true } : {}),
      ...(d?.plus != null && d.projectedUndrafted ? { plus_projected: true, plus_nc: true } : {}),
      sample: { n: s.n, share: round(s.share, 3), tier: s.tier },
      weights: { age: weights.age, size: weights.size, draft: weights.draft, gap: gapWeight(weights) },
      ...(r ? { roles: r } : {}),
    });
  }
  return out;
}

/** What a save compares: every saved field but saved_at. Field by field, since jsonb doesn't keep key order. */
export function boardScoresKey(b: Partial<BoardScoresValue> | null | undefined): string | null {
  if (!b) return null;
  return [
    b.dynasty ?? null, b.plus ?? null, b.plus_projected ? 1 : 0, b.plus_nc ? 1 : 0, b.ae ?? null,
    b.sample?.n ?? null, b.sample?.share ?? null, b.sample?.tier ?? null,
    b.weights?.age ?? null, b.weights?.size ?? null, b.weights?.draft ?? null, b.weights?.gap ?? null,
    // The role reads (D7b): a WR row saved before them is rewritten once.
    b.roles ? [b.roles.n, ...SAVED_ROLES.map((k) => { const x = b.roles?.[k]; return x ? `${x.fit},${x.proven ? 1 : 0},${x.dyn ?? ""}` : ""; })].join(";") : null,
  ].join("|");
}

/**
 * The rows to write: those whose scores differ from what was last saved.
 * `saved` holds what this visit already wrote (or is writing), keyed by
 * boardScoresKey; without an entry, the prospect's loaded board_scores count.
 */
export function changedBoardScores(
  prospects: readonly ProspectWithStats[],
  next: ReadonlyMap<string, BoardScoresValue>,
  saved: ReadonlyMap<string, string | null>,
): Map<string, BoardScoresValue> {
  const out = new Map<string, BoardScoresValue>();
  for (const p of prospects) {
    const v = next.get(p.id);
    if (!v) continue;
    const prev = saved.has(p.id) ? saved.get(p.id) : boardScoresKey(p.board_scores);
    if (boardScoresKey(v) !== prev) out.set(p.id, v);
  }
  return out;
}
