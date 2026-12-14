// Out of position: a drafted receiver whose place on the user's depth chart is
// a role his college tape doesn't fit (offseason depth chart plan D7b,
// 2026-12-13). Pure; reads the role fits the Big Board saved with his board
// scores (prospects.board_scores.roles, lib/scouting/boardScores.ts).
//
// The user, 12/13: "If i think they are going to play X but there charting data
// shows they are best at slot then i am essentially going to be down on that
// player since i believe the drafting team will play him out of position", and
// "If they are a WR who is good everywhere tho then obviouslly it doesnt effect
// them even if they are technically better at slot."
//
// The rule (agreed 12/13):
//   - Only the three starting places, X / Z / Slot. Backups are never read
//     (his "a Backup X might also be the Backup Z ... its a hard guess anyway").
//   - His fit at the chart role at or above the WR Versatile line (60, the
//     line VERSATILE_LEADS reads in roleFit.ts) = fine, however much higher
//     another role reads.
//   - Under it while another role, proven, is at or above it = out of position.
//   - Under it everywhere (or the only role above it is unproven) = no flag: he
//     isn't miscast, he's under the line, which Dynasty already says.
//   - The chart role unproven (an X without 10+ in-app press reps) = "not
//     enough tape at X", never a flag.
// Shown only: it moves no value and no model, for good (his call 12/13: where
// he lined up in college isn't the question, so there's nothing to measure).

import type { SavedRoleFit, SavedRoles } from "./types";
import { VERSATILE_LEADS } from "./scouting/roleFit";

export type WrRole = "x" | "z" | "slot";

/** The fit a role needs to be his: the WR Versatile line (60). At or above it is fine. */
export const ROLE_LINE = VERSATILE_LEADS.WR?.above ?? 60;

export const ROLE_NAME: Record<WrRole, string> = { x: "X", z: "Z", slot: "Slot" };
const ORDER: readonly WrRole[] = ["x", "z", "slot"];

/** The role a depth chart place starts in: X / Z / Slot; null for a backup, a deeper WR or any other place. */
export function chartRoleOf(place: string | null | undefined): WrRole | null {
  switch (place) {
    case "X": return "x";
    case "Z": return "z";
    case "Slot": return "slot";
    default: return null;
  }
}

export interface RoleRead extends SavedRoleFit { role: WrRole }

export type PositionRead =
  /** Not a starting receiver place (a backup, WR7+, another position): nothing to say. */
  | { kind: "none" }
  /** No role fit saved for him (under the route floor, or the Big Board hasn't saved since D7b). */
  | { kind: "no-read"; role: WrRole }
  /** The chart role isn't proven (an X needs in-app press reps). */
  | { kind: "thin"; role: WrRole; at: RoleRead; n: number }
  /** At or above the line at the chart role. */
  | { kind: "fits"; role: WrRole; at: RoleRead; n: number }
  /** Under the line at the chart role while a proven role is at or above it: the flag. `better`: those roles, best first. */
  | { kind: "out"; role: WrRole; at: RoleRead; better: RoleRead[]; n: number }
  /** Under the line at the chart role and at every other proven role: not a flag. */
  | { kind: "under"; role: WrRole; at: RoleRead; n: number };

const readOf = (roles: SavedRoles, role: WrRole): RoleRead => ({ role, ...roles[role] });

/** How his saved role fits read against his chart place. */
export function readPosition(place: string | null | undefined, roles: SavedRoles | null | undefined): PositionRead {
  const role = chartRoleOf(place);
  if (!role) return { kind: "none" };
  if (!roles || !roles[role]) return { kind: "no-read", role };
  const at = readOf(roles, role);
  const n = roles.n;
  if (!at.proven) return { kind: "thin", role, at, n };
  if (at.fit >= ROLE_LINE) return { kind: "fits", role, at, n };
  const better = ORDER.filter((r) => r !== role && roles[r])
    .map((r) => readOf(roles, r))
    .filter((r) => r.proven && r.fit >= ROLE_LINE)
    .sort((a, b) => b.fit - a.fit);
  return better.length ? { kind: "out", role, at, better, n } : { kind: "under", role, at, n };
}

