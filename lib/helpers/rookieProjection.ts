// ============================================================
// projectRookiesByRoster — offseason rookie draft projection
// ============================================================
// Extracted from the useAppState memo so it can be called by the
// connected-user simulator, the read-only User Scout view and the weekly
// simulation-history cron. Runs a simplified draft sim to project which
// rookie lands on each team. Only active in offseason mode — in
// season, rookies are already on Sleeper rosters. Every team is
// covered, not just the user's.
//
// Each slot takes the best available from the market pool (`rookies`, by
// rookieMarketValue), except a team with its own pick list (`ownPickLists`:
// the cron and the Simulator give a registered user's team their board in
// that league's order, positional value stage 8, 2026-11-28), which takes the
// first one still there down its list. A rookie's strength is his FC value ÷
// 425 either way; until FantasyCalc values him, `unvaluedRookieValue` (his
// consensus place's pick value, simRookies.ts consensusPlaceholder) stands in,
// for his place in the market's order too. Prediction model stage 16: while
// the model is the Simulator's offseason source, a rookie with a rookie-model
// line reads that as his strength instead (simulateLeague, by rookiePoolId);
// who drafts whom still follows the market and the boards.
// ============================================================
import type { PoolPlayer } from "./simulation";
import type {
  SleeperLeague, SleeperRoster, SleeperNFLState,
  SleeperDraft, RookieBoardPlayer, AugmentedPick,
} from "../types";
import { rookieMarketValue } from "./rookiePool";

export interface ProjectRookiesArgs {
  selectedLeague: SleeperLeague | null;
  nflState: SleeperNFLState | null;
  draftSettings: SleeperDraft | null;
  rosters: SleeperRoster[];
  rookies: RookieBoardPlayer[];
  allPicks: AugmentedPick[];
  leagueAdjustedFcValues: Record<string, number>;
  /** Teams that pick down their own list instead of the market's best available, by roster id. */
  ownPickLists?: ReadonlyMap<number, readonly RookieBoardPlayer[]>;
  /** A rookie's value while FantasyCalc has none for him (0 = none either). */
  unvaluedRookieValue?: (r: RookieBoardPlayer) => number;
}

/**
 * The league's rookie draft for the season is over, so its rookies are on
 * Sleeper rosters and there's nothing to project (a draft of 7+ rounds is
 * taken for a startup, not a rookie draft).
 */
export function rookieDraftDone(draftSettings: SleeperDraft | null): boolean {
  const rounds = Number(draftSettings?.settings?.rounds ?? draftSettings?.rounds ?? 99);
  return draftSettings?.status === "complete" && rounds <= 6;
}

const normName = (s: string) =>
  s.toLowerCase()
    .replace(/\s+jr\.?$|\s+sr\.?$|\s+ii$|\s+iii$|\s+iv$/i, "")
    .replace(/[^a-z]/g, "");

/** A projected rookie's id in the Simulator's pool: his Sleeper id, else a name-based one until Sleeper lists him.
 *  The rookie model's lines are keyed by it (prediction model stage 16, simulateLeague's `offseasonLines`). */
export const rookiePoolId = (r: Pick<RookieBoardPlayer, "player_id" | "name">): string => r.player_id ?? `rookie_${normName(r.name)}`;

