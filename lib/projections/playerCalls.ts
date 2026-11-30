// ============================================================
// The user's calls on players (stage 11 of the 2026-11-29 prediction-model
// plan: overrides with badges and expiry; migration 118). Pure.
// ============================================================
// A call is the user's input to the model for one player in one week, never
// a number typed over its output (O6: never tuned to the user's ranks):
//   plays / sits  his availability: "plays" = he suits up for sure (back in
//                 the lineup even if the model ruled him out; a QB who
//                 plays is the team's starter), "sits" = he's out (his
//                 teammates refill his snaps the way they would for any
//                 missing player)
//   role          he takes over a teammate's role (the user's D2 example:
//                 Michael Wilson hurt, the sims gave his work to Reggie
//                 Virgil, the user said Harrison Wallace, who played 67% of
//                 the snaps and led the WRs in targets): the teammate's
//                 shares, snaps, routes and alignment at the teammate's
//                 depth tier, his own per-touch numbers (catch rate, yards
//                 a target, targets per route); the teammate's snaps no
//                 longer refill the rest of the room
//   usage         × his target / carry / TD shares, teammates absorbing the
//                 rest (USAGE_CALLS steps)
// plus the CB shadow (stage 7, its own table: shadow.ts).
// Expiry (O1 / O4): every call is one row per week, so it touches that week
// only; a role or usage call can be saved through a later week (a row per
// week, each one cleared on its own). The projection-model cron applies the
// week's calls in a second pass and saves that line apart from the model's
// own (projection_model_rows.calls): "model + your calls" is graded on its
// own (weekFinals.ts model_calls), the model's line never moves.
// ============================================================

export const PLAY_CALLS = ["plays", "sits"] as const;
export type PlayCall = (typeof PLAY_CALLS)[number];

/** The "more / less work" steps (× his shares). */
export const USAGE_CALLS = [0.5, 0.75, 1.25, 1.5] as const;

/** One player's call for one week, as the model reads it. */
export interface PlayerCall {
  /** nflverse id (projection_model_rows.gsis_id). */
  gsis: string;
  play?: PlayCall | null;
  /** He takes over this teammate's role (same position). */
  roleOf?: { gsis: string; name: string | null } | null;
  /** × his shares. */
  usage?: number | null;
}

/** A projection_player_calls row (migration 118). */
export interface PlayerCallRow {
  season: number;
  week: number;
  player_gsis: string;
  player_sleeper_id: string | null;
  player_name: string | null;
  team: string | null;
  position: string | null;
  play: string | null;
  role_of_gsis: string | null;
  role_of_name: string | null;
  usage: number | null;
  note: string | null;
  updated_at?: string | null;
}

const isPlay = (x: unknown): x is PlayCall => (PLAY_CALLS as readonly string[]).includes(String(x));

/** A row as the model's call (null: it calls nothing the model can read). A "sits" call drops his role and usage. */
export function callFromRow(r: Pick<PlayerCallRow, "player_gsis" | "play" | "role_of_gsis" | "role_of_name" | "usage">): PlayerCall | null {
  const play = isPlay(r.play) ? r.play : null;
  if (play === "sits") return { gsis: r.player_gsis, play };
  const roleOf = r.role_of_gsis && r.role_of_gsis !== r.player_gsis ? { gsis: r.role_of_gsis, name: r.role_of_name ?? null } : null;
  const usage = r.usage != null && Number.isFinite(r.usage) && r.usage > 0 && r.usage !== 1 ? Math.min(3, Math.max(0.2, r.usage)) : null;
  if (!play && !roleOf && !usage) return null;
  return { gsis: r.player_gsis, ...(play ? { play } : {}), ...(roleOf ? { roleOf } : {}), ...(usage ? { usage } : {}) };
}

