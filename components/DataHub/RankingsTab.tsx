"use client";
import React from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import type { HistoricalSnapshot } from "../../lib/types";
import { injuryBadge, injuryRiskBadge, ageColor, POS_COLOR } from "./dataHubHelpers";
import { MiniSparkline } from "../charts/MiniSparkline";
import type { ShareEntry } from "./dataHubTypes";

// The Personal view (the user's own drag-to-order board) was retired with stage 29 of the Finder rework (the user's
// F5, 2026-12-01: not kept up; Data Hub → Model vs Market is the model's rank against the market's).
type RankView = "DYNASTY" | "REDRAFT" | "COMPARE";

interface RankingsTabProps {
  dynastyRankPos: string;
  setDynastyRankPos: (pos: string) => void;
  loadingCalcValues: boolean;
  loadingRedraft: boolean;
  setPlayerProfileId: (id: string | null) => void;
  shares: Record<string, ShareEntry>;
  historicalSnapshot: HistoricalSnapshot | null;
}

function RankingsTab({
  dynastyRankPos, setDynastyRankPos,
  loadingCalcValues, loadingRedraft,
  setPlayerProfileId,
  shares, historicalSnapshot,
}: RankingsTabProps) {
  const players = usePlayers();
  const { leagueAdjustedFcValues: calcFcValues, leagueAdjustedRedraftValues: redraftValues } = useValues();

  const [rankView, setRankView] = React.useState<RankView>("DYNASTY");
  const [rankSearch, setRankSearch] = React.useState("");

  const fcVal = React.useCallback((id: string) => calcFcValues[id] ?? 0, [calcFcValues]);
  const rdVal = React.useCallback((id: string) => redraftValues[id] ?? 0, [redraftValues]);

  const ranked = React.useMemo(
    () =>
      Object.values(players)
        .filter((p) => ["QB", "RB", "WR", "TE"].includes(p.position))
        .filter((p) =>
          rankView === "REDRAFT" ? rdVal(p.player_id) > 0 : fcVal(p.player_id) > 0
        )
        .filter((p) => dynastyRankPos === "ALL" || p.position === dynastyRankPos)
        .filter(
          (p) =>
            !rankSearch.trim() ||
            p.full_name?.toLowerCase().includes(rankSearch.trim().toLowerCase())
        )
        .sort((a, b) =>
          rankView === "REDRAFT"
            ? rdVal(b.player_id) - rdVal(a.player_id)
            : fcVal(b.player_id) - fcVal(a.player_id)
        ),
    [players, rankView, dynastyRankPos, rankSearch, fcVal, rdVal]
  );

  const rowCount = ranked.length;

  const ranksParentRef = React.useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library
  const ranksVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => ranksParentRef.current,
    estimateSize: () => 36,
    overscan: 8,
  });

  const RANK_VIEWS: { id: RankView; label: string }[] = [
    { id: "DYNASTY", label: "Dynasty" },
    { id: "REDRAFT", label: "Redraft" },
    { id: "COMPARE", label: "Compare" },
  ];

  const noValues = Object.keys(calcFcValues).length === 0;

  // Player names were losing to flex-1 squeeze against the fixed-width stat columns on
  // phone widths (e.g. "QB" with no name visible). Give every row a real fixed width —
  // wider than a phone screen — and let the shared scroll container (below) pan
  // horizontally instead of crushing the name column to nothing.
  const rowMinWidth = rankView === "COMPARE" ? 520 : 400;

  return (
    <>
      {(loadingCalcValues || loadingRedraft) && <p className="text-sm text-blue-400 mb-4">Loading values…</p>}
      {/* Pos filter + view toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex gap-2">
          {["ALL", "QB", "RB", "WR", "TE"].map((pos) => (
            <button
              key={pos}
              onClick={() => setDynastyRankPos(pos)}
              className={`px-3 py-1 rounded text-sm font-medium transition ${dynastyRankPos === pos ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-400 hover:text-white"}`}
            >
              {pos}
            </button>
          ))}
        </div>
        <div className="flex bg-slate-800 rounded-lg p-0.5 gap-0.5">
          {RANK_VIEWS.map((v) => (
            <button
              key={v.id}
              onClick={() => setRankView(v.id)}
              className={`px-2.5 py-1 text-[12px] font-semibold rounded-md transition ${rankView === v.id ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"}`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>
      {/* Player search */}
      <input
        className="w-full p-2 mb-3 rounded bg-slate-800 text-sm placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500"
        placeholder="Search player…"
        value={rankSearch}
        onChange={(e) => setRankSearch(e.target.value)}
      />
      {rowCount === 0 && !loadingCalcValues && !loadingRedraft && (
        <p className="text-slate-400 text-sm">
          {noValues ? "Load a league to populate player values." : "No players match your filter."}
        </p>
      )}
      {/* Single scroll container for both axes: horizontal pan reveals the fixed-width
          columns past screen width, vertical scroll drives the row virtualizer. The
          header is `sticky` within this same container so it pans in lockstep with the
          rows instead of scrolling away or drifting out of column alignment. */}
      <div
        ref={ranksParentRef}
        className="overflow-auto"
        style={{ height: "calc(100vh - 330px)", minHeight: "400px" }}
      >
        <div style={{ width: rowMinWidth }}>
          {/* Column headers */}
          <div className="flex items-center gap-2 px-2 mb-1 py-1 sticky top-0 z-10 bg-slate-950" style={{ width: rowMinWidth }}>
            <span className="w-5 shrink-0" />
            <span className="w-6 shrink-0" />
            <span className="w-40 shrink-0 text-[12px] text-slate-600 uppercase tracking-wider">Player</span>
            <span className="w-7 text-center text-[12px] text-slate-600 uppercase tracking-wider shrink-0">Age</span>
            {rankView === "COMPARE" ? (
              <>
                <span className="w-14 text-right text-[12px] text-slate-600 uppercase tracking-wider shrink-0">Dyn</span>
                <span className="w-14 text-right text-[12px] text-slate-600 uppercase tracking-wider shrink-0">Rdft</span>
                <span className="w-12 text-right text-[12px] text-slate-600 uppercase tracking-wider shrink-0">Gap</span>
              </>
            ) : (
              <span className="w-14 text-right text-[12px] text-slate-600 uppercase tracking-wider shrink-0">Value</span>
            )}
            <span className="w-4 shrink-0" />
          </div>
          <div style={{ height: ranksVirtualizer.getTotalSize(), width: rowMinWidth, position: "relative" }}>
          {ranksVirtualizer.getVirtualItems().map((vRow) => {
            const p = ranked[vRow.index];
            const idx = vRow.index;
            const dyn = fcVal(p.player_id);
            const red = rdVal(p.player_id);
            const gap = dyn - red;
            const gapPct = dyn > 0 ? (gap / dyn) * 100 : 0;
            const displayVal = rankView === "REDRAFT" ? red : dyn;
            const isOwned = (shares[p.player_id]?.count ?? 0) > 0;
            const snapDynVal = rankView === "DYNASTY" ? Number(historicalSnapshot?.players[p.player_id]?.value ?? 0) : 0;
            const rawVal = rankView === "DYNASTY" ? (players[p.player_id]?.value ?? 0) : 0;
            const trendPct = snapDynVal > 0 && rawVal > 0 ? ((rawVal - snapDynVal) / snapDynVal) * 100 : null;
            return (
              <div
                key={p.player_id}
                style={{
                  position: "absolute",
                  top: vRow.start,
                  left: 0,
                  width: rowMinWidth,
                  height: vRow.size,
                }}
                className="flex items-center gap-2 bg-slate-800/70 hover:bg-slate-800 rounded-lg px-2 py-1.5 transition"
              >
                <span className="text-[12px] text-slate-600 w-5 text-right shrink-0">{idx + 1}</span>
                <span className={`text-[12px] font-bold w-6 shrink-0 ${POS_COLOR[p.position] ?? "text-slate-400"}`}>{p.position}</span>
                <span className="text-xs w-40 shrink-0 truncate flex items-center gap-1">
                  {isOwned && <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" title="On your roster" />}
                  <span className={isOwned ? "text-blue-200" : "text-white"}>{p.full_name}</span>
                  {injuryBadge(p.injury_status)}
                  {injuryRiskBadge(p.age, p.position, p.injury_status)}
                </span>
                <span className={`text-[12px] font-mono w-7 text-center shrink-0 ${ageColor(p.age ?? undefined, p.position)}`}>{p.age || "—"}</span>
                {rankView === "COMPARE" ? (
                  <>
                    <span className="text-[12px] text-slate-300 font-mono w-14 text-right shrink-0">{dyn.toLocaleString()}</span>
                    <span className="text-[12px] text-slate-500 font-mono w-14 text-right shrink-0">{red > 0 ? red.toLocaleString() : "—"}</span>
                    <span className={`text-[12px] font-mono w-12 text-right shrink-0 ${gapPct > 15 ? "text-emerald-400" : gapPct < -10 ? "text-red-400" : "text-slate-500"}`}>
                      {red > 0 ? `${gap > 0 ? "+" : ""}${gap.toLocaleString()}` : "—"}
                    </span>
                  </>
                ) : (
                  <span className="flex items-center gap-1 shrink-0">
                    {trendPct !== null && <MiniSparkline from={snapDynVal} to={rawVal} />}
                    <span className="flex flex-col items-end w-14 shrink-0">
                      <span className="text-[12px] text-slate-400 font-mono">{displayVal.toLocaleString()}</span>
                      {trendPct !== null && (
                        <span className={`text-[12px] font-semibold leading-none ${trendPct > 0 ? "text-emerald-500" : "text-red-500"}`}>
                          {trendPct > 0 ? "+" : ""}{trendPct.toFixed(1)}%
                        </span>
                      )}
                    </span>
                  </span>
                )}
                <button onClick={() => setPlayerProfileId(p.player_id)} className="text-slate-600 hover:text-blue-400 text-xs transition shrink-0 w-4" title="View profile">ⓘ</button>
              </div>
            );
          })}
          </div>
        </div>
      </div>
    </>
  );
}

export default React.memo(RankingsTab);
