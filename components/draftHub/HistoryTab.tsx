"use client";
// ============================================================
// The Draft screen's History tab (stage R14a of the 2026-12-02 site revamp plan)
// ============================================================
// Draft History (the league's past drafts, the network consensus, the user's
// own picks, Pick Slot Grades) and Historical Boards & Drafts (the saved
// boards and league drafts) were two tabs; they are one row of six views
// here. The past-drafts views stay mounted while a saved view is open, so
// moving between them doesn't read the history again.
//
// Saved boards and drafts are written on their own since R14a
// (hooks/useAutoDraftSnapshots.ts): every finished rookie draft, and the
// board before and after the NFL draft. Every startup is saved too (startup
// draft plan S8, 2026-12-10: hooks/useAutoStartupSnapshots.ts), with its report
// and the blend's grade a season on (SavedStartups.tsx).
// ============================================================
import { useState } from "react";
import { useVisitTab } from "../../lib/hooks/useVisitTab";
import { DRAFT_HISTORY_VIEW_ROW } from "../../lib/siteNav";
import Tabs from "../ui/Tabs";
import DraftHistory from "./DraftHistory";
import HistoricalBigBoards from "./HistoricalBigBoards";
import HistoricalLeagueDrafts from "./HistoricalLeagueDrafts";
import SavedStartups from "./SavedStartups";
import type { DraftHistoryView } from "./DraftHistory/hooks/useDraftHistory";
import type { SleeperLeague, SleeperNFLState, SleeperUser } from "../../lib/types";

export type HistoryView = DraftHistoryView | "SAVED_BOARDS" | "SAVED_DRAFTS" | "SAVED_STARTUPS";

const VIEWS: readonly { id: HistoryView; label: string; short?: string }[] = [
  { id: "LEAGUE", label: "League Board", short: "League" },
  { id: "CONSENSUS", label: "Consensus Board", short: "Consensus" },
  { id: "MY_PICKS", label: "My Picks" },
  { id: "GRADES", label: "Pick Slot Grades", short: "Slot Grades" },
  { id: "SAVED_BOARDS", label: "Saved boards", short: "Boards" },
  { id: "SAVED_DRAFTS", label: "Saved drafts", short: "Drafts" },
  { id: "SAVED_STARTUPS", label: "Saved startups", short: "Startups" },
];

const VIEW_IDS: readonly HistoryView[] = VIEWS.map((v) => v.id);


const isSaved = (v: HistoryView): v is "SAVED_BOARDS" | "SAVED_DRAFTS" | "SAVED_STARTUPS" =>
  v === "SAVED_BOARDS" || v === "SAVED_DRAFTS" || v === "SAVED_STARTUPS";

export default function HistoryTab({ leagues, user, nflState }: { leagues: SleeperLeague[]; user: SleeperUser | null; nflState: SleeperNFLState | null }) {
  // Remembered for the visit, like the other rows of tabs inside a screen.
  const [view, setView] = useVisitTab<HistoryView>({ row: DRAFT_HISTORY_VIEW_ROW }, VIEW_IDS, "LEAGUE");
  // The past-drafts views keep the last one open while a saved view shows.
  const [pastView, setPastView] = useState<DraftHistoryView>(() => (isSaved(view) ? "LEAGUE" : view));
  const select = (v: HistoryView) => {
    setView(v);
    if (!isSaved(v)) setPastView(v);
  };

  return (
    <div>
      <Tabs
        label="Draft history"
        small
        className="mb-5"
        active={view}
        onSelect={select}
        tabs={VIEWS.map((v, i) => ({ id: v.id, label: v.label, short: v.short, divider: i === 4 }))}
      />
      <div hidden={isSaved(view)}>
        <DraftHistory leagues={leagues} user={user} view={pastView} />
      </div>
      {view === "SAVED_BOARDS" && <HistoricalBigBoards />}
      {view === "SAVED_DRAFTS" && <HistoricalLeagueDrafts />}
      {view === "SAVED_STARTUPS" && <SavedStartups nflState={nflState} />}
    </div>
  );
}