/** True when the read is the out-of-position flag. */
export const isOutOfPosition = (r: PositionRead): r is Extract<PositionRead, { kind: "out" }> => r.kind === "out";

/** "X 48 · Z 55 · Slot 72" (a "?" on an unproven role), in X / Z / Slot order. */
export function roleFitsText(roles: SavedRoles): string {
  return ORDER.filter((r) => roles[r]).map((r) => `${ROLE_NAME[r]}${roles[r].proven ? "" : "?"} ${roles[r].fit}`).join(" · ");
}

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;

/** "as an X −1.00, at Slot +0.77": Dynasty by role at the chart role and the better ones; null without the scores. */
export function roleDynastyText(read: PositionRead): string | null {
  if (read.kind !== "out" && read.kind !== "fits" && read.kind !== "under" && read.kind !== "thin") return null;
  if (read.at.dyn == null) return null;
  const article = (r: WrRole) => (r === "x" ? "an" : "a");
  const parts = [`as ${article(read.role)} ${ROLE_NAME[read.role]} ${signed(read.at.dyn)}`];
  if (read.kind === "out") for (const b of read.better) if (b.dyn != null) parts.push(`at ${ROLE_NAME[b.role]} ${signed(b.dyn)}`);
  return parts.join(", ");
}

/** A short line for a chip or tooltip. */
export function positionLine(read: PositionRead): string | null {
  switch (read.kind) {
    case "none": return null;
    case "no-read": return `No role read at ${ROLE_NAME[read.role]} yet`;
    case "thin": return `Not enough tape at ${ROLE_NAME[read.role]}`;
    case "fits": return `Fits ${ROLE_NAME[read.role]} (${read.at.fit})`;
    case "under": return `Under ${ROLE_LINE} at ${ROLE_NAME[read.role]} (${read.at.fit}), no proven role at ${ROLE_LINE}+`;
    case "out": return `Out of position at ${ROLE_NAME[read.role]} (${read.at.fit}): ${read.better.map((b) => `${ROLE_NAME[b.role]} ${b.fit}`).join(", ")}`;
  }
}

// ── Shown (offseason depth chart plan D7c) ───────────────────────────────────
// The four places that show the read (the Depth Charts WR rows, the after-the-
// draft offer row, the player card's "Your depth chart" block, the Draft Hub
// rookie board) take it from here, so they say the same thing.

/** A receiver's saved role reads, keyed by his Sleeper id (hooks/useRoleReads.ts). */
export interface ProspectRoles {
  prospectId: string;
  name: string;
  classYear: number;
  roles: SavedRoles;
  /** When the Big Board saved them (board_scores.saved_at). */
  savedAt: string | null;
}

/** The earliest draft class read against a chart for `season`: the class drafted that spring and the one before
 *  (his college tape still says something about a second-year receiver's role; by year three the NFL tape does). */
export const roleReadFirstClass = (season: number): number => season - 1;

/** The chip a row shows: the flag, or "Thin at X". Fits, under the line and no read show nothing on a row. */
export function positionChip(read: PositionRead): { text: string; tone: "warning" | "neutral" } | null {
  if (read.kind === "out") return { text: `Out of position at ${ROLE_NAME[read.role]}`, tone: "warning" };
  if (read.kind === "thin") return { text: `Thin at ${ROLE_NAME[read.role]}`, tone: "neutral" };
  return null;
}

const savedDay = (iso: string | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

/** The fuller read, line by line (a tooltip, the card): where he is, his fits, Dynasty by role, the save's date. */
export function positionDetail(read: PositionRead, p: ProspectRoles): string[] {
  const out: string[] = [];
  const line = positionLine(read);
  if (line) out.push(`You have him at ${ROLE_NAME[(read as { role: WrRole }).role]}. ${line}.`);
  out.push(`College role fits: ${roleFitsText(p.roles)} (${p.roles.n} routes; ? = not proven at that role yet).`);
  const dyn = roleDynastyText(read);
  if (dyn) out.push(`Dynasty by role: ${dyn}.`);
  const day = savedDay(p.savedAt);
  out.push(`From the Scouting Big Board${day ? ` as of ${day}` : ""}. Fits under ${ROLE_LINE} at his place with another proven role at ${ROLE_LINE}+ = out of position. Shown only: it moves no value.`);
  return out;
}
