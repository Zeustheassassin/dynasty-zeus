"use client";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
import { useConfirm } from "../../lib/ConfirmContext";
import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "../../lib/supabaseclient";
import { getLeagueChainIndex } from "../../hooks/useLeagueChain";
import { chainLeagueIds } from "../../lib/leagueChain";
import { usePlayers } from "../../lib/PlayersContext";
import { useAuth } from "../../lib/AuthContext";
import { useLeague } from "../../lib/LeagueContext";
import { BASE_YEAR, FANTASY_CHAMPIONSHIP_WEEK } from "../../lib/helpers";
import { removeLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import { logger } from "../../lib/logger";
import type {
  SleeperUser, SleeperDraft, SleeperDraftPick,
  AugmentedPick, RookieBoardPlayer, PredictedPick, DraftPoolRanks,
  LeagueDraftSnapshotData, LeagueDraftSnapshotPick,
} from "../../lib/types";
import { posColor, normalizeRookieName } from "./shared";
import { isDraftedRookie } from "../../lib/helpers/draftBoard";
import { isStartupDraft } from "../../lib/helpers/myDrafts";
import { leaguePlaceTitle, pricedPlaces, rateText, shiftsText, type LeaguePlace } from "../../lib/helpers/leagueBoard";
import { LINE_POSITIONS, uncountedScoringKeys } from "../../lib/helpers/nflSeasonLines";
import type { LiveDraftOrderView } from "../../hooks/useLiveDraftLeagueOrder";
import { predictionWhy, type DraftPredictionView } from "../../lib/helpers/draftPrediction";
import type { GridPick } from "./shared";

// Rookie-draft class year tracks the CALENDAR (upcoming class), not the NFL season.
const ROOKIE_YEAR = String(BASE_YEAR);

const log = logger("LiveDraftBoard");

const MAX_ROUNDS = 6;
const ROUNDS = Array.from({ length: MAX_ROUNDS }, (_, i) => i + 1);

interface LiveDraftBoardProps {
  myDraftSlotPicks: Record<string, string>;
  setMyDraftSlotPicks: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  draftSlotEditing: string | null;
  setDraftSlotEditing: (slot: string | null) => void;
  draftSlotSearchQuery: string;
  setDraftSlotSearchQuery: (query: string) => void;
  user: SleeperUser | null;
  draftSettings: SleeperDraft | null;
  draftPicks: SleeperDraftPick[];
  draftOrder: Record<string, number>;
  allPicks: AugmentedPick[];
  /** The user's draft board (position counts, Top Available). */
  boardRookies: RookieBoardPlayer[];
  /** The board, then the market pool past it (the slot picker). */
  myPickList: RookieBoardPlayer[];
  draftedPlayerIds: Set<string>;
  predictedDraftPicks: Record<string, PredictedPick>;
  draftPoolRanks: DraftPoolRanks;
  topAvailableRookies: RookieBoardPlayer[];
  /** The order the board is in: the drafting league's view (positional value stage 3), or OVR until it loads. */
  orderView: LiveDraftOrderView;
  /** Where the predictions stand: how many of the other managers’ drafts this year are read. */
  predictionView?: DraftPredictionView;
  refreshDraftBoard: () => void;
  loadingDraftRefresh: boolean;
  /** Weeks 1–17 (isDraftBoardDormant): the board is blank and nothing on it calls Sleeper. */
  dormant: boolean;
  /** Open the Draft screen's History tab (the off-season note's button: History is out of the tab row then). */
  onOpenHistory?: () => void;
  /** Open the Startup Board: the league's only draft is its startup (startup draft plan S6). */
  onOpenStartupBoard?: () => void;
  /** A practice rookie draft (practice draft plan P3). */
  practice?: LiveBoardPractice;
}

/** What a practice rookie draft adds to the board (components/draftHub/PracticeRookie.tsx draws the panel). */
export interface LiveBoardPractice {
  /** Above the board (and under the in-season note): the offer, or the controls and the room's picks. */
  panel: ReactNode;
  /** A practice is under way: the draft, its picks and the predictions handed in are the practice's. Nothing of it is
   *  saved: no set picks are read or written, no snapshot, no refresh from Sleeper. */
  on: boolean;
  /** The team in each column, column 1 first (the practice's order). */
  headerNames?: string[];
  /** The pick on the clock ("2.05"), and whether it is the user's. */
  clockSlot?: string | null;
  clockMine?: boolean;
  /** His pick, when he is on the clock. */
  onDraft?: (r: RookieBoardPlayer) => void;
}

/** Under the legend: what the predictions read, or why they’re the market’s order alone. */
function PredictionNote({ view }: { view: DraftPredictionView }) {
  if (view.loading) {
    return <div className="mb-3 text-[12px] text-slate-500">Reading the other managers’ rookie drafts this year… (predictions follow the market until they’re in)</div>;
  }
  if (view.error) {
    return (
      <div className="mb-3 text-[12px] text-amber-300">
        {view.error} Predictions follow the market’s order alone.{" "}
        <button type="button" onClick={view.retry} className="underline hover:text-amber-200">Retry</button>
      </div>
    );
  }
  if (!view.managers) return null;
  if (!view.managersWithDrafts) {
    return <div className="mb-3 text-[12px] text-slate-500">None of the other managers has picked in another rookie draft this year yet, so predictions follow the market’s order.</div>;
  }
  return (
    <div className="mb-3 text-[12px] text-slate-500">
      Predictions: the market’s order, then each manager’s picks in his other rookie drafts this year ({view.managersWithDrafts} of {view.managers} managers, {view.draftsRead} draft{view.draftsRead === 1 ? "" : "s"} read). A manager who took a player elsewhere is likelier to take him again (less so in round 1). Roster need isn’t used: it didn’t predict the 2026 drafts.
    </div>
  );
}

const multText = (pos: string, m: number | null) => `${pos} ×${m == null ? "1.00" : m.toFixed(2)}`;

/** The board is in the drafting league's order (else it's in OVR order). */
const inLeagueOrder = (v: LiveDraftOrderView) => !!(v.format && v.value && v.curve && v.rate);

/** What order Top Available and the user's own slots are in: the drafting league's, or OVR and why. */
function OrderNote({ view }: { view: LiveDraftOrderView }) {
  const { format, value, curve, rate, scoreName, seasons, error, retry } = view;
  const drop = " Players drop off once drafted in this Sleeper draft.";
  let body: ReactNode;
  if (!format) {
    body = <>Your Rookie Big Board (Scouting OVR order).{drop}</>;
  } else if (error) {
    body = (
      <span className="text-rose-300">
        {error} Your board stays in OVR order here.{" "}
        <button onClick={retry} className="ml-1 rounded bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700">Retry</button>
      </span>
    );
  } else if (!value) {
    const span = seasons.length ? ` ${seasons[0]}–${seasons[seasons.length - 1]}` : "";
    body = <>Reading the{span} NFL seasons for {format.name}&apos;s numbers… your board stays in OVR order until then.</>;
  } else if (!curve) {
    body = <>No pick values for this class yet (Draft Hub → Pick Values), so your board stays in OVR order.{drop}</>;
  } else if (!rate) {
    body = (
      <>
        Too few of your top {pricedPlaces(curve)} have a {scoreName} score to read what a point of it is worth on your {curve.year}{" "}
        Pick Values, so your board stays in OVR order.{drop}
      </>
    );
  } else {
    const uncounted = uncountedScoringKeys(format.scoring).length;
    body = (
      <>
        {format.name}&apos;s order:{" "}
        <span className="font-semibold text-slate-300">
          {LINE_POSITIONS.map((pos) => multText(pos, value.mult[pos])).join(" · ")}
        </span>{" "}
        against your usual format (League Formats shows why{uncounted > 0 ? `; ${uncounted} of this league's rules aren't counted` : ""}).
        {" "}{rateText(rate, scoreName, curve.year)}, so in {scoreName} those are{" "}
        <span className="font-semibold text-slate-300">{shiftsText(LINE_POSITIONS, value.mult, rate)}</span>, and your board sorts
        by {scoreName} plus that, the same order as Rookie Big Board → Order for {format.name}. Your own predicted slots and the
        slot picker go down it too; everyone else&apos;s predictions still read the market.{drop}
      </>
    );
  }
  return <p className="text-sm text-slate-400">{body}</p>;
}

/** "OVR 7 ▲4" beside a Top Available place in a league's order; the math in the tooltip. */
function OvrMove({ lp, pos, view }: { lp: LeaguePlace; pos: string; view: LiveDraftOrderView }) {
  const d = lp.ovr - lp.place;
  const tone = d > 0 ? "text-teal-300" : d < 0 ? "text-rose-300" : "text-slate-500";
  const mark = d > 0 ? ` ▲${d}` : d < 0 ? ` ▼${-d}` : "";
  const label = d > 0 ? `Up ${d} from OVR ${lp.ovr}` : d < 0 ? `Down ${-d} from OVR ${lp.ovr}` : `Same as OVR ${lp.ovr}`;
  const title = view.format ? leaguePlaceTitle(lp, pos, view.scoreName, view.format.name) : label;
  return (
    <span title={title} aria-label={label} className={`ml-2 text-[12px] font-semibold tabular-nums ${tone}`}>
      OVR {lp.ovr}{mark}
    </span>
  );
}

export default function LiveDraftBoard({
  myDraftSlotPicks, setMyDraftSlotPicks,
  draftSlotEditing, setDraftSlotEditing,
  draftSlotSearchQuery, setDraftSlotSearchQuery,
  user,
  draftSettings, draftPicks, draftOrder, allPicks,
  boardRookies, myPickList, draftedPlayerIds, predictedDraftPicks, draftPoolRanks, topAvailableRookies,
  orderView,
  predictionView,
  refreshDraftBoard, loadingDraftRefresh,
  dormant,
  onOpenHistory,
  onOpenStartupBoard,
  practice,
}: LiveDraftBoardProps) {
  const confirm = useConfirm();
  const practicing = !!practice?.on;
  const myClockSlot = practicing && practice?.clockMine ? practice.clockSlot ?? null : null;
  // The top bar's refresh (site revamp R2); none in season, when the board reads nothing, and none for a practice.
  useRefreshSpot(dormant || practicing ? null : {
    id: "live-draft-board",
    label: "Re-read this league's draft and its picks from Sleeper",
    updatedAt: null,
    busy: loadingDraftRefresh,
    onRefresh: refreshDraftBoard,
  });
  const players = usePlayers();
  const { supabaseUser } = useAuth();
  const { selectedLeague, rosters, users } = useLeague();

  const myRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;
  const rosterToName: Record<number, string> = {};
  rosters.forEach((r) => {
    rosterToName[Number(r.roster_id)] = users[r.owner_id] || `Team ${r.roster_id}`;
  });

  // Save Snapshot state — visible only when the live draft is complete.
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [snapshotName, setSnapshotName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const draftIsComplete = draftSettings?.status === "complete" && !practicing;
  // A made pick's player: Sleeper's map, else what the pick itself says (a rookie Sleeper doesn't list yet).
  const pickedPlayer = (dp: SleeperDraftPick | undefined): { full_name: string; position: string; team: string } | null => {
    if (!dp) return null;
    const p = players[dp.player_id];
    const own = [dp.metadata?.first_name, dp.metadata?.last_name].filter(Boolean).join(" ");
    const full_name = p?.full_name || own;
    if (!full_name) return null;
    return { full_name, position: p?.position || dp.metadata?.position || "", team: p?.team || dp.metadata?.team || "" };
  };

  async function saveSnapshot() {
    if (!supabaseUser || !snapshotName.trim() || !draftSettings) return;
    setSaving(true);
    const numTeams = rosters.length;
    const numRounds = Number(draftSettings?.settings?.rounds ?? draftSettings?.rounds ?? 4);

    const headers = Array.from({ length: numTeams }, (_, i) => i + 1).map((slot) => {
      const userId = Object.keys(draftOrder).find((uid) => draftOrder[uid] === slot) ?? null;
      return { slot, userId, username: (userId && users[userId]) || `Team ${slot}` };
    });

    const picks: LeagueDraftSnapshotPick[] = draftPicks
      .filter((dp) => dp.pick_no && dp.player_id)
      .map((dp) => {
        const p = players[dp.player_id];
        const round = Number(dp.round);
        const slotInRound = ((Number(dp.pick_no) - 1) % numTeams) + 1;
        const slot = `${round}.${String(slotInRound).padStart(2, "0")}`;
        const poolRank =
          draftPoolRanks.byPlayerId[String(dp.player_id)] ??
          draftPoolRanks.byName[normalizeRookieName(p?.full_name || "")] ??
          0;
        return {
          slot,
          pickNo:        Number(dp.pick_no),
          round,
          slotInRound,
          playerId:      String(dp.player_id),
          name:          p?.full_name || "",
          position:      p?.position || dp.metadata?.position || "",
          team:          p?.team || dp.metadata?.team || "",
          drafterUserId: dp.picked_by || null,
          drafterName:   (dp.picked_by && users[dp.picked_by]) || "",
          poolRank,
        };
      })
      .sort((a, b) => a.pickNo - b.pickNo);

    const snapshot_data: LeagueDraftSnapshotData = {
      leagueName: selectedLeague?.name || "",
      leagueId:   selectedLeague?.league_id || null,
      season:     draftSettings.season || ROOKIE_YEAR,
      numTeams,
      numRounds,
      headers,
      picks,
      // The draft it is, so the automatic save (hooks/useAutoDraftSnapshots.ts) doesn't save it again.
      ...(draftSettings.draft_id ? { draftId: String(draftSettings.draft_id) } : {}),
    };

    const { error } = await supabase
      .from("league_draft_snapshots")
      .upsert(
        { user_id: supabaseUser.id, name: snapshotName.trim(), snapshot_data, saved_at: new Date().toISOString() },
        { onConflict: "user_id,name" }
      );
    setSaving(false);
    if (error) {
      log.error("league draft snapshot save failed", { err: error.message });
    } else {
      setSaveSuccess(true);
      setTimeout(() => { setSaveSuccess(false); setShowSaveModal(false); setSnapshotName(""); }, 1000);
    }
  }

  // Auto-cleanup: drop placeholder picks for slots that now have actual draft picks,
  // and drop placeholders whose player has been drafted elsewhere. Runs whenever the
  // Sleeper draft data changes. The save effect persists the cleanup to Supabase.
  useEffect(() => {
    if (!Object.keys(myDraftSlotPicks).length) return;
    setMyDraftSlotPicks((prev) => {
      const cleaned: Record<string, string> = {};
      let changed = false;
      for (const [slot, playerId] of Object.entries(prev)) {
        // Placeholder values can be either a Sleeper player_id OR a raw name. Check both forms
        // so name-only placeholders (e.g. unmatched FantasyCalc names) get cleaned when picked.
        if (draftedPlayerIds.has(String(playerId))) { changed = true; continue; }
        if (draftedPlayerIds.has(`name:${normalizeRookieName(String(playerId))}`)) { changed = true; continue; }
        const m = slot.match(/^(\d+)\.(\d+)$/);
        if (m) {
          const round = Number(m[1]);
          const slotNum = Number(m[2]);
          // Match by overall pick_no — placeholder slot 2.05 means "5th pick of round 2"
          // (linear display), not "team at draft_slot 5's round-2 pick" which differs in snake.
          const overallPickNo = (round - 1) * rosters.length + slotNum;
          const hasActualPick = draftPicks.some((dp) => dp.pick_no === overallPickNo);
          if (hasActualPick) { changed = true; continue; }
        }
        cleaned[slot] = playerId;
      }
      return changed ? cleaned : prev;
    });
  }, [draftPicks, draftedPlayerIds, rosters, myDraftSlotPicks, setMyDraftSlotPicks]);

  // In season there's no draft to follow, so no board and no Refresh — useAppState
  // doesn't load the board then either (user 10/10).
  if (dormant) {
    return (
      <>
      <div role="status" className="max-w-xl mx-auto mt-8 mb-8 rounded-xl border border-slate-700 bg-slate-800/50 p-6 text-center">
        <div className="text-sm font-semibold text-slate-200">Rookie drafts are done for the season</div>
        <p className="mt-2 text-xs text-slate-400">
          The Live Draft Board is off through Week {FANTASY_CHAMPIONSHIP_WEEK} and comes back after it for
          next year&apos;s draft.
        </p>
        {onOpenHistory && (
          <button
            type="button"
            onClick={onOpenHistory}
            className="mt-4 h-[34px] rounded-lg border border-line-strong px-4 text-[13px] font-semibold text-ink hover:bg-raised"
          >
            Open past drafts
          </button>
        )}
        {practice?.panel && <p className="mt-3 text-xs text-slate-400">It opens below for a practice draft only.</p>}
      </div>
      {practice?.panel}
      </>
    );
  }

  // The league's draft is its startup (it has no rookie draft yet): this board is a rookie board of six rounds at
  // most, so the startup is shown on the Startup Board (startup draft plan S6).
  if (draftSettings && isStartupDraft(draftSettings)) {
    return (
      <div role="status" className="mx-auto mt-8 max-w-xl rounded-[14px] border border-line bg-card p-6 text-center">
        <div className="text-[15px] font-semibold text-ink">{selectedLeague?.name ?? "This league"}&apos;s draft is its startup</div>
        <p className="mt-2 text-[13px] text-ink-2">
          {Number(draftSettings.settings?.rounds ?? draftSettings.rounds) || "Its"} rounds, and no rookie draft yet. The Startup Board follows it live: the best
          available by the blend, the draft grid and your team by lineup slot.
        </p>
        {onOpenStartupBoard && (
          <button type="button" onClick={onOpenStartupBoard}
            className="mt-4 h-[34px] rounded-lg border border-line-strong px-4 text-[13px] font-semibold text-ink hover:bg-raised">
            Open the Startup Board
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      {/* Save Snapshot modal — opened from the toolbar once the draft is complete. */}
      {showSaveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => { if (!saving) setShowSaveModal(false); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-draft-snapshot-title"
            tabIndex={-1}
            onKeyDown={(e) => { if (e.key === "Escape" && !saving) setShowSaveModal(false); }}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-5 w-full max-w-sm mx-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="save-draft-snapshot-title" className="text-white font-semibold text-sm mb-1">Save Draft Snapshot</h2>
            <p className="text-slate-500 text-xs mb-4">
              Finished drafts are saved on their own (History → Saved drafts). This saves one more under a name you choose; the same name overwrites.
            </p>
            <input
              autoFocus
              type="text"
              placeholder={`e.g. ${selectedLeague?.name || "League"} ${draftSettings?.season || ROOKIE_YEAR}`}
              value={snapshotName}
              onChange={(e) => setSnapshotName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") saveSnapshot(); }}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white text-sm placeholder-slate-500 focus:outline-none focus:border-indigo-500 mb-4"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowSaveModal(false)}
                disabled={saving}
                className="px-4 py-1.5 text-sm text-slate-400 hover:text-white transition disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={saveSnapshot}
                disabled={saving || !snapshotName.trim()}
                className={`px-4 py-1.5 text-sm font-semibold rounded-lg transition disabled:opacity-50 ${
                  saveSuccess
                    ? "bg-emerald-600 text-white"
                    : "bg-indigo-600 hover:bg-indigo-500 text-white"
                }`}
              >
                {saveSuccess ? "Saved ✓" : saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {practice?.panel}

      {/* Toolbar: Reset Picks + Save Snapshot + Refresh */}
      <div className="flex justify-end gap-2 mb-3">
        {draftIsComplete && supabaseUser && (
          <button
            onClick={() => setShowSaveModal(true)}
            className="flex items-center gap-2 px-4 py-1.5 text-xs font-semibold bg-indigo-700 hover:bg-indigo-600 text-white rounded-lg transition"
          >
            💾 Save Snapshot
          </button>
        )}
        {Object.keys(myDraftSlotPicks).length > 0 && (
          <button
            onClick={async () => {
              if (!(await confirm({ title: "Reset your picks for this league?", body: "Every pick you set by hand is cleared. This cannot be undone.", confirmLabel: "Reset picks", danger: true }))) return;
              setMyDraftSlotPicks({});
              if (selectedLeague?.league_id) {
                removeLocalStorageItem(`draftPicks_${selectedLeague.league_id}_${ROOKIE_YEAR}`);
                if (supabaseUser) {
                  supabase.from("draft_board_picks").delete()
                    .eq("user_id", supabaseUser.id)
                    .in("league_id", chainLeagueIds(getLeagueChainIndex(), selectedLeague.league_id))
                    .eq("season", ROOKIE_YEAR)
                    .then(() => {});
                }
              }
            }}
            className="flex items-center gap-2 px-4 py-1.5 text-xs font-semibold bg-slate-700 hover:bg-red-800 text-slate-300 hover:text-white rounded-lg transition"
          >
            ✕ Reset Picks
          </button>
        )}
        {!practicing && (draftSettings?.status === "drafting" || draftSettings?.status === "paused") && (
          <span
            className="flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-semibold text-emerald-300 bg-emerald-900/30 border border-emerald-700/40 rounded-lg"
            title="The board auto-refreshes every 30s while the draft is live (pauses when this tab is in the background)."
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            Live · auto-refreshing
          </span>
        )}
      </div>

      {!draftSettings && (
        <div className="text-slate-400">No draft data available</div>
      )}

      {draftSettings && (
        <div className="overflow-x-auto">
          {(() => {
          const activeRounds = ROUNDS.slice(
            0,
            Number(draftSettings?.settings?.rounds ?? draftSettings?.rounds ?? 4)
          );
          return (
          <>
          {/* Legend */}
          <div className="flex items-center gap-4 mb-3 text-[12px] text-slate-500 flex-wrap">
            <span className="flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-sm bg-blue-900 border border-blue-600" />
              {practicing ? "Your picks (click the one on the clock to draft)" : "My Slots (click to set)"}
            </span>
            <span className="flex items-center gap-1 italic text-slate-600">Italic gray = predicted pick (hover for why)</span>
            <span className="flex items-center gap-1"><span className="text-amber-400 font-bold">3/4</span>took him in 3 of 4 other drafts</span>
            {inLeagueOrder(orderView) && orderView.format && (
              <span className="text-slate-400">Your slots: your board in {orderView.format.name}&apos;s order (Top Available below says how)</span>
            )}
            <span className="text-orange-400 font-bold">REACH</span><span>&gt;7 ahead of ADP</span>
            <span className="text-emerald-400 font-bold">VALUE</span><span>&gt;4 after ADP</span>
          </div>

          {predictionView && <PredictionNote view={predictionView} />}

          {/* ── Positional Scarcity Tracker ── */}
          {draftPicks.length > 0 && (
            <div className="mb-4 p-3 bg-slate-800/50 rounded-xl">
              <div className="text-[12px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                Positions Drafted — {draftPicks.length} of {(rosters.length || 12) * activeRounds.length} picks made
              </div>
              <div className="flex flex-wrap gap-2">
                {(["QB", "RB", "WR", "TE"] as const).map((pos) => {
                  const taken = draftPicks.filter((dp) => pickedPlayer(dp)?.position === pos).length;
                  const avail = boardRookies.filter((r) => r.position === pos && !isDraftedRookie(r, draftedPlayerIds)).length;
                  const pctTaken = draftPicks.length > 0 ? Math.round((taken / draftPicks.length) * 100) : 0;
                  const barColors: Record<string, string> = { QB: "bg-red-500", RB: "bg-green-500", WR: "bg-blue-500", TE: "bg-yellow-500" };
                  return (
                    <div key={pos} className="flex-1 min-w-[90px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-2">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className={`text-xs font-bold ${posColor[pos]}`}>{pos}</span>
                        <span className="text-[12px] text-slate-500">{avail} left</span>
                      </div>
                      <div className="h-1 rounded-full bg-slate-700 mb-1.5">
                        <div className={`h-1 rounded-full ${barColors[pos]}`} style={{ width: `${Math.min(100, pctTaken)}%` }} />
                      </div>
                      <div className="text-xs font-semibold text-white">{taken} <span className="text-slate-500 font-normal">taken ({pctTaken}%)</span></div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Draft grid */}
          <div className="w-full">
          <div
            className="grid w-full gap-y-2 gap-x-1"
            style={{ gridTemplateColumns: `repeat(${rosters.length}, minmax(4rem, 1fr))` }}
          >
            {/* Team headers (a name opened the Draft Scout modal until the site revamp's R3 retired it) */}
            {Array.from({ length: rosters.length }, (_, i) => i + 1).map((slot) => {
              const userId = Object.keys(draftOrder).find((uid) => draftOrder[uid] === slot);
              const teamName = practice?.headerNames?.[slot - 1] || (userId && users[userId]) || `Team ${slot}`;
              const r1slot = `1.${String(slot).padStart(2, "0")}`;
              const r1pick = allPicks.find((p) => p.slot === r1slot);
              const isMe = r1pick && String(r1pick.owner_id) === String(myRosterId);
              return (
                <div
                  key={slot}
                  className={`min-w-0 min-h-[2.75rem] px-2 flex items-center justify-center text-center text-xs whitespace-normal break-words leading-tight ${isMe ? "text-blue-300 font-bold" : "text-slate-300"}`}
                >
                  {teamName}{isMe ? " ★" : ""}
                </div>
              );
            })}

            {/* Pick cells */}
            {activeRounds.flatMap((round) => {
              const roundPicks: GridPick[] = Array.from({ length: rosters.length }, (_, i) => {
                const slot = `${round}.${String(i + 1).padStart(2, "0")}`;
                const pick = allPicks.find((p) => p.slot === slot);
                return pick ? { slot: pick.slot ?? slot, owner_id: pick.owner_id ?? null, roster_id: pick.roster_id } : { slot, owner_id: null, roster_id: null };
              });

              return roundPicks.map((pick, i) => {
                const slotStr = pick.slot;
                // Match by overall pick_no so cells display in linear pick-number order
                // regardless of snake vs linear draft format. In a snake draft, Sleeper's
                // draft_slot reflects the team's permanent column — using it would push
                // round-2 picks to the right side of the board (the user's complaint).
                const overallPickNo = (round - 1) * rosters.length + (i + 1);
                const playerPick = draftPicks.find((dp) => dp.pick_no === overallPickNo);
                const actualPlayer = pickedPlayer(playerPick);
                const isMySlot = pick.owner_id && String(pick.owner_id) === String(myRosterId);
                const userOverrideId = myDraftSlotPicks[slotStr];
                const userOverride = userOverrideId
                  ? myPickList.find((r) => r.player_id === userOverrideId || r.name === userOverrideId)
                  : null;
                const prediction = !actualPlayer && !userOverrideId ? predictedDraftPicks[slotStr] : null;
                const overallPick = (round - 1) * rosters.length + (i + 1);
                // Same ±7/+4 thresholds as the actual/predicted badges below (and
                // HistoricalLeagueDrafts' snapshot grid) — kept in sync with the legend.
                // No ADP is stored as MAX_SAFE_INTEGER: no flag then.
                const overrideAdp = userOverride && userOverride.adp < Number.MAX_SAFE_INTEGER ? userOverride.adp : null;
                const isReach = overrideAdp != null && overallPick < overrideAdp - 7;
                const isValue = overrideAdp != null && overallPick > overrideAdp + 4;
                const predReach = isMySlot && prediction && (prediction.poolRank ?? 0) > 0 && overallPick < (prediction.poolRank ?? 999) - 7;
                const predValue = isMySlot && prediction && (prediction.poolRank ?? 0) > 0 && overallPick > (prediction.poolRank ?? 0) + 4;
                // Actual-pick REACH/VALUE: compare overall pick to that player's pool rank.
                // Applies to every completed pick (not just the user's own).
                const actualPoolRank = actualPlayer
                  ? (draftPoolRanks.byPlayerId[String(playerPick!.player_id)]
                      ?? draftPoolRanks.byName[normalizeRookieName(actualPlayer.full_name || "")]
                      ?? 0)
                  : 0;
                const actualReach = !!actualPlayer && actualPoolRank > 0 && overallPick < actualPoolRank - 7;
                const actualValue = !!actualPlayer && actualPoolRank > 0 && overallPick > actualPoolRank + 4;
                const isEditing = draftSlotEditing === slotStr;
                // In a practice only the pick on the clock opens: a pick is made, not set ahead.
                const canOpen = !!isMySlot && !actualPlayer && (!practicing || myClockSlot === slotStr);
                const onClock = practicing && !actualPlayer && practice?.clockSlot === slotStr;
                const slotHint = !isMySlot ? null : !practicing ? "click to set" : myClockSlot === slotStr ? "on the clock: click to draft" : "your pick";

                return (
                  <div
                    key={`${round}-${i}`}
                    className={`relative min-w-0 h-20 rounded-md flex flex-col justify-center items-center text-xs px-2 gap-0.5 transition
                      ${isMySlot && !actualPlayer ? `border-2 border-blue-600 bg-blue-950/40 ${canOpen ? "cursor-pointer hover:bg-blue-900/40" : ""}` : "border border-slate-700 bg-slate-800"}
                      ${onClock ? "ring-2 ring-amber-400" : ""}
                    `}
                    onClick={() => {
                      if (!canOpen) return;
                      setDraftSlotEditing(isEditing ? null : slotStr);
                      setDraftSlotSearchQuery("");
                    }}
                  >
                    {actualPlayer ? (
                      <>
                        {actualReach && <span className="absolute top-0.5 left-1 text-[12px] font-bold text-orange-400">REACH</span>}
                        {actualValue && <span className="absolute top-0.5 left-1 text-[12px] font-bold text-emerald-400">VALUE</span>}
                        <div className="text-center w-full text-white font-medium whitespace-normal break-words leading-tight text-[12px]">{actualPlayer.full_name}</div>
                        <div className={`text-[12px] ${posColor[actualPlayer.position] || "text-slate-400"}`}>{actualPlayer.position} · {actualPlayer.team}</div>
                        <div className="text-[12px] text-slate-400 truncate w-full text-center">{
                          /* Prefer original drafter from draftPicks (historical, survives pick window rollover); */
                          /* fall back to current slot owner, then slot label as last resort. */
                          (playerPick?.picked_by && users[playerPick.picked_by])
                          || rosterToName[Number(pick.owner_id)]
                          || slotStr
                        }</div>
                      </>
                    ) : userOverride ? (
                      <>
                        {isReach && <span className="absolute top-0.5 right-1 text-[12px] font-bold text-orange-400">REACH</span>}
                        {isValue && <span className="absolute top-0.5 right-1 text-[12px] font-bold text-emerald-400">VALUE</span>}
                        <div className="text-center w-full text-white font-semibold whitespace-normal break-words leading-tight text-[12px]">{userOverride.name}</div>
                        <div className={`text-[12px] ${posColor[userOverride.position] || "text-slate-400"}`}>{userOverride.position}</div>
                        <div className="text-[12px] text-blue-300 truncate w-full text-center">{rosterToName[Number(pick.owner_id)] || "You"}</div>
                        <button
                          className="absolute bottom-0.5 right-1 text-[12px] text-slate-500 hover:text-red-400"
                          onClick={(e) => {
                            e.stopPropagation();
                            const n = { ...myDraftSlotPicks };
                            delete n[slotStr];
                            setMyDraftSlotPicks(n);
                          }}
                        >✕</button>
                      </>
                    ) : prediction ? (
                      <>
                        {predReach && <span className="absolute top-0.5 left-1 text-[12px] font-bold text-orange-400">REACH</span>}
                        {predValue && <span className="absolute top-0.5 left-1 text-[12px] font-bold text-emerald-400">VALUE</span>}
                        {prediction.basis === "manager" && prediction.ownerTook && (
                          <span className="absolute top-0.5 right-1 text-[12px] font-bold text-amber-400" aria-hidden="true">{prediction.ownerTook.took}/{prediction.ownerTook.of}</span>
                        )}
                        <div className="text-center w-full text-slate-400 italic whitespace-normal break-words leading-tight text-[12px]" title={predictionWhy(prediction)}>{prediction.name}</div>
                        <div className={`text-[12px] ${posColor[prediction.position] || "text-slate-500"} opacity-70`}>{prediction.position}</div>
                        <div className="text-[12px] text-slate-500 italic truncate w-full text-center">{rosterToName[Number(pick.owner_id)] || slotStr}</div>
                        {slotHint && <div className="text-[12px] text-blue-500">{slotHint}</div>}
                      </>
                    ) : (
                      <>
                        <div className="text-slate-600 font-semibold text-[12px]">{pick.slot}</div>
                        <div className="text-[12px] text-slate-600 truncate w-full text-center">{rosterToName[Number(pick.owner_id)] || ""}</div>
                        {slotHint && <div className="text-[12px] text-blue-500">{slotHint}</div>}
                      </>
                    )}

                    {/* Inline player picker */}
                    {isEditing && (
                      <div
                        className="absolute top-full left-0 z-50 w-64 bg-slate-900 border border-blue-600 rounded-xl shadow-2xl p-2 mt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          autoFocus
                          className="w-full bg-slate-800 text-white text-xs rounded px-2 py-1 mb-2 border border-slate-700 focus:outline-none focus:border-blue-500"
                          placeholder="Search rookie…"
                          value={draftSlotSearchQuery}
                          onChange={(e) => setDraftSlotSearchQuery(e.target.value)}
                        />
                        <div className="max-h-44 overflow-y-auto space-y-0.5">
                          {myPickList
                            .filter((r) => r.name && (!draftSlotSearchQuery || r.name.toLowerCase().includes(draftSlotSearchQuery.toLowerCase())))
                            .filter((r) =>
                              !isDraftedRookie(r, draftedPlayerIds) &&
                              !Object.entries(myDraftSlotPicks).some(([s, pid]) => s !== slotStr && pid === (r.player_id || r.name))
                            )
                            .slice(0, 15)
                            .map((r) => {
                              // No ADP is MAX_SAFE_INTEGER: no REACH/VALUE then.
                              const reachAmt = r.adp < Number.MAX_SAFE_INTEGER ? Math.round(overallPick - r.adp) : null;
                              const lp = r.boardRank ? orderView.places.get(r.boardRank) : undefined;
                              return (
                                <button
                                  key={r.player_id || r.name}
                                  title={lp && orderView.format
                                    ? leaguePlaceTitle(lp, r.position, orderView.scoreName, orderView.format.name)
                                    : undefined}
                                  className="w-full text-left px-2 py-1 rounded hover:bg-slate-800 flex items-center justify-between gap-1"
                                  onClick={() => {
                                    if (practicing) practice?.onDraft?.(r);
                                    else setMyDraftSlotPicks((prev) => ({ ...prev, [slotStr]: r.player_id || r.name }));
                                    setDraftSlotEditing(null);
                                    setDraftSlotSearchQuery("");
                                  }}
                                >
                                  <span className="text-white text-[12px] truncate">{r.boardRank ? `#${r.boardRank} ` : ""}{r.name}</span>
                                  <span className="flex items-center gap-1 shrink-0">
                                    <span className={`text-[12px] ${posColor[r.position] || "text-slate-400"}`}>{r.position}</span>
                                    {reachAmt !== null && reachAmt < -8 && <span className="text-[12px] text-orange-400 font-bold">REACH</span>}
                                    {reachAmt !== null && reachAmt > 5 && <span className="text-[12px] text-emerald-400">VALUE</span>}
                                  </span>
                                </button>
                              );
                            })}
                        </div>
                        <button
                          className="mt-1 w-full text-[12px] text-slate-600 hover:text-slate-400"
                          onClick={() => { setDraftSlotEditing(null); setDraftSlotSearchQuery(""); }}
                        >
                          cancel
                        </button>
                      </div>
                    )}
                  </div>
                );
              });
            })}
          </div>
          </div>
          </> ); })()}
        </div>
      )}

      {/* Top Available */}
      <div className="mt-8">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-semibold">Top Available Rookies From Your Big Board</h2>
            <OrderNote view={orderView} />
          </div>
        </div>
        {!boardRookies.length ? (
          <div className="text-slate-400 text-sm">No prospects on your Rookie Big Board for this class yet. Add them in Scouting.</div>
        ) : topAvailableRookies.length === 0 ? (
          <div className="text-slate-400 text-sm">Everyone on your board has been drafted.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {topAvailableRookies.map((player) => {
              const lp = player.boardRank ? orderView.places.get(player.boardRank) : undefined;
              return (
                <div
                  key={player.player_id || `${normalizeRookieName(player.name)}-${player.boardRank}`}
                  className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm text-blue-400 font-semibold">
                        #{player.boardRank}
                        {lp && <OvrMove lp={lp} pos={player.position} view={orderView} />}
                      </div>
                      <div className="font-medium text-white">{player.name}</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="text-xs text-slate-400">{player.team || "FA"}</div>
                        <div className="text-xs text-slate-300">{player.position}</div>
                      </div>
                      {myClockSlot && (
                        <button
                          type="button"
                          aria-label={`Draft ${player.name} at ${myClockSlot}`}
                          onClick={() => practice?.onDraft?.(player)}
                          className="h-11 rounded-lg bg-blue-600 px-3 text-[13px] font-semibold text-white hover:bg-blue-500 sm:h-8"
                        >
                          Draft
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
