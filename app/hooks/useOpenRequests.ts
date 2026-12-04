"use client";
import { useCallback, useState } from "react";
import { DRAFT_HISTORY_VIEW_ROW, rememberSubTab } from "../../lib/siteNav";
import type { ReportCardTarget } from "../../components/settings/ReportCardsPanel";
import type { useHubRouting } from "./useHubRouting";

type Routing = Pick<ReturnType<typeof useHubRouting>, "setMainTab" | "setScoutingTab" | "setDataHubTab" | "setTradeHubSection" | "setDraftHubSection">;

/**
 * Things asked for from one screen and opened on another: a prospect found by the search, a report card, a player's
 * card and his Projections page, the Finder on one owner. Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useOpenRequests({ setMainTab, setScoutingTab, setDataHubTab, setTradeHubSection, setDraftHubSection }: Routing) {
  // A prospect found by the search (R17): Scouting opens his board once its prospects have loaded.
  const [scoutingProspectRequest, setScoutingProspectRequest] = useState<{ id: string } | null>(null);
  const openProspectFromSearch = useCallback((id: string) => {
    setScoutingProspectRequest({ id });
    setScoutingTab("prospects");
    setMainTab("SCOUTING_HUB");
  }, [setScoutingTab, setMainTab]);
  const clearScoutingProspectRequest = useCallback(() => setScoutingProspectRequest(null), []);
  // Settings & Upkeep → Report cards (R17): each card opens in full where it lives. A tab row inside a screen
  // (Projections, Scouting's Analysis, Draft History) opens on the card through its visit memory.
  const openReportCard = useCallback((target: ReportCardTarget) => {
    switch (target) {
      case "projections":
        rememberSubTab("projections", "ACCURACY");
        setDataHubTab("PROJECTIONS");
        setMainTab("DATA_HUB");
        break;
      case "nfl":
        rememberSubTab("scouting-analysis", "Report");
        setScoutingTab("analysis");
        setMainTab("SCOUTING_HUB");
        break;
      case "finder":
        setTradeHubSection("HISTORY");
        setMainTab("TRADE_HUB");
        break;
      case "pick-slots":
        rememberSubTab(DRAFT_HISTORY_VIEW_ROW, "GRADES");
        setDraftHubSection("HISTORY");
        setMainTab("DRAFT");
        break;
    }
  }, [setDataHubTab, setMainTab, setScoutingTab, setTradeHubSection, setDraftHubSection]);
  // A player's name anywhere opens his card (site revamp R10, components/players/PlayerCard.tsx, shown by the shell).
  // The card's "Projections page" opens his page in Players → Projections: a new request each tap, so asking for the
  // same player again reopens it; cleared once the hub has opened it, so coming back later doesn't reopen it.
  const [playerCardId, setPlayerCardId] = useState<string | null>(null);
  const openPlayer = useCallback((id: string) => setPlayerCardId(id), []);
  const closePlayerCard = useCallback(() => setPlayerCardId(null), []);
  const [playerPageRequest, setPlayerPageRequest] = useState<{ id: string } | null>(null);
  const openProjectionsPage = useCallback((id: string) => {
    setPlayerCardId(null);
    setPlayerPageRequest({ id });
    setDataHubTab("PROJECTIONS");
    setMainTab("DATA_HUB");
  }, [setMainTab, setDataHubTab]);
  const onPlayerPageTaken = useCallback(() => setPlayerPageRequest(null), []);
  // "Find offers for them" on the League page's owner panel (site revamp R5): the Finder opens on that owner. A new
  // request each tap (the Trade Hub takes each one once).
  const [finderOwnerRequest, setFinderOwnerRequest] = useState<{ leagueId: string; rosterId: number; at: number } | null>(null);
  const openFinderForOwner = useCallback((leagueId: string, rosterId: number) => {
    setFinderOwnerRequest({ leagueId, rosterId, at: Date.now() });
    setTradeHubSection("FIND");
    setMainTab("TRADE_HUB");
  }, [setMainTab, setTradeHubSection]);

  return {
    scoutingProspectRequest, openProspectFromSearch, clearScoutingProspectRequest,
    openReportCard,
    playerCardId, openPlayer, closePlayerCard,
    playerPageRequest, openProjectionsPage, onPlayerPageTaken,
    finderOwnerRequest, openFinderForOwner,
  };
}
