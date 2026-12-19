"use client";
// ============================================================
// Settings & Upkeep (stage R17 of the 2026-12-02 site revamp plan), opened from
// the gear in the top bar (the phone's More on a phone). Four tabs, the tab in
// the address (`?page=settings&tab=upkeep`):
//
//   Settings       To-Do kinds on / off, the tanking-league swap points, the
//                  phone bar's two middle slots, and the grade cutlines (read
//                  only: they are fitted, see Upkeep's refit chores)
//   What's hidden  every show / hide rule by the time of year or a team's state,
//                  and whether it is showing now (lib/settings/hiddenWhen.ts)
//   Upkeep         the weekly backup's last run, the yearly chores with Done
//                  marks (lib/settings/upkeep.ts), and the screens least used
//   Report cards   the app's four report cards on one page; each opens in full
//                  where it lives (the Projections Accuracy tab is untouched)
//
// The choices are saved to the account (user_settings, migration 130) through
// hooks/useAppSettings.ts, read by every screen from lib/AppSettingsContext.
// ============================================================
import React, { useMemo, useState } from "react";
import Tabs from "./ui/Tabs";
import type { SettingsTab } from "../lib/siteNav";
import type { SleeperLeague, SleeperNFLState, TradeAttempt } from "../lib/types";
import SettingsPanel from "./settings/SettingsPanel";
import HiddenWhenPanel from "./settings/HiddenWhenPanel";
import UpkeepPanel from "./settings/UpkeepPanel";
import ReportCardsPanel, { type ReportCardTarget } from "./settings/ReportCardsPanel";
import { useAppSettingsContext } from "../lib/AppSettingsContext";
import { choresDue } from "../lib/settings/upkeep";
import type { ArchivedLeaguesView } from "../hooks/useArchivedLeagues";

export interface SettingsHubProps {
  tab: SettingsTab;
  setTab: (tab: SettingsTab) => void;
  uid: string | null;
  nflState: SleeperNFLState | null;
  /** The user's leagues: Settings lists them for the per-league switches. */
  leagues?: readonly SleeperLeague[];
  /** The leagues archived in Sleeper, left out of `leagues`. */
  leagueArchive?: ArchivedLeaguesView;
  /** Every offer the user has logged (the Finder's report card). */
  tradeAttempts: readonly TradeAttempt[];
  /** Open a report card where it lives. */
  onOpenReportCard: (target: ReportCardTarget) => void;
}

function SettingsHub({ tab, setTab, uid, nflState, leagues, leagueArchive, tradeAttempts, onOpenReportCard }: SettingsHubProps) {
  const { settings } = useAppSettingsContext();
  // The clock is read once when the screen opens: chores move by the day.
  const [openedAt] = useState(() => Date.now());
  const due = useMemo(() => choresDue(settings.upkeepDone, openedAt), [settings.upkeepDone, openedAt]);
  const tabs = [
    { id: "SETTINGS" as const, label: "Settings" },
    { id: "HIDDEN" as const, label: "What's hidden when", short: "Hidden when" },
    { id: "UPKEEP" as const, label: "Upkeep", count: due || undefined, countNote: due ? `${due} chore${due === 1 ? "" : "s"} due` : undefined },
    { id: "REPORT_CARDS" as const, label: "Report cards" },
  ];
  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      <h1 className="font-display text-[36px] font-bold uppercase leading-none tracking-[0.02em] text-ink">Settings &amp; Upkeep</h1>
      <Tabs label="Settings and Upkeep" className="mb-5 mt-3.5" active={tab} onSelect={setTab} tabs={tabs} />
      {tab === "SETTINGS" && <SettingsPanel leagues={leagues} leagueArchive={leagueArchive} />}
      {tab === "HIDDEN" && <HiddenWhenPanel nflState={nflState} />}
      {tab === "UPKEEP" && <UpkeepPanel uid={uid} />}
      {tab === "REPORT_CARDS" && <ReportCardsPanel tradeAttempts={tradeAttempts} nflState={nflState} onOpen={onOpenReportCard} />}
    </div>
  );
}

export default React.memo(SettingsHub);
