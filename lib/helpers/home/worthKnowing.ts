// ============================================================
// Home's "Worth knowing" (site revamp R13): only the three kinds of alert the user reads (H-1, A-7):
//   - a starter injury with the player who moves up (the Tyler Shough / Spencer Rattler alert:
//     the `opp-` alerts useAppState raises when a player of the user's goes out);
//   - a free agent: a top-250 player dropped in one of the user's leagues and still unrostered
//     there (the `top250-drop-` alerts, one line per player across leagues);
//   - a roster standing change: a player of the user's became his NFL team's starter at his
//     position on Sleeper's depth chart, or lost the job while healthy (the `depth-` alerts,
//     standingChange below).
// Everything else (value moves, price windows, model jumps, byes) stays on the bell's feed.
// Pure: useAppState builds the list; Home shows it and the bell counts it.
// ============================================================
import type { AlertsCenterItem } from "../../types";

export type WorthKind = "injury" | "freeAgent" | "standing";

export const WORTH_LABEL: Readonly<Record<WorthKind, string>> = {
  injury: "Starter injury",
  freeAgent: "Free agent",
  standing: "Roster standing",
};

export interface WorthItem {
  /** Stable for the same news (the first alert's id, or the player's for a free agent). */
  id: string;
  kind: WorthKind;
  title: string;
  detail: string;
  /** When it happened (ms): the newest alert behind it. */
  at: number;
  /** The alerts behind the line; dismissing the line dismisses all of them. */
  alertIds: string[];
  playerId: string | null;
}

/** News older than this is left to the bell's feed. */
export const WORTH_MAX_AGE_MS = 7 * 86_400_000;

export interface WorthInput {
  /** The alerts on show (not dismissed), any order. */
  alerts: readonly AlertsCenterItem[];
  /** How many of the user's rosters a player is on. */
  shareCount: (playerId: string) => number;
  /** Is the player unrostered in the league now? Null when the league's rosters aren't loaded. */
  freeIn: (playerId: string, leagueId: string) => boolean | null;
  leagueName: (leagueId: string) => string;
  playerName: (playerId: string) => string | null;
  now: number;
}

const leaguesText = (n: number) => `${n} league${n === 1 ? "" : "s"}`;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function worthKnowing(input: WorthInput): WorthItem[] {
  const { alerts, shareCount, freeIn, leagueName, playerName, now } = input;
  const fresh = alerts.filter((a) => !a.dismissed && now - a.timestamp <= WORTH_MAX_AGE_MS);
  const out: WorthItem[] = [];

  // ── Starter injuries: who goes out, who moves up ──
  const movedUp = new Set<string>();
  for (const a of fresh) {
    if (!a.id.startsWith("opp-") || !a.playerId) continue;
    const injuredId = str(a.payload?.["injuredPlayerId"]);
    const injured = str(a.payload?.["injuredName"]) ?? (injuredId ? playerName(injuredId) : null) ?? "A starter";
    const backup = playerName(a.playerId) ?? a.title.replace(/ opportunity$/, "");
    const status = (str(a.payload?.["triggerStatus"]) ?? "out").toLowerCase();
    const mine = injuredId ? shareCount(injuredId) : 0;
    const theirs = shareCount(a.playerId);
    const held = [
      ...(theirs > 0 ? [`${backup} in ${leaguesText(theirs)}`] : []),
      ...(mine > 0 ? [`${injured} in ${leaguesText(mine)}`] : []),
    ];
    movedUp.add(a.playerId);
    out.push({
      id: a.id, kind: "injury",
      title: `${injured} is ${status}. ${backup} moves up.`,
      detail: held.length ? `You have ${held.join(" and ")}` : `${backup} is next on the depth chart`,
      at: a.timestamp, alertIds: [a.id], playerId: a.playerId,
    });
  }

  // ── Free agents: one line per player, the leagues he is still free in ──
  const drops = new Map<string, AlertsCenterItem[]>();
  for (const a of fresh) {
    if (!a.id.startsWith("top250-drop-") || !a.playerId) continue;
    const list = drops.get(a.playerId) ?? [];
    list.push(a);
    drops.set(a.playerId, list);
  }
  for (const [playerId, list] of drops) {
    const leagueIds = [...new Set(list.map((a) => a.leagueId).filter((id): id is string => !!id))];
    const free = leagueIds.filter((id) => freeIn(playerId, id) !== false);
    if (free.length === 0) continue;
    const name = playerName(playerId) ?? list[0].title.replace(/ was dropped$/, "");
    const where = free.length === 1 ? `in ${leagueName(free[0])}` : `in ${free.length} of your leagues`;
    const owned = shareCount(playerId);
    out.push({
      id: `fa-${playerId}`, kind: "freeAgent",
      title: `${name} is a free agent ${where}`,
      detail: `A top-250 player by value${owned > 0 ? ` · you have him in ${leaguesText(owned)}` : ""}`,
      at: Math.max(...list.map((a) => a.timestamp)), alertIds: list.map((a) => a.id), playerId,
    });
  }

  // ── Roster standing: a new starter, or a healthy starter who lost the job ──
  for (const a of fresh) {
    if (!a.id.startsWith("depth-") || !a.playerId) continue;
    // A player moving up because the starter got hurt is already the injury line above.
    if (a.payload?.["direction"] === "up" && movedUp.has(a.playerId)) continue;
    const owned = shareCount(a.playerId);
    out.push({
      id: a.id, kind: "standing",
      title: a.title,
      detail: owned > 0 ? `You have him in ${leaguesText(owned)}` : a.detail,
      at: a.timestamp, alertIds: [a.id], playerId: a.playerId,
    });
  }

  return out.sort((x, y) => y.at - x.at);
}

