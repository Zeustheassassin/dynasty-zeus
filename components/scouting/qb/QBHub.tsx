"use client";
import { useConfirm } from "../../../lib/ConfirmContext";
import { useState, useMemo, useEffect, startTransition } from "react";
import dynamic from "next/dynamic";
import type { OverviewData } from "../overview/ProspectOverview";
import { supabase } from "../../../lib/supabaseclient";
import type { Prospect, ProspectWithStats, ChartingDecision, ScoutingGame, QBDepthZoneStat } from "../../../lib/types";

type QBZoneKey = "short" | "mid" | "deep";
const ZONE_COLS: { key: QBZoneKey; label: string }[] = [
  { key: "short", label: "Short" },
  { key: "mid",   label: "Mid" },
  { key: "deep",  label: "Deep" },
];
import { useRecruitIndex } from "../../../hooks/useRecruitIndex";
import { lookupConference } from "../../../lib/scouting/schoolConferences";
import { BASE_YEAR, CLASS_YEARS } from "../../../lib/helpers/season";
import RecruitStarBadge from "../RecruitStarBadge";
import FocusTagChip from "../FocusTagChip";
import { ChartedGamesCount, EligibleThruChip, ProspectConference, ReadyPffGrade } from "../ProspectRowMeta";
import { focusSortValue } from "../../../lib/scouting/focusTag";
import { rankSortValue } from "../../../lib/scouting/readyToChart";
import { isUnrankInput } from "../../../lib/scouting/rankReorder";
import { watchSortValue } from "../../../lib/scouting/watchRank";

const QBChartingBoard  = dynamic(() => import("./QBChartingBoard"),   { ssr: false });
const ProspectRosterSheet = dynamic(() => import("../ProspectRosterSheet"), { ssr: false });

const DECISION_DOT: Record<ChartingDecision, string> = {
  fully_charted: "bg-emerald-500",
  partial_chart: "bg-blue-400",
  charting:      "bg-amber-400",
  pending:       "bg-orange-400",
  not_charting:  "bg-red-500",
};

export interface QBHubProps {
  prospectsWithStats: ProspectWithStats[];
  loading: boolean;
  onAddProspect: (data: Omit<Prospect, "id" | "user_id" | "created_at" | "updated_at">) => Promise<void>;
  onDataChanged: () => void;
  draftYearFilter: number | null;
  setDraftYearFilter: (y: number | null) => void;
  navigateToProspect?: Prospect | null;
  /** With navigateToProspect: open his board on Chart Game with this game picked (Unwatched tab). */
  navigateToGameId?: string | null;
  onNavigated?: () => void;
  /** ScoutingHub's data for the board's Overview page (scores, percentiles). */
  overviewData: OverviewData;
  games: ScoutingGame[];
  qbDepthZoneStatsByProspect: Map<string, Record<QBZoneKey, QBDepthZoneStat>>;
  /** Charted games per prospect (the list's "6/8G"); null = unknown, logged only. */
  chartedGames: ReadonlyMap<string, number> | null;
  /** Ready-to-chart prospects' PFF grades (lib/scouting/readyToChart.ts): the Rank sort puts them after the ranked ones. */
  readyGrades: ReadonlyMap<string, number | null> | null;
}

type HubView = "list" | "roster";
type SortKey = "personal_rank" | "focus" | "watch" | "name" | "school" | "draft_class_year";