export function projectRookiesByRoster({
  selectedLeague,
  nflState,
  draftSettings,
  rosters,
  rookies,
  allPicks,
  leagueAdjustedFcValues,
  ownPickLists,
  unvaluedRookieValue,
}: ProjectRookiesArgs): Map<number, PoolPlayer[]> {
  const empty = new Map<number, PoolPlayer[]>();
  if (!selectedLeague || !rosters.length || !rookies.length) return empty;
  const isOffseason = !(nflState?.season_type === "regular" && Number(nflState?.week || 0) > 0);
  if (!isOffseason) return empty;

  // Rookie draft complete → drafted rookies are now on Sleeper rosters;
  // projecting again would double-count. The pickYearWindow logic also
  // prevents this implicitly (current-year slots vanish from allPicks), but
  // guard explicitly so the intent survives any future refactor of that chain.
  if (rookieDraftDone(draftSettings)) return empty;

  // Guard: allPicks updates after rosters on league switch. If picks exist but
  // none belong to the current league's rosters, data is mid-update — bail and
  // wait for the next render rather than crashing on a stale owner_id lookup.
  const leagueRosterIds = new Set(rosters.map((r) => Number(r.roster_id)));
  if (allPicks.length > 0 && !allPicks.some((p) => leagueRosterIds.has(Number(p.owner_id)))) return empty;

  const numTeams = rosters.length;
  // Kicker picks (startup draft plan S3): each is labelled by the place it stands for, so every round runs 1..N
  // whatever the rookie draft's type, through the last round a kicker stands for.
  const kickerRounds = allPicks.reduce((max, p) => (p.kicker ? Math.max(max, Number(p.round) || 0) : max), 0);
  const numRounds = kickerRounds || Number(draftSettings?.settings?.rounds ?? draftSettings?.rounds ?? 4);
  const isSnake = ((draftSettings?.settings?.type ?? draftSettings?.type) || "snake") !== "linear";
  // With the draft order set, a slot's label is its place in the round, already snaked by the pick
  // pool (getDraftRoundSlot: in a 12-team snake the 1.01 team holds 2.12), so every round runs
  // 1..N. Without it the pool labels by roster id, and a snake runs the even rounds back from that.
  // (Until 2026-11-28 the even rounds were reversed either way, so with the order set the 1.01
  // team also picked first in round 2.)
  const orderSet = kickerRounds > 0 || Object.values(draftSettings?.draft_order ?? {}).some((v) => Number(v) > 0);

  // The league's FC value by Sleeper id, else the rookie's own (never a same-named veteran's), else
  // the stand-in until FantasyCalc values him.
  const getRookieValue = (r: RookieBoardPlayer): number =>
    rookieMarketValue(r, leagueAdjustedFcValues) || Math.max(0, unvaluedRookieValue?.(r) ?? 0);

  const pool = [...rookies]
    .map((r: RookieBoardPlayer, idx: number) => {
      const val = getRookieValue(r);
      const hasAdp = typeof r.adp === "number" && r.adp < 9999;
      const sortKey = val > 0
        ? -val + (hasAdp ? r.adp * 0.01 : 0)
        : hasAdp ? 50000 + r.adp : 200000 + idx;
      return { ...r, _sortKey: sortKey };
    })
    .sort((a, b) => a._sortKey - b._sortKey);

  const slotOwnerMap = new Map<string, number>();
  allPicks.forEach((p) => {
    if (p.slot && p.owner_id) slotOwnerMap.set(String(p.slot), Number(p.owner_id));
  });

  const usedIds = new Set<string>();
  const usedNames = new Set<string>();
  const available = (r: RookieBoardPlayer): boolean => {
    if (!["QB", "RB", "WR", "TE"].includes(r.position)) return false;
    if (r.player_id && usedIds.has(r.player_id)) return false;
    if (r.name && usedNames.has(normName(r.name))) return false;
    return true;
  };
  const result = new Map<number, PoolPlayer[]>();
  rosters.forEach((r) => result.set(Number(r.roster_id), []));

  for (let round = 1; round <= numRounds; round++) {
    const slotOrder = isSnake && !orderSet && round % 2 === 0
      ? Array.from({ length: numTeams }, (_, i) => numTeams - i)
      : Array.from({ length: numTeams }, (_, i) => i + 1);

    for (let pickIdx = 0; pickIdx < numTeams; pickIdx++) {
      const slotNum = slotOrder[pickIdx];
      const slotStr = `${round}.${String(slotNum).padStart(2, "0")}`;
      const rosterId = slotOwnerMap.get(slotStr);
      if (!rosterId) continue;

      // A team with its own list takes the first one still there; past its end, the market's best.
      const best = ownPickLists?.get(rosterId)?.find(available) ?? pool.find(available);
      if (!best) continue;

      if (best.player_id) usedIds.add(best.player_id);
      if (best.name) usedNames.add(normName(best.name));

      const val = getRookieValue(best);
      const syntheticId = rookiePoolId(best);
      result.get(rosterId)?.push({
        id: syntheticId,
        position: best.position,
        nflTeam: best.team || null,
        score: val > 0 ? val / 425 : 0,
      });
    }
  }
  return result;
}
