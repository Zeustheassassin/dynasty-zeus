// ============================================================
// The senior all-star games, and the invites the user pasted — pure, no imports.
// ============================================================
// Kept apart from collegeStatus.ts (which re-exports the games) so the account
// settings (lib/settings/appSettings.ts, loaded on every screen) can check the
// pasted invites without pulling the school tables in.
//
// A pasted invite (the user, 2026-12-28: "this list of players that i have seen
// accept social media invites to allstar games"): a game's roster often goes
// out on social media before its site lists it, so he pastes what he has seen
// on Scouting → College status. The lines are kept on his account
// (AppSettings.pastedInvites) and read as one more list beside the sites'
// (lib/scouting/declarationLists.ts pastedRows), so they are matched, filled,
// asked about and offered to be added exactly as a site's roster is.
// ============================================================

export const ALL_STAR_GAMES = ["senior", "shrine", "hula", "american", "hbcu", "other"] as const;
export type AllStarGame = (typeof ALL_STAR_GAMES)[number];
export const ALL_STAR_LABEL: Record<AllStarGame, string> = {
  senior: "Senior Bowl", shrine: "Shrine Bowl", hula: "Hula Bowl", american: "American Bowl", hbcu: "HBCU Legacy Bowl", other: "All-star game",
};
export const isAllStarGame = (v: unknown): v is AllStarGame => (ALL_STAR_GAMES as readonly unknown[]).includes(v);

/**
 * Which game a player in two of them is recorded with, lowest first (the user, 12/28: "If they are also in the
 * Senior Bowl or Shrine bowl that takes precedent as a more important bowl for the record"). The other three
 * keep the order they were added in; a game no list names is last.
 */
export const ALL_STAR_RANK: Record<AllStarGame, number> = { senior: 0, shrine: 1, american: 2, hula: 3, hbcu: 4, other: 5 };

/** One pasted invite, as kept on the account: one player in one game. */
export interface PastedInvite {
  /** The draft the game is before. */
  cycle: number;
  name: string;
  /** QB, RB, WR, TE, or ATH when the line gave none (matched by name, never added by itself). */
  position: string;
  school: string | null;
  game: AllStarGame;
}

/** Pasted invites kept: several years of every game's QB / RB / WR / TE. */
export const MAX_PASTED_INVITES = 800;
const PASTED_POSITIONS: ReadonlySet<string> = new Set(["QB", "RB", "WR", "TE", "ATH"]);
const flat = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** One player in one game of one draft, however the line was spelled. */
export const pastedInviteKey = (i: PastedInvite) => `${i.cycle}|${flat(i.name)}|${i.position}|${flat(i.school)}|${i.game}`;

/** The pasted invites as stored (the account's row or the device's copy), each one checked; anything off is dropped. */
export function normalizePastedInvites(raw: unknown): PastedInvite[] {
  if (!Array.isArray(raw)) return [];
  const out: PastedInvite[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (out.length >= MAX_PASTED_INVITES) break;
    if (!r || typeof r !== "object" || Array.isArray(r)) continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const school = typeof o.school === "string" && o.school.trim() ? o.school.trim() : null;
    if (typeof o.cycle !== "number" || !Number.isInteger(o.cycle) || o.cycle < 2000 || o.cycle > 2199) continue;
    if (!name || name.length > 80 || (school != null && school.length > 80)) continue;
    if (typeof o.position !== "string" || !PASTED_POSITIONS.has(o.position) || !isAllStarGame(o.game)) continue;
    const invite: PastedInvite = { cycle: o.cycle, name, position: o.position, school, game: o.game };
    const k = pastedInviteKey(invite);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(invite);
  }
  return out;
}

/** `held` with `more` added: the ones already held (the same player, game and draft) aren't added twice. */
export function addPastedInvites(held: readonly PastedInvite[], more: readonly PastedInvite[]): { invites: PastedInvite[]; added: number } {
  const invites = normalizePastedInvites([...held, ...more]);
  return { invites, added: invites.length - held.length };
}

export function samePastedInvites(a: readonly PastedInvite[], b: readonly PastedInvite[]): boolean {
  return a.length === b.length && a.every((x, i) => pastedInviteKey(x) === pastedInviteKey(b[i]));
}