export default function QBHub({
  prospectsWithStats,
  loading,
  onAddProspect,
  onDataChanged,
  draftYearFilter,
  setDraftYearFilter,
  navigateToProspect,
  navigateToGameId,
  onNavigated,
  overviewData,
  games,
  qbDepthZoneStatsByProspect,
  chartedGames,
  readyGrades,
}: QBHubProps) {
  const confirm = useConfirm();
  const { matchProspect } = useRecruitIndex();
  const [selectedProspect, setSelectedProspect] = useState<Prospect | null>(null);
  // The game his board opens on (Unwatched tab); null = the board's usual start.
  const [startGameId, setStartGameId] = useState<string | null>(null);

  useEffect(() => {
    if (navigateToProspect) {
      startTransition(() => {
        setSelectedProspect(navigateToProspect);
        setStartGameId(navigateToGameId ?? null);
      });
      onNavigated?.();
    }
  }, [navigateToProspect, navigateToGameId, onNavigated]);
  const [hubView, setHubView]   = useState<HubView>("list");
  const [sortKey, setSortKey]   = useState<SortKey>("personal_rank");
  const [sortDir, setSortDir]   = useState<"asc" | "desc">("asc");
  const [showAdd, setShowAdd]   = useState(false);
  const [newProspect, setNewProspect] = useState({
    name: "", school: "", conference: "", draft_class_year: BASE_YEAR,
    position: "QB", personal_rank: "" as string | number,
  });
  const [addError, setAddError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const qbProspects = useMemo(
    () => prospectsWithStats.filter((p) => p.position === "QB"),
    [prospectsWithStats],
  );

  const filtered = useMemo(() => {
    const base = draftYearFilter ? qbProspects.filter((p) => p.draft_class_year === draftYearFilter) : qbProspects;
    return [...base].sort((a, b) => {
      let av: string | number = 0, bv: string | number = 0;
      if (sortKey === "personal_rank") { av = rankSortValue(a, readyGrades); bv = rankSortValue(b, readyGrades); }
      else if (sortKey === "focus")    { av = focusSortValue(a); bv = focusSortValue(b); }
      else if (sortKey === "watch")    { av = watchSortValue(a); bv = watchSortValue(b); }
      else if (sortKey === "name")     { av = a.name ?? ""; bv = b.name ?? ""; }
      else if (sortKey === "school")   { av = a.school ?? ""; bv = b.school ?? ""; }
      else if (sortKey === "draft_class_year") { av = a.draft_class_year ?? 9999; bv = b.draft_class_year ?? 9999; }
      const cmp = typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number);
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [qbProspects, draftYearFilter, sortKey, sortDir, readyGrades]);

  const draftYears = useMemo(
    () => [...new Set(qbProspects.map((p) => p.draft_class_year).filter(Boolean))].sort() as number[],
    [qbProspects],
  );

  function toggleSort(k: SortKey) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir("asc"); }
  }

  async function deleteProspect(id: string) {
    await supabase.from("prospects").delete().eq("id", id);
    setConfirmDeleteId(null);
    onDataChanged();
  }

  async function addProspect() {
    const trimmedName = newProspect.name.trim();
    if (!trimmedName || !newProspect.school.trim()) {
      setAddError("Name and school are required.");
      return;
    }
    const dup = qbProspects.find((p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase());
    if (dup) {
      const detail = `${dup.school || "no school"}, class of ${dup.draft_class_year}`;
      if (!(await confirm({ title: `A QB prospect named "${dup.name}" already exists`, body: `${detail}. Add another?`, confirmLabel: "Add anyway" }))) return;
    }
    setAddError(null);
    await onAddProspect({
      name: newProspect.name.trim(),
      school: newProspect.school.trim(),
      conference: newProspect.conference.trim(),
      draft_class_year: newProspect.draft_class_year,
      position: "QB",
      personal_rank: newProspect.personal_rank !== "" && !isUnrankInput(String(newProspect.personal_rank)) ? Number(newProspect.personal_rank) : null,
      height: "", weight: null, birthday: null,
      should_play: "", will_play_pre: "", will_play_post: "",
      charting_decision: "pending",
      charting_notes: "", overall_rank: null,
      pff_rank: null, mock_draft_rank: null, drafttek_rank: null, pfn_rank: null,
      draft_round: null, draft_pick: null, draft_team: null,
      pre_draft_grade: null, post_draft_grade: null,
    });
    setNewProspect({ name: "", school: "", conference: "", draft_class_year: BASE_YEAR, position: "QB", personal_rank: "" });
    setShowAdd(false);
  }

  if (selectedProspect) {
    return (
      <QBChartingBoard
        prospect={selectedProspect}
        initialGameId={startGameId}
        onBack={() => { setSelectedProspect(null); setStartGameId(null); }} // the board reloads the hub on unmount if it wrote anything
        onDataChanged={onDataChanged}
        overviewData={overviewData}
        allProspects={qbProspects}
        allGames={games}
      />
    );
  }

  return (
    <div>
      {/* Inner tab bar */}
      <div className="flex gap-1 mb-5 border-b border-slate-800">
        {(["list", "roster"] as HubView[]).map((v) => (
          <button
            key={v}
            onClick={() => { if (v === "list" && hubView === "roster") onDataChanged(); setHubView(v); }}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              hubView === v ? "border-blue-500 text-blue-400" : "border-transparent text-slate-400 hover:text-white"
            }`}
          >
            {v === "list" ? "Prospects" : "Prospect Data"}
          </button>
        ))}
      </div>

      {hubView === "list" && (
        <div>
          {/* Class filter + add button (matches WR/RB/TE layout) */}
          <div className="flex flex-wrap items-center gap-2 mb-4">
            <span className="text-sm text-slate-400">Class:</span>
            <button
              onClick={() => setDraftYearFilter(null)}
              className={`px-3 py-1 rounded text-xs font-medium transition ${
                !draftYearFilter ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
              }`}
            >
              All
            </button>
            {draftYears.map((y) => (
              <button
                key={y}
                onClick={() => setDraftYearFilter(y)}
                className={`px-3 py-1 rounded text-xs font-medium transition ${
                  draftYearFilter === y ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                }`}
              >
                {y}
              </button>
            ))}
            <button
              onClick={() => setShowAdd((s) => !s)}
              className="ml-auto px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-sm rounded font-medium transition"
            >
              + Add Prospect
            </button>
          </div>

          {/* Sort controls */}
          <div className="flex flex-wrap gap-2 mb-4">
            <span className="text-xs text-slate-500 self-center">Sort:</span>
            {(["personal_rank", "focus", "watch", "name", "school", "draft_class_year"] as SortKey[]).map((k) => {
              const labels: Record<SortKey, string> = { personal_rank: "Rank", focus: "Focus", watch: "Watch", name: "Name", school: "School", draft_class_year: "Draft Yr" };
              return (
                <button key={k} onClick={() => toggleSort(k)}
                  className={`px-3 py-1 rounded text-xs font-medium transition ${
                    sortKey === k ? "bg-green-700 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                  }`}>
                  {labels[k]} {sortKey === k ? (sortDir === "asc" ? "↑" : "↓") : ""}
                </button>
              );
            })}
          </div>

          {/* Add form */}
          {showAdd && (
            <div className="mb-4 p-4 bg-slate-900 border border-slate-700 rounded-lg">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
                <input className="px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  placeholder="Name *" value={newProspect.name} onChange={(e) => setNewProspect((n) => ({ ...n, name: e.target.value }))} />
                <input className="px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  placeholder="School *" value={newProspect.school}
                  onChange={(e) => setNewProspect((n) => ({ ...n, school: e.target.value }))}
                  onBlur={() => {
                    if (newProspect.conference.trim() === "") {
                      const auto = lookupConference(newProspect.school);
                      if (auto) setNewProspect((n) => ({ ...n, conference: auto }));
                    }
                  }} />
                <input className="px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  placeholder="Conference" value={newProspect.conference} onChange={(e) => setNewProspect((n) => ({ ...n, conference: e.target.value }))} />
                <input type="number" className="px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  placeholder="Personal Rank" value={newProspect.personal_rank}
                  onChange={(e) => setNewProspect((n) => ({ ...n, personal_rank: e.target.value }))} />
                <select className="px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none focus:border-blue-500"
                  value={newProspect.draft_class_year} onChange={(e) => setNewProspect((n) => ({ ...n, draft_class_year: Number(e.target.value) }))}>
                  {CLASS_YEARS.map((y) => <option key={y}>{y}</option>)}
                </select>
              </div>
              {addError && <p className="text-red-400 text-xs mb-2">{addError}</p>}
              <div className="flex gap-2">
                <button onClick={addProspect}
                  className="px-4 py-1.5 bg-blue-700 hover:bg-blue-600 text-white text-sm rounded transition font-medium">
                  Add
                </button>
                <button onClick={() => setShowAdd(false)}
                  className="px-4 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-sm rounded transition">
                  Cancel
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="text-slate-500 text-sm text-center py-12">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="text-slate-500 text-sm text-center py-12">
              No QB prospects found. Click &quot;+ Add Prospect&quot; to add one.
            </div>
          ) : (
            <div className="space-y-1">
              {filtered.map((p) => {
                const zoneStats = qbDepthZoneStatsByProspect.get(p.id);
                const hasZoneStats = !!zoneStats && ZONE_COLS.some((c) => zoneStats[c.key].count > 0);
                return (
                <div
                  key={p.id}
                  className="w-full flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1.5 px-4 py-3 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-600 rounded-lg transition text-left group cursor-pointer"
                  onClick={() => { setConfirmDeleteId(null); setSelectedProspect(p); }}
                >
                  <span className={`flex-shrink-0 w-2.5 h-2.5 rounded-full ${DECISION_DOT[p.charting_decision ?? "pending"]}`} title={p.charting_decision} />
                  {/* Phones: the name gets the whole first line (row width minus the dot and
                      gap) and the stats wrap underneath; the stats used to squeeze it to an
                      initial. From sm up the row is one line, as before. */}
                  <span className="text-sm font-medium text-white min-w-0 truncate w-[calc(100%-1.375rem)] sm:w-auto">{p.name}</span>
                  {/* Focus Tag: beside the name from sm up; on phones it leads the stats line. */}
                  <FocusTagChip tag={p.focus_tag} className="hidden sm:inline-flex" />
                  <span className="text-xs text-slate-400 truncate hidden sm:block">{p.school}</span>
                  <ProspectConference conference={p.conference} school={p.school} />
                  <EligibleThruChip year={p.eligible_thru_year} />
                  <div className="ml-[1.375rem] sm:ml-auto flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 min-w-0 sm:flex-shrink-0">
                    <FocusTagChip tag={p.focus_tag} className="inline-flex sm:hidden" />
                    <span className="sm:w-20 flex justify-center empty:hidden sm:empty:flex">
                      <RecruitStarBadge recruit={matchProspect({ name: p.name, position: p.position, draft_class_year: p.draft_class_year })} />
                    </span>
                    {hasZoneStats && (
                      <div className="hidden md:flex items-center gap-3 text-[12px] whitespace-nowrap">
                        {ZONE_COLS.map(({ key, label }) => {
                          const s = zoneStats![key];
                          return (
                            <div key={key} className="flex flex-col items-center">
                              <span className="text-slate-500">
                                {label} <span className="text-slate-300 font-medium">
                                  {s.count > 0 ? `${Math.round((s.onTarget / s.count) * 100)}%` : "—"}
                                </span>
                              </span>
                              <span className="text-slate-600">{s.count > 0 ? `${s.onTarget}/${s.count}` : "—"}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <ChartedGamesCount
                      logged={p.total_games ?? 0}
                      charted={chartedGames ? (chartedGames.get(p.id) ?? 0) : null}
                      className="text-blue-400"
                    />
                    {p.personal_rank && <span className="text-xs text-slate-500">#{p.personal_rank}</span>}
                    <ReadyPffGrade id={p.id} position={p.position} ready={readyGrades} />
                    <span className="text-xs text-slate-700">{p.draft_class_year}</span>
                    <span className="text-slate-600 group-hover:text-slate-300 text-xs">›</span>
                    {confirmDeleteId === p.id ? (
                      <button onClick={(e) => { e.stopPropagation(); deleteProspect(p.id); }}
                        className="px-2 py-1 bg-red-700 hover:bg-red-600 text-white text-xs rounded transition flex-shrink-0">
                        Delete?
                      </button>
                    ) : (
                      <button onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(p.id); }}
                        className="text-slate-600 hover:text-red-400 text-xs px-1 flex-shrink-0 transition"
                        title="Delete prospect"
                        aria-label={`Delete ${p.name}`}>
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              );})}
            </div>
          )}
        </div>
      )}

      {hubView === "roster" && (
        <ProspectRosterSheet
          prospects={qbProspects}
          rolePos="QB"
          overviewData={overviewData}
          onDataChanged={onDataChanged}
        />
      )}
    </div>
  );
}
