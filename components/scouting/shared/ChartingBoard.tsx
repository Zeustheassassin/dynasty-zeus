"use client";
import { useConfirm } from "../../../lib/ConfirmContext";
import { useEffect, useState } from "react";
import Tabs from "../../ui/Tabs";
import type { Prospect, ScoutingGame, ChartingDecision, FortySource } from "../../../lib/types";
import { FORTY_MAX, FORTY_MIN, FORTY_SOURCE_LABEL, FORTY_WEIGHT_MAX, FORTY_WEIGHT_MIN, PRO_DAY_ADJUST, parseFortyTime } from "../../../lib/scouting/speedFloor";
import { GAME_TYPES, CHARTING_DECISIONS, FULLY_CHARTED_HINT } from "./chartingConstants";
import { BASE_YEAR, FILM_YEARS, classYearOptionsWith } from "../../../lib/helpers/season";
import { parseGrade, formatGrade, gradeColor, gradeTier, dynastyGradeCurveText, dynastyPlusGradeCurveText, GRADE_MIN, GRADE_MAX } from "../../../lib/scouting/prospectGrade";
import { preGradeIsMirrored } from "../../../lib/scouting/preGradeMirror";
import { postGradeIsMirrored } from "../../../lib/scouting/postGradeMirror";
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
import { focusTagDef } from "../../../lib/scouting/focusTag";
import { buttonClass } from "../../ui/Button";
import { useScoutingNav } from "./ScoutingNav";
import StatusEditor from "../status/StatusEditor";
import { ALL_STAR_LABEL, allStarLine, dayOf, shownAllStar, shownOrSenior, shownStatus, statusChipText, statusLine } from "../../../lib/scouting/collegeStatus";
import { IN_DRAFT_WHY, inDraftWhy } from "../../../lib/scouting/declarationLists";
import { CARD, CARD_PART, FIELD, LABEL, TITLE } from "./look";
import { chartFor } from "../../../lib/depthChartLanding";
import { alreadyLoggedWarning, gameKey, sameGamesLogged } from "../../../lib/scouting/unwatchedGames";
import { chartedLine, type ChartedSpan } from "../../../lib/scouting/gameCharted";
import { isImportedGame } from "../../../lib/scouting/sampleGames";

/** A chip in the header card: his ranks, grades, round and focus tag. */
const HEADER_CHIP = "inline-flex h-[24px] items-center whitespace-nowrap rounded-md border border-line-strong px-2 text-[12px] font-semibold text-ink-2";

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
  /** Game id → when its first and last play were saved (gameCharted.ts chartedSpans): the date on each game. */
  gameCharted?: Record<string, ChartedSpan>;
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
  /** Rechart a game (migration 146): its plays go to the archive and it opens empty. Omitted: no button. */
  onRechartGame?: (id: string) => unknown | Promise<unknown>;
  onUpdateGame: (id: string, updates: Partial<{ opponent: string; season_year: number; game_type: string }>) => void | Promise<void>;
  onToggleEditBio: () => void;
  onBioChange: (update: Partial<Prospect>) => void;
  onSaveBio: () => void;
  // Position-specific content
  renderHeaderStats?: () => React.ReactNode;
  /** More chips after the header's own (a QB's trait grades). */
  headerChips?: React.ReactNode;
  /** The top of the Chart Game tab, over the games list and the logger (a QB's trait grades). */
  chartTop?: React.ReactNode;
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

// Every board green since 2026-12-03 (the user: keep the scouting boards consistent): the game being charted is
// the choice made in the games list, so it keeps the green tint (f02a8c9). The rest is the site's look (F5).
const GAME_SELECTED = "bg-green-900/30 shadow-[inset_3px_0_0_0_var(--color-green-700)]";

/** A bio field's label, over its box. */
const BIO_LABEL = `mb-1.5 block ${LABEL}`;
/** A bio box: the site's field, full width. */
const BIO_FIELD = `${FIELD} w-full`;
/** A read-only bio value (Should Play, a mirrored Pre-Draft Grade). */
const BIO_READ = "flex h-11 w-full items-center rounded-[9px] border border-line bg-card px-3 text-[13px] sm:h-[34px]";

