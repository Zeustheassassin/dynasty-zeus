"use client";
import { useConfirm } from "../../../lib/ConfirmContext";
import { useState } from "react";
import type { Prospect, ScoutingGame, ChartingDecision, FortySource } from "../../../lib/types";
import { FORTY_MAX, FORTY_MIN, FORTY_SOURCE_LABEL, FORTY_WEIGHT_MAX, FORTY_WEIGHT_MIN, PRO_DAY_ADJUST, parseFortyTime } from "../../../lib/scouting/speedFloor";
import { GAME_TYPES, CHARTING_DECISIONS, FULLY_CHARTED_HINT } from "./chartingConstants";
import { BASE_YEAR, FILM_YEARS, classYearOptionsWith } from "../../../lib/helpers/season";
import { parseGrade, formatGrade, gradeColor, dynastyGradeCurveText, GRADE_MIN, GRADE_MAX } from "../../../lib/scouting/prospectGrade";
import { preGradeIsMirrored } from "../../../lib/scouting/preGradeMirror";
import { DRAFT_ROUND_CHOICES, UNDRAFTED_ROUND, draftRoundLabel } from "../../../lib/draftRound";
import ProspectOverview, { type OverviewData } from "../overview/ProspectOverview";
import ProspectScorePieces from "../overview/ProspectScorePieces";
import ProspectProduction from "../overview/ProspectProduction";
import { getLocalStorageItem, setLocalStorageItem } from "../../../lib/hooks/useLocalStorage";
import type { RolePos } from "../../../lib/scouting/roleFit";
import { ShouldPlayField, WillPlayPostSelect } from "./RoleFields";
import { GameSampleToggle, SampleSwitchPanel, SetAsideNote } from "./SampleSwitch";
import { countInSampleReady, countsInSample, type SampleSwitch } from "../../../lib/scouting/sampleGames";
import { measuredTitle } from "../../../lib/scouting/measuredSize";

export interface ChartingBoardConfig {
  positionLabel: string;
  accentColor: "blue" | "green";
  /** The role buckets Should Play and Will Play (Post) read (roleFit.ts ROLES). */
  rolePos: RolePos;
}

// Every board has the same tabs. Overview, the head of Breakdown and Production
// are the prospect report (components/scouting/overview), drawn here for every
// position; a board supplies its own detail and charts for Breakdown.
const BOARD_TABS: { key: string; label: string }[] = [
  { key: "overview",   label: "Overview" },
  { key: "breakdown",  label: "Breakdown" },
  { key: "production", label: "Production" },
  { key: "games",      label: "Games" },
  { key: "chart",      label: "Chart Game" },
];

export interface ChartingBoardProps {
  prospect: Prospect;
  config: ChartingBoardConfig;
  /** ScoutingHub data for the report tabs (scores, percentiles, PFF). */
  overviewData: OverviewData;
  // Shared UI state
  tab: string;
  games: ScoutingGame[];
  selectedGameId: string | null;
  loading: boolean;
  gamePlayCounts: Record<string, number>;
  showAddGame: boolean;
  newGame: { year: number; opponent: string; type: string };
  savingGame: boolean;
  gameError: string | null;
  editBio: boolean;
  bio: Partial<Prospect>;
  savingBio: boolean;
  // Shared handlers
  onBack: () => void;
  onTabChange: (tab: string) => void;
  onSelectGame: (id: string) => void;
  onToggleAddGame: () => void;
  onNewGameChange: (update: Partial<{ year: number; opponent: string; type: string }>) => void;
  onAddGame: () => void;
  onDeleteGame: (id: string) => void;
  onUpdateGame: (id: string, updates: Partial<{ opponent: string; season_year: number; game_type: string }>) => void | Promise<void>;
  onToggleEditBio: () => void;
  onBioChange: (update: Partial<Prospect>) => void;
  onSaveBio: () => void;
  // Position-specific content
  renderHeaderStats?: () => React.ReactNode;
  /** Breakdown, under the AE Score pieces: the position's detail tables. */
  renderBreakdown?: () => React.ReactNode;
  /** Breakdown, last: the position's radar charts. */
  renderCharts?: () => React.ReactNode;
  renderGameBadge?: (game: ScoutingGame) => React.ReactNode;
  renderPlayLogger: (selectedGame: ScoutingGame | null) => React.ReactNode;
  renderGamesTable: () => React.ReactNode;
  /** The imported-game "Count in sample" switch, the board's read of his games and
   *  plays (sampleGames.ts sampleSwitchFor). Omitted: no switch. */
  sampleSwitch?: SampleSwitch | null;
  onSetCountInSample?: (ids: string[], value: boolean) => void | Promise<void>;
  sampleError?: string | null;
}