/** What an alert is, from its id (the bell's feed labels each line with it). */
export function alertKindLabel(id: string): string {
  if (id.startsWith("opp-")) return WORTH_LABEL.injury;
  if (id.startsWith("top250-drop-")) return WORTH_LABEL.freeAgent;
  if (id.startsWith("depth-")) return WORTH_LABEL.standing;
  if (id.startsWith("market-move-")) return "Value move";
  if (id.startsWith("price-window-")) return "Price window";
  if (id.startsWith("model-jump-")) return "Model line";
  if (id.startsWith("bye-")) return "Bye week";
  if (id.startsWith("status-")) return "Status change";
  if (id.startsWith("team-")) return "Team change";
  if (id.startsWith("draft-")) return "Rookie draft";
  return "Alert";
}

/** The three kinds Home's Worth knowing lists. */
export const isWorthAlert = (id: string): boolean => id.startsWith("opp-") || id.startsWith("top250-drop-") || id.startsWith("depth-");

// ── Roster standing: reading Sleeper's depth chart ──────────────────────────────

/** What the alert snapshot keeps of a player to tell a depth-chart move (useAppState's alert snapshot). */
export interface DepthSnap {
  team: string;
  position: string;
  /** Sleeper's depth_chart_order: 1 = the starter at his spot. Null or absent = not on the chart. */
  depth?: number | null;
  /** Sleeper's injury_status / status, to leave an injured starter to the injury alert. */
  injury?: string | null;
  status?: string | null;
}

const CHART_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);
const HURT = /out|doubtful|ir|pup|suspended|inactive|reserve/i;

/** "moved up to RB1 on CHI": a player who became his team's starter, or a healthy one who lost the job. Null for
 *  anything else (a move behind the starter, a team change, a player off the chart, an injured starter sliding
 *  down: that one is the injury alert). Sleeper orders wide receivers within the left / right / slot spots, so a
 *  WR's 1 means "a starting WR", not the team's WR1. */
export function standingChange(
  name: string,
  prev: DepthSnap | undefined,
  next: DepthSnap,
): { direction: "up" | "down"; title: string; detail: string } | null {
  if (!prev || !next.team || prev.team !== next.team || !CHART_POSITIONS.has(next.position)) return null;
  const from = prev.depth, to = next.depth;
  if (typeof from !== "number" || typeof to !== "number" || from === to) return null;
  const wr = next.position === "WR";
  const team = next.team;
  if (to === 1 && from > 1) {
    return {
      direction: "up",
      title: wr ? `${name} is now a starting WR on ${team}` : `${name} moved up to ${next.position}1 on ${team}`,
      detail: `Sleeper's depth chart: ${next.position}${from} to ${next.position}1`,
    };
  }
  if (from === 1 && to > 1) {
    if (HURT.test(`${next.injury ?? ""} ${next.status ?? ""}`)) return null;
    return {
      direction: "down",
      title: wr ? `${name} is no longer a starting WR on ${team}` : `${name} dropped to ${next.position}${to} on ${team}`,
      detail: `Sleeper's depth chart: ${next.position}1 to ${next.position}${to}`,
    };
  }
  return null;
}