/** The week's calls by player. */
export function callsByPlayer(rows: readonly Parameters<typeof callFromRow>[0][]): Map<string, PlayerCall> {
  const out = new Map<string, PlayerCall>();
  for (const r of rows) {
    const c = callFromRow(r);
    if (c) out.set(c.gsis, c);
  }
  return out;
}

/** What a saved line with calls says it applied (projection_model_rows.calls, minus the line itself). */
export interface AppliedCalls {
  shadow?: { cornerId: number; name: string };
  play?: PlayCall;
  role?: { gsis: string; name: string | null };
  usage?: number;
  /** The call was on a teammate (his line moved with theirs). */
  teammates?: string[];
}

/** projection_model_rows.calls: what applied, and the line with every call. */
export type CallsLine = AppliedCalls & { fpts: number; stats: Record<string, number>; pPlay?: number };

/** One-letter codes of what applied (the graded rows keep them): c = CB shadow, p = plays, s = sits, r = role, u = usage,
 *  t = a teammate's call. */
export function callKinds(a: AppliedCalls | null | undefined): string {
  if (!a) return "";
  return [a.shadow ? "c" : "", a.play === "plays" ? "p" : "", a.play === "sits" ? "s" : "", a.role ? "r" : "", a.usage ? "u" : "",
    a.teammates?.length ? "t" : ""].join("");
}

const usageText = (u: number) => (u > 1 ? `more work (×${u})` : `less work (×${u})`);

/** Plain words for a call (badges, reasons). */
export function callText(a: AppliedCalls | PlayerCall, names?: { corner?: string | null }): string {
  const parts: string[] = [];
  if ("shadow" in a && a.shadow) parts.push(`${a.shadow.name} shadows him`);
  else if (names?.corner) parts.push(`${names.corner} shadows him`);
  if (a.play === "plays") parts.push("plays");
  if (a.play === "sits") parts.push("sits");
  const role = "role" in a ? a.role : "roleOf" in a ? a.roleOf : null;
  if (role) parts.push(`takes ${role.name ?? "a teammate"}'s role`);
  if (a.usage) parts.push(usageText(a.usage));
  if ("teammates" in a && a.teammates?.length) parts.push(`your calls on ${a.teammates.join(", ")}`);
  return parts.join(" · ");
}

/** A short badge for the tables. */
export function callBadge(a: AppliedCalls | PlayerCall): string {
  if (a.play === "sits") return "sits";
  const role = "role" in a ? a.role : "roleOf" in a ? a.roleOf : null;
  const bits = [a.play === "plays" ? "plays" : "", role ? `${(role.name ?? "role").split(" ").slice(-1)[0]}'s role` : "",
    a.usage ? `×${a.usage}` : "", "shadow" in a && a.shadow ? "shadow" : ""].filter(Boolean);
  if (bits.length) return bits.join(" · ");
  return "teammates" in a && a.teammates?.length ? "teammate call" : "call";
}

/** A signature of the week's calls (player calls + CB shadows): when it differs from the one the latest save read, the
 *  cron saves again (stage 11: a call shows up within the hour, not at the next morning save). */
export function callsSignature(
  playerRows: readonly Pick<PlayerCallRow, "player_gsis" | "play" | "role_of_gsis" | "usage">[],
  shadowRows: readonly { receiver_gsis: string; corner_pff_id: number; defense: string }[]
): string {
  const a = playerRows.map((r) => `${r.player_gsis}:${r.play ?? ""}:${r.role_of_gsis ?? ""}:${r.usage ?? ""}`).sort();
  const b = shadowRows.map((r) => `${r.receiver_gsis}:${r.corner_pff_id}:${r.defense}`).sort();
  return a.length || b.length ? `${a.join(",")}|${b.join(",")}` : "";
}

/** The weeks a call is saved for: `week` through `through` (inclusive, at most week 18). */
export function callWeeks(week: number, through: number | null | undefined): number[] {
  const last = Math.min(18, Math.max(week, through ?? week));
  return Array.from({ length: last - week + 1 }, (_, i) => week + i);
}
