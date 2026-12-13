"use client";
import { useEffect, useMemo, useState } from "react";
import { normalizeRookieName } from "../../components/draftHub/shared";
import { CURRENT_YEAR, DEFAULT_SCORING } from "../../lib/helpers";
import { draftBoardRookies, unionRookies } from "../../lib/helpers/draftBoard";
import { draftStage } from "../../lib/helpers/myDrafts";
import { rookieMarketPool } from "../../lib/helpers/rookiePool";
import { projectRookiesByRoster, rookieDraftDone, rookiePoolId } from "../../lib/helpers/rookieProjection";
import { getFcValuesRaw } from "../../lib/fcValuesStore";
import { logger } from "../../lib/logger";
import { consensusPlaceholder } from "../../lib/helpers/simRookies";
import { nextSeasonSummary, rookieStrength } from "../../lib/projections/outlook";
import { useDraftBoardProspects } from "../../hooks/useDraftBoardProspects";
import { useLiveDraftLeagueOrder } from "../../hooks/useLiveDraftLeagueOrder";
import { MY_DRAFTS_IDLE_MS, useMyDrafts } from "../../hooks/useMyDrafts";
import { ROOKIE_YEAR, type useRookieBoardState } from "../../hooks/useRookieBoardState";
import { useBoardRookieRows } from "../../hooks/useRookieProjections";
import type { useSleeperUser } from "../../hooks/useSleeperUser";
import type { AugmentedPick, RookieBoardPlayer, SleeperDraft, SleeperLeague, SleeperPlayer, SleeperRoster } from "../../lib/types";
import type { useAuthState } from "./useAuthState";
import type { useHubRouting } from "./useHubRouting";
import type { useNflState } from "./useNflState";
import type { useWinNowValues } from "./useWinNowValues";

type Routing = Pick<ReturnType<typeof useHubRouting>, "mainTab" | "draftHubSection">;

const log = logger("app/hooks/useRookieDraftPool");
const NO_ROOKIES: RookieBoardPlayer[] = [];

/**
 * The market's pool for the class the user's board is on. `rookies` is the calendar year's class (it turns January
 * 1) and the board turns to the next class at the Week 1 kickoff, so from September to New Year the two are a class
 * apart: the board's prospects were being matched by name to last spring's rookies. Then the pool is FantasyCalc's
 * rookies of the board's class (none until it lists them; Sleeper's ADP list has no next class before January), read
 * from the values the app already holds. Practice draft plan P3, 2026-12-12.
 */
function useClassRookies(rookies: RookieBoardPlayer[], classYear: number | null, active: boolean): RookieBoardPlayer[] {
  const other = classYear != null && String(classYear) !== ROOKIE_YEAR;
  const [loaded, setLoaded] = useState<{ year: number; pool: RookieBoardPlayer[] } | null>(null);
  useEffect(() => {
    if (!other || !active || classYear == null) return;
    let cancelled = false;
    getFcValuesRaw(2, true).then((raw) => {
      if (!cancelled) setLoaded({ year: classYear, pool: rookieMarketPool([], Array.isArray(raw) ? raw : [], classYear) });
    }, (e: unknown) => { log.warn("class rookie pool load failed", { err: String(e) }); });
    return () => { cancelled = true; };
  }, [other, active, classYear]);
  if (!other) return rookies;
  return loaded && loaded.year === classYear ? loaded.pool : NO_ROOKIES;
}

