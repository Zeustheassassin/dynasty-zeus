"use client";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { normalizeRookieName } from "../../components/draftHub/shared";
import { isDraftedRookie, sameRookie, type draftBoardRookies, type unionRookies } from "../../lib/helpers/draftBoard";
import { draftNightAlerts } from "../../lib/helpers/draftNight/draftNight";
import { marketOrder, marketPlaces, ownerPickSignal, pickNameIds, predictDraftPicks, type DraftPredictionView, type OwnerPickSignal } from "../../lib/helpers/draftPrediction";
import { rookieMarketValue } from "../../lib/helpers/rookiePool";
import type { useAlerts } from "../../hooks/useAlerts";
import { useAutoDraftSnapshots } from "../../hooks/useAutoDraftSnapshots";
import type { useDraftBoardProspects } from "../../hooks/useDraftBoardProspects";
import { useDraftNight } from "../../hooks/useDraftNight";
import { useKeptPractices } from "../../hooks/useKeptPractices";
import type { useLeagueOverview } from "../../hooks/useLeagueOverview";
import type { useMyDrafts } from "../../hooks/useMyDrafts";
import { useOwnerRookiePicks } from "../../hooks/useOwnerRookiePicks";
import type { useSleeperUser } from "../../hooks/useSleeperUser";
import type { AugmentedPick, SleeperDraft, SleeperDraftPick, SleeperLeague, SleeperPlayer, SleeperRoster } from "../../lib/types";
import type { useAuthState } from "./useAuthState";
import type { useHubRouting } from "./useHubRouting";
import type { useSimulatorState } from "./useSimulatorState";

type Routing = Pick<ReturnType<typeof useHubRouting>, "mainTab" | "draftHubSection">;

/** The user's network consensus is the market's order once its compile holds this many drafts. */
export const CONSENSUS_MIN_DRAFTS = 500;

/** The network consensus as the market reads it: whether it is on, and each rookie's average pick by normalized name. */
export function networkConsensusPicks(
  consensus: { rows: Array<{ player_name: string; avg_pick_no: number }>; draftCount: number } | null,
): { active: boolean; byName: Record<string, number> } {
  const active = !!consensus && consensus.draftCount >= CONSENSUS_MIN_DRAFTS;
  const byName: Record<string, number> = {};
  if (active) {
    consensus!.rows.forEach((row) => {
      if (row.player_name && row.avg_pick_no > 0) byName[normalizeRookieName(row.player_name)] = row.avg_pick_no;
    });
  }
  return { active, byName };
}