/**
 * One scout-grade field. Holds the user's raw keystrokes locally and only hands
 * the parsed number upward, because a `type="number"` input reports `""` for a
 * half-typed "88." — which, mirrored straight into a controlled value, eats the
 * decimal point as it is typed. Normalising (clamp + round to one decimal)
 * happens on blur so the box shows exactly what will be saved.
 */
function GradeInput({ label, value, onChange }: {
  label: string;
  value: number | null;
  onChange: (g: number | null) => void;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const shown = raw ?? (value != null ? `${value}` : "");
  return (
    <div>
      <label className={BIO_LABEL}>{label}</label>
      <input type="text" inputMode="decimal" placeholder="e.g. 88.6"
        aria-label={`${label} (${GRADE_MIN}-${GRADE_MAX})`}
        className={BIO_FIELD}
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
function FortyInput({ value, projected, onChange }: {
  value: number | null;
  /** A projection on file (Fill 40s), shown as the placeholder; it never counts. */
  projected: number | null;
  onChange: (t: number | null) => void;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const shown = raw ?? (value != null ? Number(value).toFixed(2) : "");
  return (
    <div>
      <label className={BIO_LABEL}>40 Time</label>
      <input type="text" inputMode="decimal" placeholder={projected != null ? `proj ${Number(projected).toFixed(2)}` : "e.g. 4.52"}
        title={projected != null ? "The placeholder is a projection (Fill 40s): it doesn't count. Type his real 40 here." : undefined}
        aria-label={`40 Time in seconds (${FORTY_MIN.toFixed(2)}-${FORTY_MAX.toFixed(2)})`}
        className={BIO_FIELD}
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
  tab, games, selectedGameId, loading, gamePlayCounts, gameCharted,
  showAddGame, newGame, savingGame, gameError,
  editBio, bio, savingBio,
  onBack, onTabChange, onSelectGame, onToggleAddGame, onNewGameChange,
  onAddGame, onDeleteGame, onRechartGame, onUpdateGame, onToggleEditBio, onBioChange, onSaveBio,
  renderGameBadge, renderHeaderStats, headerChips, chartTop, renderBreakdown, renderCharts, renderPlayLogger, renderGamesTable,
  sampleSwitch, onSetCountInSample, sampleError,
}: ChartingBoardProps) {
  const confirm = useConfirm();
  // One clock for the visit: a charted date leaves the year off when it is this year's.
  const [chartedNow] = useState(() => new Date());
  const [rechartingId, setRechartingId] = useState<string | null>(null);
  // Rechart (the user, 2026-12-28): asks first, saying what is kept and what leaves his numbers.
  async function rechartChecked(g: ScoutingGame) {
    if (!onRechartGame || rechartingId) return;
    const count = gamePlayCounts[g.id] ?? 0;
    const label = `${g.season_year} ${g.opponent}`.trim();
    const body = [
      `Its ${count} play${count === 1 ? "" : "s"} leave${count === 1 ? "s" : ""} his numbers and go${count === 1 ? "es" : ""} to the archive: kept, not deleted, and counted nowhere.`,
      "The game stays, with its PFF link, weather, play-by-play match and tape, and opens empty to chart again.",
      isImportedGame(g) ? "It is an imported game: charted again, it counts as charted in the app." : null,
      "The app can't put the old plays back.",
    ].filter(Boolean).join("\n");
    if (!(await confirm({ title: `Rechart "${label}"?`, body, confirmLabel: "Rechart", danger: true }))) return;
    setRechartingId(g.id);
    await onRechartGame(g.id);
    setRechartingId(null);
  }
  // + Add: a game he already has (same season and opponent) is flagged first;
  // the first Add Game shows the warning and only Add anyway saves it
  // (2026-12-04, as on Scouting → Unwatched).
  const [warnedKey, setWarnedKey] = useState<string | null>(null);
  const newGameKey = gameKey(newGame.year, newGame.opponent);
  const sameGames = sameGamesLogged(games, newGame.year, newGame.opponent);
  const addWarning = warnedKey === newGameKey ? alreadyLoggedWarning(sameGames, (id) => gamePlayCounts[id] ?? 0) : null;
  function addGameChecked() {
    if (sameGames.length > 0 && warnedKey !== newGameKey) { setWarnedKey(newGameKey); return; }
    setWarnedKey(null);
    onAddGame();
  }
  // The hub's navigation (ScoutingNav.tsx): where Back goes, his place among his position's prospects, and the
  // hub's own title and tab rows stepping aside while his page is open.
  const nav = useScoutingNav();
  const setOpen = nav?.setOpen;
  useEffect(() => {
    setOpen?.(prospect);
    return () => setOpen?.(null);
    // His id is what matters: the prospect object is a new one on every reload of the hub.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setOpen, prospect.id]);
  const place = nav?.place(prospect) ?? null;
  // Declared / Returning / Transferred this cycle (migration 140): a chip in the header that opens its own small
  // editor. It saves through the hub (never Edit Bio's save, which writes the bio fields only), and is gone once
  // he has a draft result.
  const statusNav = nav?.collegeStatus ?? null;
  const collegeStatus = statusNav ? shownStatus(prospect, statusNav.cycle) : null;
  // The chip also says Declared for a senior out of eligibility (read, not saved); the editor gets the saved one.
  const chipStatus = statusNav ? shownOrSenior(prospect, statusNav.cycle) : null;
  const [statusOpenFor, setStatusOpenFor] = useState<string | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusFailed, setStatusFailed] = useState(false);
  const [statusToday] = useState(() => dayOf(new Date()));
  const statusOpen = statusOpenFor === prospect.id;
  function saveStatus(run: () => Promise<boolean>) {
    setStatusBusy(true);
    setStatusFailed(false);
    void run().then((ok) => {
      setStatusBusy(false);
      if (ok) setStatusOpenFor(null); else setStatusFailed(true);
    });
  }
  const focus = focusTagDef(prospect.focus_tag);
  // D7a: a receiver his depth chart put at X / Z / Slot has that Will Play (Post): changed on the chart, not here.
  const chartLanding = chartFor(prospect);
  const chartRole = chartLanding?.role ? chartLanding : null;
  // In the draft (declared, an all-star invite, a senior out of eligibility) stands in for the Focus Tag.
  const draftWhy = statusNav ? inDraftWhy(prospect, statusNav.cycle) : null;
  const allStar = statusNav ? shownAllStar(prospect, statusNav.cycle) : null;
  const bioLine = [
    config.positionLabel,
    prospect.school,
    prospect.conference,
    `${prospect.draft_class_year} Class`,
    prospect.height,
    prospect.weight != null ? `${prospect.weight} lb` : null,
    prospect.eligible_thru_year != null ? `eligible through ${prospect.eligible_thru_year}` : null,
  ].filter(Boolean).join(" · ");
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
      {/* Where he was opened from, then his card (site revamp R18: the hub's title and tab rows step aside while a
          prospect's page is open, so this is the top of the page). */}
      <nav aria-label="Where you are" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-3">
        <button type="button" onClick={onBack} className="inline-flex min-h-[32px] items-center gap-1 font-semibold text-ink-2 hover:text-white">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          {nav?.backLabel ?? "Back"}
        </button>
        <span aria-hidden="true">/</span>
        <span>{config.positionLabel}</span>
        <span aria-hidden="true">/</span>
        <span className="text-ink">{prospect.name}</span>
      </nav>

      <section aria-label={`${prospect.name}, ${config.positionLabel}`} className="flex flex-wrap items-start gap-x-6 gap-y-4 rounded-[14px] border border-line bg-card px-5 py-5">
        <div className="min-w-0 flex-1 basis-[420px]">
          <h2 className="font-display text-[40px] font-bold uppercase leading-none tracking-[.02em] text-ink">
            {prospect.name}
            {/* His number now (migration 104; Fill from PFF or Edit Bio). */}
            {prospect.jersey_number && <span className="text-ink-3"> #{prospect.jersey_number}</span>}
          </h2>
          <p className="mt-2.5 text-[14px] text-ink-2">{bioLine}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {prospect.overall_rank != null && <span className={HEADER_CHIP}>OVR #{prospect.overall_rank}</span>}
            {prospect.personal_rank != null && <span className={HEADER_CHIP}>{prospect.position} #{prospect.personal_rank}</span>}
            {prospect.pre_draft_grade != null && (
              <span className={HEADER_CHIP}>
                <span className="mr-1.5 font-normal text-ink-3">Pre</span>
                <span className={gradeColor(prospect.pre_draft_grade)}>{formatGrade(prospect.pre_draft_grade)} {gradeTier(prospect.pre_draft_grade)?.label}</span>
              </span>
            )}
            {prospect.post_draft_grade != null && (
              <span className={HEADER_CHIP}>
                <span className="mr-1.5 font-normal text-ink-3">Post</span>
                <span className={gradeColor(prospect.post_draft_grade)}>{formatGrade(prospect.post_draft_grade)} {gradeTier(prospect.post_draft_grade)?.label}</span>
              </span>
            )}
            {prospect.draft_round != null && (
              <span className={HEADER_CHIP}>
                {prospect.draft_round === UNDRAFTED_ROUND
                  ? "Undrafted"
                  : `Rd ${prospect.draft_round}${prospect.draft_pick ? `, Pick ${prospect.draft_pick}` : ""}`}
                {prospect.draft_team ? ` · ${prospect.draft_team}` : ""}
              </span>
            )}
            {draftWhy
              ? <span className={HEADER_CHIP} title={IN_DRAFT_WHY[draftWhy]}>In draft</span>
              : focus && <span className={HEADER_CHIP}>{focus.label}</span>}
            {allStar && <span className={HEADER_CHIP} title={allStarLine(allStar)}>{ALL_STAR_LABEL[allStar.game]}</span>}
            {statusNav && !statusNav.off && prospect.draft_round == null && (
              <button type="button" aria-expanded={statusOpen} onClick={() => { setStatusFailed(false); setStatusOpenFor(statusOpen ? null : prospect.id); }}
                title={chipStatus ? `${statusLine(chipStatus)}. Click to change it.` : `Declared, Returning or Transferred for the ${statusNav.cycle} cycle. Click to set it.`}
                className={`${HEADER_CHIP} hover:border-ink-3 hover:text-white ${chipStatus ? "" : "border-dashed font-normal text-ink-3"}`}>
                {chipStatus ? statusChipText(chipStatus) : "Set status"}
              </button>
            )}
            {headerChips}
          </div>
          {statusNav && statusOpen && (
            <div className="mt-3">
              <StatusEditor key={`${prospect.id}:${collegeStatus?.status ?? ""}:${collegeStatus?.on ?? ""}:${collegeStatus?.to ?? ""}`}
                name={prospect.name} status={collegeStatus} today={statusToday} busy={statusBusy}
                onSave={(kind, on, to) => saveStatus(() => statusNav.setStatus(prospect.id, kind, on, to))}
                onClear={() => saveStatus(() => statusNav.clear(prospect.id))}
                onCancel={() => setStatusOpenFor(null)} />
              {statusFailed && <p role="alert" className="mt-2 text-[13px] text-bad">That didn&apos;t save. Try again.</p>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {renderHeaderStats && (
            <div className="text-right text-[12px] text-ink-3">
              {renderHeaderStats()}
            </div>
          )}
          {nav && place && place.total > 1 && (
            <>
              <span className="text-[13px] tabular-nums text-ink-3" title={`His place among your ${prospect.draft_class_year} ${prospect.position}s, in your rank order`}>
                {place.index + 1} of {place.total}
              </span>
              <span className="inline-flex overflow-hidden rounded-[9px] border border-line-strong">
                <button type="button" disabled={!place.prev} onClick={() => { if (place.prev) nav.step(place.prev); }}
                  aria-label={place.prev ? `Previous: ${place.prev.name}` : "No one before him"} title={place.prev?.name}
                  className="grid h-11 w-10 place-items-center text-ink-2 hover:bg-raised hover:text-white disabled:pointer-events-none disabled:opacity-40 sm:h-[34px]">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
                </button>
                <button type="button" disabled={!place.next} onClick={() => { if (place.next) nav.step(place.next); }}
                  aria-label={place.next ? `Next: ${place.next.name}` : "No one after him"} title={place.next?.name}
                  className="grid h-11 w-10 place-items-center border-l border-line-strong text-ink-2 hover:bg-raised hover:text-white disabled:pointer-events-none disabled:opacity-40 sm:h-[34px]">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                </button>
              </span>
            </>
          )}
          <button type="button" onClick={onToggleEditBio} className={buttonClass("secondary")}>
            {editBio ? "Close" : "Edit Bio"}
          </button>
          {tab !== "chart" && (
            <button type="button" onClick={() => onTabChange("chart")} className={buttonClass("primary")}>Chart a game</button>
          )}
        </div>
      </section>

      {/* Edit Bio: one card, the site's fields, Save as the card's one gold button (follow-up F5). */}
      {editBio && (
        <section aria-labelledby="bio-edit-title" className={CARD}>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
            <h3 id="bio-edit-title" className={TITLE}>Edit bio</h3>
            <span className="ml-auto flex items-center gap-2">
              <button type="button" onClick={onToggleEditBio} className={buttonClass("ghost")}>Cancel</button>
              <button type="button" onClick={onSaveBio} disabled={savingBio} className={buttonClass("primary")}>
                {savingBio ? "Saving…" : "Save"}
              </button>
            </span>
          </div>
          {/* Measured size (migration 108): where his height / weight came from. */}
          {measuredTitle(prospect) && (
            <p className="-mt-1 px-4 pb-3 text-[13px] text-ink-3">
              {measuredTitle(prospect)} A height or weight typed here is saved as a correction to it. To go back to the listed size, use the chip after his weight on Prospect Data.
            </p>
          )}
          <div className={`${CARD_PART} space-y-4`}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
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
                <label htmlFor={`bio-${f.key}`} className={BIO_LABEL}>{f.label}</label>
                <input id={`bio-${f.key}`} type={f.type} placeholder={f.placeholder}
                  inputMode={f.key === "jersey_number" ? "numeric" : undefined}
                  className={BIO_FIELD}
                  value={(bio[f.key] as string | number | null | undefined) ?? ""}
                  onChange={(e) => onBioChange({ [f.key]: bioInputValue(f.key, f.type, e.target.value) })}
                />
              </div>
            ))}
            <FortyInput value={bio.forty_time ?? null} projected={prospect.forty_projected ?? null}
              onChange={(t) => onBioChange(t == null
                ? { forty_time: null, forty_source: null, forty_weight: null }
                : { forty_time: t, forty_source: bio.forty_source ?? "combine" })} />
            <div>
              <label htmlFor="bio-forty-source" className={BIO_LABEL}>40 Run At</label>
              <select id="bio-forty-source" disabled={bio.forty_time == null}
                title={`If he ran at both, use the combine's (laser-timed). A pro day is hand-timed and counts +${PRO_DAY_ADJUST.toFixed(2)}.`}
                className={BIO_FIELD}
                value={bio.forty_source ?? "combine"} onChange={(e) => onBioChange({ forty_source: e.target.value as FortySource })}>
                {(Object.keys(FORTY_SOURCE_LABEL) as FortySource[]).map((s) => <option key={s} value={s}>{FORTY_SOURCE_LABEL[s]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="bio-forty-weight" className={BIO_LABEL}>Weighed (lbs)</label>
              <input id="bio-forty-weight" type="number" min={FORTY_WEIGHT_MIN} max={FORTY_WEIGHT_MAX} disabled={bio.forty_time == null}
                placeholder={bio.weight != null ? `bio ${bio.weight}` : "e.g. 212"}
                title="His weigh-in where he ran the 40: Speed Score is set on it, and bio weights run heavy. Blank = his bio weight."
                className={BIO_FIELD}
                value={bio.forty_weight ?? ""}
                onChange={(e) => onBioChange({ forty_weight: e.target.value ? Math.round(Number(e.target.value)) : null })} />
            </div>
            <div>
              <label htmlFor="bio-class-year" className={BIO_LABEL}>Projected Draft Year</label>
              <select id="bio-class-year" className={BIO_FIELD}
                value={bio.draft_class_year ?? BASE_YEAR} onChange={(e) => onBioChange({ draft_class_year: Number(e.target.value) })}>
                {classYearOptionsWith(bio.draft_class_year).map((y) => <option key={y}>{y}</option>)}
              </select>
            </div>
            {/* Should Play is the computed role bucket, read only. Will Play (Pre)
                is retired: hidden, its saved answers kept. Will Play (Post) picks a
                role bucket; Dynasty+ ranks his role standing there. */}
            <div>
              <span className={BIO_LABEL}>Should Play</span>
              <ShouldPlayField prospect={prospect} pos={config.rolePos} data={overviewData} className={BIO_READ} />
            </div>
            <div>
              <label htmlFor="bio-will-play-post" className={BIO_LABEL}>Will Play (Post)</label>
              <WillPlayPostSelect id="bio-will-play-post" pos={config.rolePos} value={bio.will_play_post ?? ""}
                onChange={(v) => onBioChange({ will_play_post: v })} disabled={chartRole != null}
                className={BIO_FIELD} />
              {chartRole && (
                <span className="mt-0.5 block text-[12px] text-ink-3" title="Set by your depth chart (Players → Depth Charts): move him there to change it.">
                  from your depth chart ({chartRole.place})
                </span>
              )}
            </div>
            <div>
              <label htmlFor="bio-charting-status" className={BIO_LABEL}>Charting Status</label>
              <select id="bio-charting-status" className={BIO_FIELD}
                value={bio.charting_decision ?? "pending"} title={FULLY_CHARTED_HINT} onChange={(e) => onBioChange({ charting_decision: e.target.value as ChartingDecision })}>
                {CHARTING_DECISIONS.map((d) => <option key={d.value} value={d.value} disabled={d.value === "fully_charted"}>{d.label}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="bio-charting-notes" className={BIO_LABEL}>Charting Notes</label>
            <textarea id="bio-charting-notes" rows={2}
              className={`${FIELD} !h-auto w-full resize-none py-2`}
              value={bio.charting_notes ?? ""} onChange={(e) => onBioChange({ charting_notes: e.target.value })} />
          </div>
          {/* Scout grades — 1.0–100.0, one decimal (e.g. 88.6). Blank = ungraded. Then where he was drafted. */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {preGradeIsMirrored(prospect) ? (
              // Mirrors the Dynasty Score (the Big Board writes it): shown,
              // not typed over.
              <div>
                <span className={BIO_LABEL}>Pre-Draft Grade</span>
                <div className={BIO_READ}
                  title={`Mirrors the Dynasty Score on a curve (${dynastyGradeCurveText()}); the Big Board keeps it up to date`}>
                  <span className={`font-semibold ${gradeColor(prospect.pre_draft_grade)}`}>{formatGrade(prospect.pre_draft_grade)}</span>
                  <span className="ml-1 text-[12px] text-ink-3"> · mirrors Dynasty</span>
                </div>
              </div>
            ) : (
              <GradeInput label="Pre-Draft Grade" value={bio.pre_draft_grade ?? null}
                onChange={(g) => onBioChange({ pre_draft_grade: g })} />
            )}
            {postGradeIsMirrored(prospect) ? (
              // Mirrors Dynasty+ once he's drafted (the Big Board writes it).
              <div>
                <span className={BIO_LABEL}>Post-Draft Grade</span>
                <div className={BIO_READ}
                  title={`Mirrors Dynasty+ on a curve (${dynastyPlusGradeCurveText()}); the Big Board keeps it up to date`}>
                  <span className={`font-semibold ${gradeColor(prospect.post_draft_grade)}`}>{formatGrade(prospect.post_draft_grade)}</span>
                  <span className="ml-1 text-[12px] text-ink-3"> · mirrors Dynasty+</span>
                </div>
              </div>
            ) : (
              <GradeInput label="Post-Draft Grade" value={bio.post_draft_grade ?? null}
                onChange={(g) => onBioChange({ post_draft_grade: g })} />
            )}
            <div>
              <label htmlFor="bio-draft-round" className={BIO_LABEL}>Draft Round</label>
              <select id="bio-draft-round" className={BIO_FIELD}
                value={bio.draft_round ?? ""}
                onChange={(e) => onBioChange({ draft_round: e.target.value ? Number(e.target.value) : null })}>
                <option value="">—</option>
                {DRAFT_ROUND_CHOICES.map((r) => <option key={r} value={r}>{draftRoundLabel(r)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="bio-draft-pick" className={BIO_LABEL}>Draft Pick #</label>
              <input id="bio-draft-pick" type="number" min={1} placeholder="e.g. 14"
                className={BIO_FIELD}
                value={bio.draft_pick ?? ""}
                onChange={(e) => onBioChange({ draft_pick: e.target.value ? Number(e.target.value) : null })} />
            </div>
            <div>
              <label htmlFor="bio-draft-team" className={BIO_LABEL}>Draft Team</label>
              <input id="bio-draft-team" type="text" placeholder="e.g. NYG"
                className={BIO_FIELD}
                value={bio.draft_team ?? ""}
                onChange={(e) => onBioChange({ draft_team: e.target.value || null })} />
            </div>
          </div>
          </div>
        </section>
      )}

      {/* Tab bar: the one tab style (site revamp R16). Five tabs are wider than a phone: the bar scrolls sideways
          there instead of widening the page. */}
      <Tabs label={`${prospect.name}'s board`} active={tab} onSelect={onTabChange} tabs={BOARD_TABS.map((t) => ({ id: t.key, label: t.label }))} />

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

      {/* Chart Game tab. The tab's own top (a QB's trait grades), then the games list in a card on the left and the logger in a card
          beside it (follow-up F5). */}
      {tab === "chart" && chartTop}
      {tab === "chart" && (
        <div className={gamesCollapsed ? "flex gap-3" : "grid grid-cols-1 items-start gap-4 md:grid-cols-3"}>
          {/* Game list sidebar. Collapses to a thin rail so the logger gets the
              full width when charting in split screen. */}
          {gamesCollapsed ? (
            <button type="button" onClick={() => setGamesCollapsed(false)}
              title="Show games" aria-label="Show games list" aria-expanded={false}
              className={`${CARD} flex flex-shrink-0 flex-col items-center gap-2 self-start px-1.5 py-3 text-ink-3 transition hover:border-line-strong hover:text-ink`}>
              <span aria-hidden="true" className="text-[14px] leading-none">»</span>
              <span className="text-[12px] font-semibold [writing-mode:vertical-rl]">Games ({games.length})</span>
            </button>
          ) : (
          <section aria-labelledby="board-games-title" className={`${CARD} md:col-span-1`}>
            <div className="flex items-center gap-2 px-4 py-3">
              <h3 id="board-games-title" className={TITLE}>Games <span className="text-[13px] font-normal text-ink-3">{games.length}</span></h3>
              <span className="ml-auto flex items-center gap-1.5">
                <button type="button" onClick={onToggleAddGame} aria-expanded={showAddGame} className={buttonClass("secondary", "sm")}>+ Add</button>
                <button type="button" onClick={() => setGamesCollapsed(true)}
                  title="Hide games" aria-label="Hide games list" aria-expanded={true}
                  className={buttonClass("ghost", "sm")}>«</button>
              </span>
            </div>
            {showAddGame && (
              <div className="space-y-2 border-t border-line bg-ground/60 px-4 py-3">
                <select aria-label="Season" className={`${FIELD} w-full`}
                  value={newGame.year} onChange={(e) => onNewGameChange({ year: Number(e.target.value) })}>
                  {FILM_YEARS.map((y) => <option key={y}>{y}</option>)}
                </select>
                <input aria-label="Opponent" className={`${FIELD} w-full`}
                  placeholder="Opponent" value={newGame.opponent} onChange={(e) => onNewGameChange({ opponent: e.target.value })} />
                <select aria-label="Game type" className={`${FIELD} w-full`}
                  value={newGame.type} onChange={(e) => onNewGameChange({ type: e.target.value })}>
                  {GAME_TYPES.map((t) => <option key={t}>{t}</option>)}
                </select>
                <div className="flex gap-2">
                  <button type="button" onClick={addGameChecked} disabled={savingGame || !newGame.opponent.trim()}
                    className={`${buttonClass("primary")} flex-1`}>
                    {savingGame ? "…" : addWarning ? "Add anyway" : "Add Game"}
                  </button>
                  <button type="button" onClick={onToggleAddGame} aria-label="Close add game" className={buttonClass("ghost")}>✕</button>
                </div>
                {addWarning && <p role="alert" className="text-[13px] text-amber-300">{addWarning}</p>}
                {gameError && <p className="text-[13px] text-bad">{gameError}</p>}
              </div>
            )}
            {/* A rechart or delete that failed: said here too, where it shows with the Add form closed. */}
            {gameError && !showAddGame && (
              <p role="alert" className="border-t border-line px-4 py-2 text-[13px] text-bad">{gameError}</p>
            )}
            {sampleSwitch && !loading && (
              <div className="border-t border-line">
                <SampleSwitchPanel sw={sampleSwitch} games={games} onSet={onSetCountInSample} error={sampleError} />
              </div>
            )}
            <div className="border-t border-line">
              {loading ? (
                <div className="py-6 text-center text-[13px] text-ink-3">Loading…</div>
              ) : games.length === 0 ? (
                <div className="py-6 text-center text-[13px] text-ink-3">No games added yet.</div>
              ) : (
                games.map((g) => (
                  // Two lines: the game and its buttons, then its numbers (a sidebar row is too narrow for both).
                  <div key={g.id}
                    className={`cursor-pointer border-b border-line px-4 py-2.5 transition last:border-b-0 last:rounded-b-[14px] ${
                      selectedGameId === g.id ? GAME_SELECTED : "hover:bg-raised"
                    }${countsInSample(g) ? "" : " opacity-70"}`}
                    onClick={() => editingGameId !== g.id && onSelectGame(g.id)}
                  >
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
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
                            aria-label="Season"
                            min={1900}
                            max={2100}
                            value={editGameYear}
                            onChange={(e) => setEditGameYear(parseInt(e.target.value, 10) || g.season_year)}
                            onKeyDown={(e) => { if (e.key === "Enter") commitGameEdit(g.id); if (e.key === "Escape") setEditingGameId(null); }}
                            className="h-8 w-16 rounded-[7px] border border-ink-3 bg-ground px-1 text-center text-[13px] text-ink focus:outline-none"
                          />
                          <input
                            autoFocus
                            aria-label="Opponent"
                            value={editGameOpponent}
                            onChange={(e) => setEditGameOpponent(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") commitGameEdit(g.id); if (e.key === "Escape") setEditingGameId(null); }}
                            className="h-8 min-w-0 flex-1 rounded-[7px] border border-ink-3 bg-ground px-2 text-[13px] text-ink focus:outline-none"
                          />
                        </div>
                      ) : (
                        <>
                          <div className={`truncate text-[13px] font-semibold ${selectedGameId === g.id ? "text-white" : "text-ink"}`}>{g.season_year} {g.opponent}</div>
                          <div className="truncate text-[12px] text-ink-3">
                            <span className="capitalize">{g.game_type}</span>
                            {(() => {
                              const line = chartedLine(g, gameCharted?.[g.id], chartedNow);
                              return line ? <span title={line.title}> · {line.text}</span> : null;
                            })()}
                          </div>
                        </>
                      )}
                    </div>
                    {sampleSwitch && editingGameId !== g.id && (
                      <GameSampleToggle game={g} sw={sampleSwitch} ready={sampleReady} onSet={onSetCountInSample} />
                    )}
                    {!renderGameBadge && <div className="flex-shrink-0 text-[12px] tabular-nums text-ink-2">{gamePlayCounts[g.id] ?? 0}pl</div>}
                    {editingGameId !== g.id && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); openGameEdit(g); }}
                        aria-label={`Edit game ${g.season_year} ${g.opponent}`}
                        className="grid h-7 w-6 flex-shrink-0 place-items-center rounded-[7px] text-[12px] text-ink-3 hover:bg-raised hover:text-ink" title="Edit game">✎</button>
                    )}
                    {onRechartGame && editingGameId !== g.id && (gamePlayCounts[g.id] ?? 0) > 0 && (
                      <button type="button" disabled={rechartingId != null}
                        onClick={(e) => { e.stopPropagation(); void rechartChecked(g); }}
                        aria-label={`Rechart game ${g.season_year} ${g.opponent}`}
                        title="Rechart: its plays go to the archive (kept) and the game opens empty to chart again"
                        className={`grid h-7 w-6 flex-shrink-0 place-items-center rounded-[7px] text-[13px] text-ink-3 hover:bg-raised hover:text-ink disabled:opacity-50 ${rechartingId === g.id ? "animate-pulse" : ""}`}>↻</button>
                    )}
                    <button
                      type="button"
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
                      className="grid h-7 w-6 flex-shrink-0 place-items-center rounded-[7px] text-[12px] text-ink-3 hover:bg-raised hover:text-bad">✕</button>
                  </div>
                  {renderGameBadge && <div className="mt-1.5">{renderGameBadge(g)}</div>}
                  </div>
                ))
              )}
            </div>
          </section>
          )}

          {/* Position-specific play logger */}
          <div className={gamesCollapsed ? "min-w-0 flex-1" : "md:col-span-2"}>
            {renderPlayLogger(selectedGame)}
          </div>
        </div>
      )}

      {/* Games tab */}
      {tab === "games" && renderGamesTable()}
    </div>
  );
}
