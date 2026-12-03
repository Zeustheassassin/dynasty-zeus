// ============================================================
// Offers waiting on the user (site revamp R13): an offer another owner sent, logged on the Trade
// screen ("Log an offer you got", Finder rework stage 28a) and still PENDING, is a To-Do item on the
// Trading tab and on Home's Needs doing. Sleeper's public API doesn't show pending offers, so only the
// ones the user logged are here. The item opens the Trade screen's History in its league, where the
// offer is answered; marking it done only hides it for the week.
// ============================================================
import type { ActionItem } from "../actionQueue";
import { isReceivedVerdict, VERDICT_LABEL } from "../generator/offerLoop";
import type { SleeperLeague, TradeAttempt } from "../../types";

/** "Colston Loveland and a 2027 2nd"; "nothing" for an empty side. */
export function sideText(players: readonly { name: string }[], picks: readonly { label: string }[]): string {
  const parts = [...players.map((p) => p.name), ...picks.map((p) => p.label)].filter(Boolean);
  if (parts.length === 0) return "nothing";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** "3 hours", "1 day": how long an offer has waited. */
export function waitedText(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / 3_600_000));
  if (hours < 1) return "under an hour";
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** One To-Do item per offer another owner sent that still waits on the user, in a league the user is in. */
export function offerActions(attempts: readonly TradeAttempt[], leagues: readonly SleeperLeague[], now: number): ActionItem[] {
  const names = new Map(leagues.map((l) => [String(l.league_id), l.name]));
  const out: ActionItem[] = [];
  for (const a of attempts) {
    if (a.initiated_by !== "THEM" || a.status !== "PENDING") continue;
    const leagueId = String(a.league_id);
    const leagueName = names.get(leagueId);
    if (!leagueName) continue;
    const get = sideText(a.receive_players, a.receive_picks);
    const give = sideText(a.give_players, a.give_picks);
    const verdict = isReceivedVerdict(a.prediction) ? ` The app says ${VERDICT_LABEL[a.prediction.kind].toLowerCase()}.` : "";
    const at = Date.parse(a.attempted_at);
    out.push({
      key: `offer:${a.id}`,
      kind: "offer",
      leagueId, leagueName,
      playerIds: [...a.receive_players, ...a.give_players].map((p) => String(p.player_id)),
      title: `${a.partner_name || "An owner"} offers ${get} for ${give}.${verdict}`,
      detail: Number.isFinite(at) ? `Offer waiting ${waitedText(now - at)}` : "Offer waiting",
      deadline: null, deadlineLabel: null, expiresAt: null, earlyLockDay: null,
      appTab: "ROSTERS", screen: "TRADE_HISTORY", asOf: null,
    });
  }
  return out;
}