/**
 * The Live Draft Board's predictions (who each slot takes, from the market's order, each manager's other drafts and
 * the user's board) and draft night (every draft's row, its alerts, and the re-read of the selected league when a
 * pick lands). Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useDraftPredictions({
  supabaseUser, user, leagues, selectedLeague, rosters, allPicks, players, leagueOverviewData,
  draftPicks, draftSettings, draftBoardLoads, mainTab, draftHubSection,
  consensusCurrentYear, marketPool, myPickList, boardRookies, draftBoardProspects, draftWatch, myDraftSlotPicks,
  pickFcValues, leagueAdjustedFcValues,
  mergeDashboardAlerts, refreshDraftBoard, selectedLeagueRef, loadRosterRef, practiceSeason = null,
}: Routing & {
  supabaseUser: ReturnType<typeof useAuthState>["supabaseUser"];
  user: ReturnType<typeof useSleeperUser>["user"];
  leagues: SleeperLeague[];
  selectedLeague: SleeperLeague | null;
  rosters: SleeperRoster[];
  allPicks: AugmentedPick[];
  players: Record<string, SleeperPlayer>;
  leagueOverviewData: ReturnType<typeof useLeagueOverview>["leagueOverviewData"];
  /** The selected league's draft on the Live Draft Board, and the picks made in it. */
  draftPicks: SleeperDraftPick[];
  draftSettings: SleeperDraft | null;
  draftBoardLoads: boolean;
  /** The network consensus for this class (the user's compile), or null until it loads. */
  consensusCurrentYear: { rows: Array<{ player_name: string; avg_pick_no: number }>; draftCount: number } | null;
  marketPool: ReturnType<typeof unionRookies>;
  myPickList: ReturnType<typeof unionRookies>;
  boardRookies: ReturnType<typeof draftBoardRookies>;
  draftBoardProspects: ReturnType<typeof useDraftBoardProspects>["rows"];
  draftWatch: ReturnType<typeof useMyDrafts>;
  myDraftSlotPicks: ReturnType<typeof useSimulatorState>["myDraftSlotPicks"];
  pickFcValues: Record<string, number>;
  leagueAdjustedFcValues: Record<string, number>;
  mergeDashboardAlerts: ReturnType<typeof useAlerts>["mergeDashboardAlerts"];
  refreshDraftBoard: () => Promise<void>;
  /** The selected league and loadRoster as of the latest render (read when the pick-landed effect runs). */
  selectedLeagueRef: RefObject<SleeperLeague | null>;
  loadRosterRef: RefObject<((league: SleeperLeague, opts?: { fresh?: boolean }) => Promise<void>) | null>;
  /** The class of a practice rookie draft under way on the board (P3; null: none). The other managers' real drafts of
   *  that class are read for it, outside Weeks 1–17 as for a real draft. */
  practiceSeason?: string | null;
}) {
  // Drafted players keyed by both Sleeper player_id AND `name:<normalized>` so the rookie
  // board (which often contains name-only entries from FantasyCalc with no player_id)
  // can be filtered by name when the ID match misses.
  const draftedPlayerIds = useMemo(() => {
    const set = new Set<string>();
    for (const pick of draftPicks) {
      if (pick.player_id) set.add(String(pick.player_id));
      const player = players[pick.player_id];
      if (player?.full_name) set.add(`name:${normalizeRookieName(player.full_name)}`);
    }
    return set;
  }, [draftPicks, players]);

  // ── Draft board predictions (draft sync stage 6 / positional value stage 6) ──
  // The model and the 2026 backtest behind it are in lib/helpers/draftPrediction.ts. Everyone
  // else's slots: the market's order (marketOrder, unchanged) plus each manager's picks in his
  // other rookie drafts this class (useOwnerRookiePicks, read only while the Live Draft Board is
  // open on a draft that isn't finished). The user's own slots go down their board (myPickList).
  // Slots are allPicks' "round.pick-in-round" labels, which the grid reads.
  const myDraftRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id ?? null;
  const draftRosterOwners = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const r of rosters) {
      if (myDraftRosterId != null && Number(r.roster_id) === Number(myDraftRosterId)) continue;
      const ids = [r.owner_id, ...(r.co_owners ?? [])].filter((x): x is string => !!x).map(String);
      if (ids.length) m.set(Number(r.roster_id), ids);
    }
    return m;
  }, [rosters, myDraftRosterId]);
  const draftOwnerIds = useMemo(() => [...new Set([...draftRosterOwners.values()].flat())], [draftRosterOwners]);
  // A practice reads the class it drafts; the league's own draft of that class (not started) is left out as ever.
  const ownerSeason = practiceSeason ?? (draftSettings?.season ? String(draftSettings.season) : null);
  const ownerExcludeDraftId = draftSettings && String(draftSettings.season) === ownerSeason ? draftSettings.draft_id ?? null : null;
  const ownerRookiePicks = useOwnerRookiePicks(
    draftOwnerIds,
    ownerSeason,
    ownerExcludeDraftId,
    mainTab === "DRAFT" && draftHubSection === "BOARD" && draftBoardLoads
      && (practiceSeason != null || (!!draftSettings && draftSettings.status !== "complete")),
  );

  // Everyone else's pool in the market's order: the network consensus once the user's compile for
  // this year has CONSENSUS_MIN_DRAFTS drafts (its average pick, FantasyCalc / ADP for the tail),
  // else FantasyCalc value, then ADP, then the pool's order.
  // A rookie's value: the league's FC value by his Sleeper id, else his own (rookieMarketValue —
  // until 2026-11-28 any player of the same name in the player map, a veteran included).
  const draftMarket = useMemo(() => {
    const { active: consensusActive, byName: consensusByNormName } = networkConsensusPicks(consensusCurrentYear);
    return marketOrder(marketPool, {
      valueOf: (r) => rookieMarketValue(r, leagueAdjustedFcValues),
      consensusPickOf: (r) => consensusByNormName[normalizeRookieName(r.name)],
      consensusActive,
    });
  }, [marketPool, leagueAdjustedFcValues, consensusCurrentYear]);

  // Draft night: every draft's row, and every pick left read for the user against the market (hooks/useDraftNight.ts).
  // P4: every league's practice draft kept on this device, read alongside (never mixed into) the real drafts.
  const practiceLeagueIds = useMemo(() => leagues.map((l) => String(l.league_id)), [leagues]);
  const kept = useKeptPractices(practiceLeagueIds, user?.user_id ?? null);
  const draftNight = useDraftNight({
    watch: draftWatch, userId: user?.user_id ?? null, leagues, leagueOverviewData,
    prospects: draftBoardProspects, market: draftMarket, pickValues: pickFcValues, players,
    practices: kept.practices, practiceNow: kept.now,
  });
  // Site revamp R14a: every finished rookie draft and the board before / after the NFL draft are saved on their own
  // (Draft → History → Saved drafts / Saved boards), from what the watch and the board already hold.
  useAutoDraftSnapshots({
    supabaseUserId: supabaseUser?.id ?? null, enabled: draftBoardLoads && !!user, check: draftWatch.check,
    leagues, leagueOverviewData, market: draftMarket, players, prospects: draftBoardProspects,
  });
  // Alerts: on the clock, and a pick of the user's coming up that reads well over or under its price.
  useEffect(() => {
    if (!draftNight.live) return;
    const alerts = draftNightAlerts(draftNight.nights, Date.now());
    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [draftNight, mergeDashboardAlerts]);
  // The user's F7: during a draft a board a few hours old is too old (the player may be gone). A new pick in the
  // selected league's draft, seen by the watch within two minutes, re-reads the league past the caches: rosters
  // (the rookie is on a team now), traded picks, the draft and its picks.
  const selectedDraftRow = selectedLeague ? draftNight.byLeague.get(selectedLeague.league_id)?.row : undefined;
  const selectedDraftStamp = selectedLeague && selectedDraftRow && (selectedDraftRow.group === "clock" || selectedDraftRow.group === "drafting")
    ? `${selectedLeague.league_id}|${selectedDraftRow.made}` : null;
  const lastDraftStampRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastDraftStampRef.current;
    lastDraftStampRef.current = selectedDraftStamp;
    if (!selectedDraftStamp || !prev || prev === selectedDraftStamp) return;
    // Another league's stamp: a league switch, which loads the league itself.
    if (prev.split("|")[0] !== selectedDraftStamp.split("|")[0]) return;
    const league = selectedLeagueRef.current;
    if (!league) return;
    void loadRosterRef.current?.(league, { fresh: true });
    void refreshDraftBoard();
  }, [selectedDraftStamp, refreshDraftBoard, selectedLeagueRef, loadRosterRef]);

  const draftOwnerSignals = useMemo(() => {
    const drafts = ownerRookiePicks.check?.drafts ?? [];
    const signals = new Map<number, OwnerPickSignal>();
    for (const [rid, ids] of draftRosterOwners) {
      const s = ownerPickSignal(ids, drafts, ownerExcludeDraftId);
      if (s) signals.set(rid, s);
    }
    return { signals, nameIds: pickNameIds(drafts), draftsRead: drafts.length, season: ownerSeason };
  }, [ownerRookiePicks.check, draftRosterOwners, ownerExcludeDraftId, ownerSeason]);

  const predictedDraftPicks = useMemo(() => {
    if (!draftSettings || !rosters.length || !draftMarket.length || !selectedLeague) return {};
    const slotOwner = new Map<string, number>();
    allPicks.forEach((p) => { if (p.slot && p.owner_id) slotOwner.set(String(p.slot), Number(p.owner_id)); });
    const mySlots = new Set<string>(
      allPicks.filter((p: AugmentedPick) => myDraftRosterId != null && String(p.owner_id) === String(myDraftRosterId) && p.slot).map((p: AugmentedPick) => String(p.slot))
    );
    const madeByPickNo = new Map<number, SleeperDraftPick>();
    draftPicks.forEach((dp) => { if (dp.pick_no) madeByPickNo.set(Number(dp.pick_no), dp); });
    return predictDraftPicks({
      numTeams: rosters.length,
      numRounds: Number(draftSettings?.settings?.rounds ?? draftSettings?.rounds ?? 4),
      slotOwner,
      mySlots,
      madeByPickNo,
      nameOfPlayer: (id) => players[id]?.full_name,
      market: draftMarket,
      myList: myPickList,
      boardRankOf: (r) => boardRookies.findIndex((b) => sameRookie(b, r)) + 1,
      setPicks: myDraftSlotPicks,
      drafted: draftedPlayerIds,
      signals: draftOwnerSignals.signals,
      nameIds: draftOwnerSignals.nameIds,
    });
  }, [draftSettings, rosters.length, draftMarket, selectedLeague, allPicks, myDraftRosterId, draftPicks, players, myPickList, boardRookies, myDraftSlotPicks, draftedPlayerIds, draftOwnerSignals]);
  const draftPoolRanks = useMemo(() => marketPlaces(draftMarket), [draftMarket]);
  // What the Live Draft Board says about the predictions: how many managers' other drafts are in.
  const draftPredictionView = useMemo<DraftPredictionView>(() => ({
    managers: draftRosterOwners.size,
    managersWithDrafts: draftOwnerSignals.signals.size,
    draftsRead: draftOwnerSignals.draftsRead,
    loading: ownerRookiePicks.loading,
    error: ownerRookiePicks.error,
    retry: ownerRookiePicks.retry,
  }), [draftRosterOwners.size, draftOwnerSignals, ownerRookiePicks.loading, ownerRookiePicks.error, ownerRookiePicks.retry]);

  // The top of the user's draft board still on the board (boardRank = place on it).
  const topAvailableRookies = useMemo(
    () => boardRookies.filter((player) => !isDraftedRookie(player, draftedPlayerIds)).slice(0, 10),
    [boardRookies, draftedPlayerIds]
  );

  return { draftedPlayerIds, draftNight, predictedDraftPicks, draftPoolRanks, draftPredictionView, topAvailableRookies, draftOwnerSignals };
}