/**
 * An Edit Bio box's text → what saves: numbers as numbers, a jersey as its
 * first two digits (migration 104's CHECK), name and school as typed, any
 * other blank as null.
 */
function bioInputValue(key: string, type: string, raw: string): string | number | null {
  if (type === "number") return raw ? Number(raw) : null;
  if (key === "name" || key === "school") return raw;
  if (key === "jersey_number") return raw.replace(/\D/g, "").slice(0, 2) || null;
  return raw || null;
}

/** Remembers whether the Chart Game tab's games list is collapsed (for split-screen charting). */
const GAMES_COLLAPSED_KEY = "chartingGamesCollapsed";

const ACCENT = {
  // Every board green since 2026-12-03 (the user: keep the scouting boards consistent).
  blue: {
    tabActive:    "border-green-500 text-green-400",
    addBtn:       "bg-green-700 hover:bg-green-600",
    gameSelected: "bg-green-900/30 border-green-700",
    playCount:    "text-green-400",
    saveBtn:      "bg-green-700 hover:bg-green-600",
    focusBorder:  "focus:border-green-500",
    classYear:    "text-green-400",
  },
  green: {
    tabActive:    "border-green-500 text-green-400",
    addBtn:       "bg-green-700 hover:bg-green-600",
    gameSelected: "bg-green-900/30 border-green-700",
    playCount:    "text-green-400",
    saveBtn:      "bg-green-700 hover:bg-green-600",
    focusBorder:  "focus:border-green-500",
    classYear:    "text-green-400",
  },
} as const;

/**
 * One scout-grade field. Holds the user's raw keystrokes locally and only hands
 * the parsed number upward, because a `type="number"` input reports `""` for a
 * half-typed "88." — which, mirrored straight into a controlled value, eats the
 * decimal point as it is typed. Normalising (clamp + round to one decimal)
 * happens on blur so the box shows exactly what will be saved.
 */
function GradeInput({ label, value, focusBorder, onChange }: {
  label: string;
  value: number | null;
  focusBorder: string;
  onChange: (g: number | null) => void;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const shown = raw ?? (value != null ? `${value}` : "");
  return (
    <div>
      <label className="block text-xs text-slate-500 mb-1">{label}</label>
      <input type="text" inputMode="decimal" placeholder="e.g. 88.6"
        aria-label={`${label} (${GRADE_MIN}-${GRADE_MAX})`}
        className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${focusBorder}`}
        value={shown}
        onChange={(e) => {
          setRaw(e.target.value);
          const parsed = parseGrade(e.target.value);
          // undefined = not a number yet (e.g. "8."); leave the last good value
          // in place rather than writing a half-typed grade upward.
          if (parsed !== undefined) onChange(parsed);
        }}
        onBlur={() => setRaw(null)} />
    </div>
  );
}

/**
 * The 40-yard dash box. Same local-raw-state reason as GradeInput: a
 * half-typed "4." mustn't be written upward or eaten. Blur shows what saves.
 */
function FortyInput({ value, projected, focusBorder, onChange }: {
  value: number | null;
  /** A projection on file (Fill 40s), shown as the placeholder; it never counts. */
  projected: number | null;
  focusBorder: string;
  onChange: (t: number | null) => void;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const shown = raw ?? (value != null ? Number(value).toFixed(2) : "");
  return (
    <div>
      <label className="block text-xs text-slate-500 mb-1">40 Time</label>
      <input type="text" inputMode="decimal" placeholder={projected != null ? `proj ${Number(projected).toFixed(2)}` : "e.g. 4.52"}
        title={projected != null ? "The placeholder is a projection (Fill 40s): it doesn't count. Type his real 40 here." : undefined}
        aria-label={`40 Time in seconds (${FORTY_MIN.toFixed(2)}-${FORTY_MAX.toFixed(2)})`}
        className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${focusBorder}`}
        value={shown}
        onChange={(e) => {
          setRaw(e.target.value);
          const parsed = parseFortyTime(e.target.value);
          if (parsed !== undefined) onChange(parsed);
        }}
        onBlur={() => setRaw(null)} />
    </div>
  );
}