/**
 * The rookies a draft picks from: the watch on every rookie draft the user is in, the user's draft board in the
 * drafting league's order, the market's pool beside it, and (offseason) which rookie the Simulator's mock draft
 * gives each team. Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useRookieDraftPool({
  supabaseUser, user, leagues, selectedLeague, selectedLeagueRookieDraft, rosters, allPicks, players, rookies: calendarRookies,
  nflState, currentNflWeek, draftBoardLoads, mainTab, draftHubSection,
  pickFcValues, leagueAdjustedFcValues, winNow, rookiePracticeOn = false,
}: Routing & {
  supabaseUser: ReturnType<typeof useAuthState>["supabaseUser"];
  user: ReturnType<typeof useSleeperUser>["user"];
  leagues: SleeperLeague[];
  selectedLeague: SleeperLeague | null;
  /** The selected league's rookie draft for this season (loadRoster sets it with the rosters). */
  selectedLeagueRookieDraft: SleeperDraft | null;
  rosters: SleeperRoster[];
  allPicks: AugmentedPick[];
  players: Record<string, SleeperPlayer>;
  /** The market's rookie pool (sheet + Sleeper ADP + FantasyCalc). */
  rookies: ReturnType<typeof useRookieBoardState>["rookies"];
  nflState: ReturnType<typeof useNflState>["nflState"];
  currentNflWeek: number;
  /** False in Weeks 1–17 and until the NFL week is known: the Live Draft Board makes no Sleeper calls then. */
  draftBoardLoads: boolean;
  pickFcValues: Record<string, number>;
  leagueAdjustedFcValues: Record<string, number>;
  winNow: ReturnType<typeof useWinNowValues>;
  /** A practice rookie draft is kept for the selected league (P3): the Live Draft Board reads the league's order for
   *  it in Weeks 1–17 too. Nothing here calls Sleeper for it. */
  rookiePracticeOn?: boolean;
}) {
  // ── The offseason mock rookie draft reads the user's board (positional value stage 8) ──
  // Outside the regular season, while the selected league's rookie draft is still ahead, the
  // live Simulator gives the user's team their board in this league's order, as the server's sims do (the user's call,
  // 2026-11-28), so the board and the NFL seasons its order reads load then on any tab.
  const simMockDraftRuns = nflState != null && currentNflWeek === 0 && selectedLeague != null
    && !rookieDraftDone(selectedLeagueRookieDraft);

  // ── The user's draft board in the live draft (draft board sync Stage 4) ──
  // The Scouting prospects in the Draft Hub board's order, given the market
  // pool's ADP / FC by their linked Sleeper id (by name until linked). It drives the user's own predicted
  // slots, Top Available and the position counts; the pool (`rookies`) drives
  // everyone else's predictions and REACH/VALUE.
  // ── Draft night: one watch on every rookie draft the user is in (Finder rework stage 29) ──
  // hooks/useMyDrafts.ts, outside Weeks 1–17: a check every 2 minutes while a draft is under way, every 15 while
  // none is. The board loads on any tab once one of the drafts isn't finished.
  const draftWatch = useMyDrafts(
    user?.user_id ?? null, leagues.find((l) => l.season)?.season ?? CURRENT_YEAR, leagues, draftBoardLoads && !!user, MY_DRAFTS_IDLE_MS,
  );
  const anyDraftOpen = !!draftWatch.check?.drafts.some((d) => draftStage(d.status) !== "done");
  const boardActive = mainTab === "DRAFT" || simMockDraftRuns || anyDraftOpen;
  const { rows: draftBoardProspects, classYear: draftBoardClassYear } =
    useDraftBoardProspects(supabaseUser?.id ?? null, nflState, boardActive);
  // The market's rookies of the board's class (see useClassRookies).
  const rookies = useClassRookies(calendarRookies, draftBoardClassYear, boardActive);
  // In the drafting league's order (positional value stage 3): OVR place × the
  // league's multiplier on the user's Pick Values, as the Rookie Big Board's
  // "Order for" shows it; OVR until the NFL seasons load (on the Live Draft Board, and on any tab
  // while the offseason mock rookie draft runs).
  const liveDraftOrder = useLiveDraftLeagueOrder(
    draftBoardProspects, leagues, selectedLeague?.league_id ?? null, pickFcValues,
    (mainTab === "DRAFT" && draftHubSection === "BOARD" && (draftBoardLoads || rookiePracticeOn)) || simMockDraftRuns,
  );
  const liveDraftOrderView = liveDraftOrder.view;
  // A linked prospect (the Sleeper link, migration 110) is his Sleeper id; his FC value comes from
  // the player map by that id when Sleeper's ADP list (the pool) doesn't carry him.
  const boardRookies = useMemo(
    () => draftBoardRookies(liveDraftOrder.rows, rookies, (id) => players[id]?.value),
    [liveDraftOrder.rows, rookies, players],
  );
  // The user's slots go down the board, then past it into the pool.
  const myPickList = useMemo(() => unionRookies(boardRookies, rookies), [boardRookies, rookies]);
  // Everyone else picks from the pool plus any board prospect Sleeper doesn't list yet.
  const marketPool = useMemo(() => unionRookies(rookies, boardRookies), [rookies, boardRookies]);

  // ── Projected rookies per roster for the season simulator ────────────────
  // Runs a simplified draft sim to project which rookie lands on each team. Only active in
  // offseason mode — in-season, rookies are already on Sleeper rosters. Every team is covered,
  // not just the user's, so the simulator reflects the full offseason landscape for all owners.
  // As the weekly simulation-history cron does it (lib/helpers/simRookies.ts): the user's team
  // picks down their board in this league's order, then past it into the market (myPickList);
  // everyone else takes the market's best available (marketPool, by FC value); a rookie
  // FantasyCalc hasn't valued yet is worth his consensus place's pick value on the user's Pick
  // Values (consensusPlaceholder) until it does.
  const myRookieRosterId = useMemo(() => {
    const me = user?.user_id;
    if (!me) return null;
    const r = rosters.find((x) => x.owner_id === me || (x.co_owners ?? []).includes(me));
    return r ? Number(r.roster_id) : null;
  }, [rosters, user?.user_id]);
  const unvaluedRookieValue = useMemo(
    () => consensusPlaceholder(draftBoardProspects, liveDraftOrderView.curve),
    [draftBoardProspects, liveDraftOrderView.curve],
  );
  // Prediction model stage 16: while the model is the Simulator's offseason source, the mock draft's rookies read
  // the rookie model. A drafted rookie on Sleeper is already in the cron's next-season save (winNow.nextPpg, by
  // Sleeper id); the rest come from the draft board: a prospect's applied pick and his team's room, or before the
  // draft his place on the consensus big board. A rookie on neither keeps FC ÷ 425.
  const rookieModelRuns = simMockDraftRuns && winNow.nextPpg != null;
  const boardRookieRows = useBoardRookieRows(draftBoardProspects, draftBoardProspects[0]?.draft_class_year ?? null, rookieModelRuns);
  const offseasonLines = useMemo((): ReadonlyMap<string, number> | null => {
    const base = winNow.nextPpg;
    if (!base || !rookieModelRuns || boardRookieRows.size === 0) return base;
    const rules = selectedLeague?.scoring_settings ?? DEFAULT_SCORING;
    const byId = new Map<string, number>(), byName = new Map<string, number>();
    for (const p of draftBoardProspects) {
      const row = boardRookieRows.get(p.id);
      if (!row) continue;
      const s = nextSeasonSummary(row, rules);
      const strength = rookieStrength(s.ppg, s.games);
      if (p.sleeper_id) byId.set(String(p.sleeper_id), strength);
      const key = normalizeRookieName(p.name);
      if (key && !byName.has(key)) byName.set(key, strength);
    }
    const out = new Map(base);
    for (const r of marketPool) {
      const id = rookiePoolId(r);
      if (out.has(id)) continue;
      const strength = (r.player_id ? byId.get(String(r.player_id)) : undefined) ?? byName.get(normalizeRookieName(r.name));
      if (strength != null) out.set(id, strength);
    }
    return out;
  }, [winNow.nextPpg, rookieModelRuns, boardRookieRows, draftBoardProspects, marketPool, selectedLeague?.scoring_settings]);
  const projectedRookiesByRoster = useMemo(
    () => projectRookiesByRoster({
      selectedLeague,
      nflState,
      draftSettings: selectedLeagueRookieDraft,
      rosters,
      rookies: marketPool,
      allPicks,
      leagueAdjustedFcValues,
      ownPickLists: myRookieRosterId != null && boardRookies.length
        ? new Map([[myRookieRosterId, myPickList]])
        : undefined,
      unvaluedRookieValue,
    }),
    [
      selectedLeague,
      nflState,
      selectedLeagueRookieDraft,
      rosters,
      marketPool,
      allPicks,
      leagueAdjustedFcValues,
      myRookieRosterId,
      boardRookies.length,
      myPickList,
      unvaluedRookieValue,
    ]
  );

  return {
    draftWatch, draftBoardProspects, draftBoardClassYear, liveDraftOrderView,
    boardRookies, myPickList, marketPool, unvaluedRookieValue,
    offseasonLines, projectedRookiesByRoster,
  };
}