export default function ChartingBoard({
  prospect, config, overviewData,
  tab, games, selectedGameId, loading, gamePlayCounts,
  showAddGame, newGame, savingGame, gameError,
  editBio, bio, savingBio,
  onBack, onTabChange, onSelectGame, onToggleAddGame, onNewGameChange,
  onAddGame, onDeleteGame, onUpdateGame, onToggleEditBio, onBioChange, onSaveBio,
  renderGameBadge, renderHeaderStats, renderBreakdown, renderCharts, renderPlayLogger, renderGamesTable,
  sampleSwitch, onSetCountInSample, sampleError,
}: ChartingBoardProps) {
  const confirm = useConfirm();
  const a = ACCENT[config.accentColor];
  const sampleReady = countInSampleReady(games) !== false;
  const selectedGame = games.find((g) => g.id === selectedGameId) ?? null;

  const [gamesCollapsed, setGamesCollapsedState] = useState<boolean>(
    () => getLocalStorageItem<boolean>(GAMES_COLLAPSED_KEY, false) === true);
  const setGamesCollapsed = (collapsed: boolean) => {
    setGamesCollapsedState(collapsed);
    setLocalStorageItem(GAMES_COLLAPSED_KEY, collapsed);
  };

  const [editingGameId, setEditingGameId] = useState<string | null>(null);
  const [editGameOpponent, setEditGameOpponent] = useState("");
  const [editGameYear, setEditGameYear] = useState<number>(BASE_YEAR);

  function openGameEdit(g: ScoutingGame) {
    setEditingGameId(g.id);
    setEditGameOpponent(g.opponent);
    setEditGameYear(g.season_year);
  }

  function commitGameEdit(id: string) {
    const opp = editGameOpponent.trim();
    if (!opp) { setEditingGameId(null); return; }
    onUpdateGame(id, { opponent: opp, season_year: editGameYear });
    setEditingGameId(null);
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-start gap-3">
        <button onClick={onBack} className="mt-0.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded transition flex-shrink-0">
          ← Back
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-xl font-bold text-white truncate">
              {prospect.name}
              {/* His number now (migration 104; Fill from PFF or Edit Bio). */}
              {prospect.jersey_number && <span className="text-slate-400"> #{prospect.jersey_number}</span>}
            </h2>
            {(prospect.pre_draft_grade != null || prospect.post_draft_grade != null) && (
              <span className="px-2 py-0.5 bg-slate-800 border border-slate-700 rounded text-xs font-semibold">
                <span className="text-slate-500 font-normal">Pre </span>
                <span className={gradeColor(prospect.pre_draft_grade)}>{formatGrade(prospect.pre_draft_grade)}</span>
                <span className="text-slate-700 mx-1">/</span>
                <span className="text-slate-500 font-normal">Post </span>
                <span className={gradeColor(prospect.post_draft_grade)}>{formatGrade(prospect.post_draft_grade)}</span>
              </span>
            )}
            {prospect.draft_round != null && (
              <span className="px-2 py-0.5 bg-yellow-600/20 border border-yellow-600/40 rounded text-xs font-semibold text-yellow-400">
                {prospect.draft_round === UNDRAFTED_ROUND
                  ? "Undrafted"
                  : `Rd ${prospect.draft_round}${prospect.draft_pick ? `, Pick ${prospect.draft_pick}` : ""}`}
                {prospect.draft_team ? ` · ${prospect.draft_team}` : ""}
              </span>
            )}
          </div>
          <p className="text-sm text-slate-400">
            {config.positionLabel} · {prospect.school}
            {prospect.conference && ` · ${prospect.conference}`}
            {" · "}<span className={a.classYear}>{prospect.draft_class_year} Class</span>
          </p>
        </div>
        {renderHeaderStats && (
          <div className="flex-shrink-0 text-right text-xs text-slate-500">
            {renderHeaderStats()}
          </div>
        )}
        <button onClick={onToggleEditBio} className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded transition flex-shrink-0">
          {editBio ? "Close" : "Edit Bio"}
        </button>
      </div>

      {/* Bio edit panel */}
      {editBio && (
        <div className="p-4 bg-slate-900 border border-slate-700 rounded-lg">
          {/* Measured size (migration 108): where his height / weight came from. */}
          {measuredTitle(prospect) && (
            <p className="mb-3 text-xs text-violet-300">
              {measuredTitle(prospect)} A height or weight typed here is saved as a correction to it. To go back to the listed size, use the chip after his weight on Prospect Data.
            </p>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
            {([
              { label: "Name",          key: "name" as const,          type: "text",   placeholder: "First Last" },
              { label: "Jersey #",      key: "jersey_number" as const, type: "text",   placeholder: "26" },
              { label: "School",        key: "school" as const,        type: "text",   placeholder: "Alabama" },
              { label: "Height",        key: "height" as const,        type: "text",   placeholder: '6\'4"' },
              { label: "Weight (lbs)",  key: "weight" as const,        type: "number", placeholder: "220" },
              { label: "Birthday",      key: "birthday" as const,      type: "date",   placeholder: "" },
              { label: "Personal Rank", key: "personal_rank" as const, type: "number", placeholder: "1" },
            ] as const).map((f) => (
              <div key={f.key}>
                <label className="block text-xs text-slate-500 mb-1">{f.label}</label>
                <input type={f.type} placeholder={f.placeholder}
                  inputMode={f.key === "jersey_number" ? "numeric" : undefined}
                  className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder}`}
                  value={(bio[f.key] as string | number | null | undefined) ?? ""}
                  onChange={(e) => onBioChange({ [f.key]: bioInputValue(f.key, f.type, e.target.value) })}
                />
              </div>
            ))}
            <FortyInput value={bio.forty_time ?? null} projected={prospect.forty_projected ?? null} focusBorder={a.focusBorder}
              onChange={(t) => onBioChange(t == null
                ? { forty_time: null, forty_source: null, forty_weight: null }
                : { forty_time: t, forty_source: bio.forty_source ?? "combine" })} />
            <div>
              <label htmlFor="bio-forty-source" className="block text-xs text-slate-500 mb-1">40 Run At</label>
              <select id="bio-forty-source" disabled={bio.forty_time == null}
                title={`If he ran at both, use the combine's (laser-timed). A pro day is hand-timed and counts +${PRO_DAY_ADJUST.toFixed(2)}.`}
                className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none disabled:opacity-50 ${a.focusBorder}`}
                value={bio.forty_source ?? "combine"} onChange={(e) => onBioChange({ forty_source: e.target.value as FortySource })}>
                {(Object.keys(FORTY_SOURCE_LABEL) as FortySource[]).map((s) => <option key={s} value={s}>{FORTY_SOURCE_LABEL[s]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="bio-forty-weight" className="block text-xs text-slate-500 mb-1">Weighed (lbs)</label>
              <input id="bio-forty-weight" type="number" min={FORTY_WEIGHT_MIN} max={FORTY_WEIGHT_MAX} disabled={bio.forty_time == null}
                placeholder={bio.weight != null ? `bio ${bio.weight}` : "e.g. 212"}
                title="His weigh-in where he ran the 40: Speed Score is set on it, and bio weights run heavy. Blank = his bio weight."
                className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none disabled:opacity-50 ${a.focusBorder}`}
                value={bio.forty_weight ?? ""}
                onChange={(e) => onBioChange({ forty_weight: e.target.value ? Math.round(Number(e.target.value)) : null })} />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Projected Draft Year</label>
              <select className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder}`}
                value={bio.draft_class_year ?? BASE_YEAR} onChange={(e) => onBioChange({ draft_class_year: Number(e.target.value) })}>
                {classYearOptionsWith(bio.draft_class_year).map((y) => <option key={y}>{y}</option>)}
              </select>
            </div>
            {/* Should Play is the computed role bucket, read only. Will Play (Pre)
                is retired: hidden, its saved answers kept. Will Play (Post) picks a
                role bucket; Dynasty+ ranks his role standing there. */}
            <div>
              <span className="block text-xs text-slate-500 mb-1">Should Play</span>
              <ShouldPlayField prospect={prospect} pos={config.rolePos} data={overviewData}
                className="w-full px-2 py-1.5 bg-slate-900 border border-slate-800 rounded text-sm" />
            </div>
            <div>
              <label htmlFor="bio-will-play-post" className="block text-xs text-slate-500 mb-1">Will Play (Post)</label>
              <WillPlayPostSelect id="bio-will-play-post" pos={config.rolePos} value={bio.will_play_post ?? ""}
                onChange={(v) => onBioChange({ will_play_post: v })}
                className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder}`} />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Charting Status</label>
              <select className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder}`}
                value={bio.charting_decision ?? "pending"} title={FULLY_CHARTED_HINT} onChange={(e) => onBioChange({ charting_decision: e.target.value as ChartingDecision })}>
                {CHARTING_DECISIONS.map((d) => <option key={d.value} value={d.value} disabled={d.value === "fully_charted"}>{d.label}</option>)}
              </select>
            </div>
          </div>
          <div className="mb-3">
            <label className="block text-xs text-slate-500 mb-1">Charting Notes</label>
            <textarea rows={2}
              className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder} resize-none`}
              value={bio.charting_notes ?? ""} onChange={(e) => onBioChange({ charting_notes: e.target.value })} />
          </div>
          {/* Scout grades — 1.0–100.0, one decimal (e.g. 88.6). Blank = ungraded. */}
          <div className="grid grid-cols-2 gap-3 mb-3">
            {preGradeIsMirrored(prospect) ? (
              // Mirrors the Dynasty Score (the Big Board writes it): shown,
              // not typed over.
              <div>
                <span className="block text-xs text-slate-500 mb-1">Pre-Draft Grade</span>
                <div className="w-full px-2 py-1.5 bg-slate-900 border border-slate-800 rounded text-sm"
                  title={`Mirrors the Dynasty Score on a curve (${dynastyGradeCurveText()}); the Big Board keeps it up to date`}>
                  <span className={`font-semibold ${gradeColor(prospect.pre_draft_grade)}`}>{formatGrade(prospect.pre_draft_grade)}</span>
                  <span className="text-xs text-slate-500"> · mirrors Dynasty</span>
                </div>
              </div>
            ) : (
              <GradeInput label="Pre-Draft Grade" value={bio.pre_draft_grade ?? null} focusBorder={a.focusBorder}
                onChange={(g) => onBioChange({ pre_draft_grade: g })} />
            )}
            <GradeInput label="Post-Draft Grade" value={bio.post_draft_grade ?? null} focusBorder={a.focusBorder}
              onChange={(g) => onBioChange({ post_draft_grade: g })} />
          </div>
          <div className="grid grid-cols-3 gap-3 mb-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Draft Round</label>
              <select
                className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder}`}
                value={bio.draft_round ?? ""}
                onChange={(e) => onBioChange({ draft_round: e.target.value ? Number(e.target.value) : null })}>
                <option value="">—</option>
                {DRAFT_ROUND_CHOICES.map((r) => <option key={r} value={r}>{draftRoundLabel(r)}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Draft Pick #</label>
              <input type="number" min={1} placeholder="e.g. 14"
                className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder}`}
                value={bio.draft_pick ?? ""}
                onChange={(e) => onBioChange({ draft_pick: e.target.value ? Number(e.target.value) : null })} />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Draft Team</label>
              <input type="text" placeholder="e.g. NYG"
                className={`w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm focus:outline-none ${a.focusBorder}`}
                value={bio.draft_team ?? ""}
                onChange={(e) => onBioChange({ draft_team: e.target.value || null })} />
            </div>
          </div>
          <button onClick={onSaveBio} disabled={savingBio}
            className={`px-4 py-2 ${a.saveBtn} disabled:opacity-50 text-white text-sm rounded font-medium transition`}>
            {savingBio ? "Saving…" : "Save"}
          </button>
        </div>
      )}

      {/* Tab bar. Five tabs are wider than a phone: the bar scrolls sideways
          there instead of widening the page. */}
      <div className="flex gap-1 border-b border-slate-800 overflow-x-auto">
        {BOARD_TABS.map((t) => (
          <button key={t.key} onClick={() => onTabChange(t.key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              tab === t.key ? a.tabActive : "border-transparent text-slate-400 hover:text-white"
            }`}
          >{t.label}</button>
        ))}
      </div>

      {/* Overview tab */}
      {(tab === "overview" || tab === "breakdown" || tab === "games") && <SetAsideNote sw={sampleSwitch} />}
      {tab === "overview" && <ProspectOverview prospectId={prospect.id} data={overviewData} />}

      {/* Breakdown tab: how the AE Score adds up, the detail tables, the charts */}
      {tab === "breakdown" && (
        <div className="space-y-5">
          <ProspectScorePieces prospectId={prospect.id} data={overviewData} />
          {renderBreakdown?.()}
          {renderCharts?.()}
        </div>
      )}

      {/* Production tab */}
      {tab === "production" && <ProspectProduction prospectId={prospect.id} data={overviewData} />}

      {/* Chart Game tab */}
      {tab === "chart" && (
        <div className={gamesCollapsed ? "flex gap-3" : "grid grid-cols-1 md:grid-cols-3 gap-4"}>
          {/* Game list sidebar. Collapses to a thin rail so the logger gets the
              full width when charting in split screen. */}
          {gamesCollapsed ? (
            <button onClick={() => setGamesCollapsed(false)}
              title="Show games" aria-label="Show games list" aria-expanded={false}
              className="self-start flex-shrink-0 flex flex-col items-center gap-2 px-1.5 py-2 bg-slate-900 border border-slate-800 hover:border-slate-600 rounded-lg text-slate-400 hover:text-white transition">
              <span aria-hidden="true" className="text-sm leading-none">»</span>
              <span className="text-xs [writing-mode:vertical-rl]">Games ({games.length})</span>
            </button>
          ) : (
          <div className="md:col-span-1">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-sm font-medium text-slate-300">Games ({games.length})</span>
              <div className="flex items-center gap-1">
                <button onClick={onToggleAddGame} className={`px-2 py-1 ${a.addBtn} text-white text-xs rounded transition`}>+ Add</button>
                <button onClick={() => setGamesCollapsed(true)}
                  title="Hide games" aria-label="Hide games list" aria-expanded={true}
                  className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs rounded transition">«</button>
              </div>
            </div>
            {showAddGame && (
              <div className="mb-3 p-3 bg-slate-900 border border-slate-700 rounded-lg space-y-2">
                <select className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm"
                  value={newGame.year} onChange={(e) => onNewGameChange({ year: Number(e.target.value) })}>
                  {FILM_YEARS.map((y) => <option key={y}>{y}</option>)}
                </select>
                <input className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm placeholder-slate-500"
                  placeholder="Opponent" value={newGame.opponent} onChange={(e) => onNewGameChange({ opponent: e.target.value })} />
                <select className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-white text-sm"
                  value={newGame.type} onChange={(e) => onNewGameChange({ type: e.target.value })}>
                  {GAME_TYPES.map((t) => <option key={t}>{t}</option>)}
                </select>
                <div className="flex gap-2">
                  <button onClick={onAddGame} disabled={savingGame || !newGame.opponent.trim()}
                    className={`flex-1 py-1.5 ${a.addBtn} disabled:opacity-50 text-white text-sm rounded transition`}>
                    {savingGame ? "…" : "Add Game"}
                  </button>
                  <button onClick={onToggleAddGame} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-sm rounded transition">✕</button>
                </div>
                {gameError && <p className="text-red-400 text-xs">{gameError}</p>}
              </div>
            )}
            {sampleSwitch && !loading && (
              <SampleSwitchPanel sw={sampleSwitch} games={games} onSet={onSetCountInSample} error={sampleError} />
            )}
            <div className="space-y-1">
              {loading ? (
                <div className="text-slate-500 text-xs py-4 text-center">Loading…</div>
              ) : games.length === 0 ? (
                <div className="text-slate-500 text-xs py-4 text-center">No games added yet.</div>
              ) : (
                games.map((g) => (
                  <div key={g.id}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer border transition ${
                      selectedGameId === g.id ? a.gameSelected : "bg-slate-900 border-slate-800 hover:border-slate-600"
                    }${countsInSample(g) ? "" : " opacity-70"}`}
                    onClick={() => editingGameId !== g.id && onSelectGame(g.id)}
                  >
                    <div className="flex-1 min-w-0">
                      {editingGameId === g.id ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                          onBlur={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              commitGameEdit(g.id);
                            }
                          }}
                        >
                          <input
                            type="number"
                            min={1900}
                            max={2100}
                            value={editGameYear}
                            onChange={(e) => setEditGameYear(parseInt(e.target.value, 10) || g.season_year)}
                            onKeyDown={(e) => { if (e.key === "Enter") commitGameEdit(g.id); if (e.key === "Escape") setEditingGameId(null); }}
                            className="w-14 px-1 py-0.5 bg-slate-800 border border-blue-500 rounded text-white text-xs focus:outline-none text-center"
                          />
                          <input
                            autoFocus
                            value={editGameOpponent}
                            onChange={(e) => setEditGameOpponent(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") commitGameEdit(g.id); if (e.key === "Escape") setEditingGameId(null); }}
                            className="flex-1 min-w-0 px-1.5 py-0.5 bg-slate-800 border border-blue-500 rounded text-white text-xs focus:outline-none"
                          />
                        </div>
                      ) : (
                        <>
                          <div className="text-xs font-medium text-white truncate">{g.season_year} {g.opponent}</div>
                          <div className="text-xs text-slate-500 capitalize">{g.game_type}</div>
                        </>
                      )}
                    </div>
                    {sampleSwitch && editingGameId !== g.id && (
                      <GameSampleToggle game={g} sw={sampleSwitch} ready={sampleReady} onSet={onSetCountInSample} />
                    )}
                    {renderGameBadge
                      ? <div className="flex-shrink-0">{renderGameBadge(g)}</div>
                      : <div className={`text-xs ${a.playCount} flex-shrink-0`}>{gamePlayCounts[g.id] ?? 0}pl</div>
                    }
                    {editingGameId !== g.id && (
                      <button onClick={(e) => { e.stopPropagation(); openGameEdit(g); }}
                        className="text-slate-600 hover:text-blue-400 text-xs px-1 flex-shrink-0" title="Edit game">✎</button>
                    )}
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        const count = gamePlayCounts[g.id] ?? 0;
                        const label = `${g.season_year} ${g.opponent}`.trim();
                        const playClause = count
                          ? ` and its ${count} logged play${count === 1 ? "" : "s"}`
                          : "";
                        if (await confirm({ title: `Delete "${label}"${playClause}?`, body: "This cannot be undone.", confirmLabel: "Delete", danger: true })) {
                          onDeleteGame(g.id);
                        }
                      }}
                      title="Delete game"
                      aria-label={`Delete game ${g.season_year} ${g.opponent}`}
                      className="text-slate-600 hover:text-red-400 text-xs px-1 flex-shrink-0">✕</button>
                  </div>
                ))
              )}
            </div>
          </div>
          )}

          {/* Position-specific play logger */}
          <div className={gamesCollapsed ? "flex-1 min-w-0" : "md:col-span-2"}>
            {renderPlayLogger(selectedGame)}
          </div>
        </div>
      )}

      {/* Games tab */}
      {tab === "games" && renderGamesTable()}
    </div>
  );
}
