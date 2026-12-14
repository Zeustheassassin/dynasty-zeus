"use client";
import { useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from "react";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import { useAuth } from "../../lib/AuthContext";
import { useLeague } from "../../lib/LeagueContext";
import { useValues } from "../../lib/ValuesContext";
import { getFcValuesRaw } from "../../lib/fcValuesStore";
import { useDraftBoardClass } from "../../hooks/useDraftBoardClass";
import { SAMPLE_TIERS } from "../../lib/scouting/sampleTiers";
import { nflDraftOver } from "../../lib/helpers/draftClass";
import {
  DRAFT_BOARD_COLUMNS, DRAFT_BOARD_POSITIONS, sortDraftBoard, nflDraftLabel, latestScoresSavedAt,
  fcClassValues, fcSleeperValues, boardFcValue, boardProspectTaken, draftBoardSnapshotRows, readNotes, draftBoardTiers, tierRangeLabel, tierScore, TIER_STEP,
  type DraftBoardProspect,
} from "../../lib/helpers/draftBoard";
import {
  pickValueCurve, pricedPlaces, leagueBoardRows, leaguePlaceTitle, rateText, shiftsText,
  type LeaguePlace, type PickCurve, type ScoreRate,
} from "../../lib/helpers/leagueBoard";
import { LINE_POSITIONS, uncountedScoringKeys } from "../../lib/helpers/nflSeasonLines";
import type { LeagueFormat } from "../../lib/helpers/leagueFormat";
import type { LeagueValue } from "../../lib/helpers/positionalValue";
import { useLeaguePositionalValues } from "../../hooks/useLeaguePositionalValues";
import type { BoardScores, SleeperLeague, SleeperNFLState } from "../../lib/types";
import Segmented, { SEARCH_CLASS } from "../ui/Segmented";
import { buttonClass } from "../ui/Button";
import { useBoardRookieRows } from "../../hooks/useRookieProjections";
import { nextSeasonSummary, type NextSeasonRow } from "../../lib/projections/outlook";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import { usePlayers } from "../../lib/PlayersContext";
import { useChartRead } from "../../hooks/useChartRead";
import RolePositionChip from "../DataHub/RolePositionChip";

const log = logger("components/draftHub/RookieBigBoard");

// The rookie board for the class the Draft Hub is on (useDraftBoardClass):
// the user's Scouting prospects in the Big Board's OVR order, with the scores
// that board saved (lib/helpers/draftBoard.ts). Tiers fill themselves from
// those scores in 0.25 brackets (draftBoardTiers). Notes are the one thing
// edited here, keyed by prospect id on the user's rookie_board_tiers row for
// the class year.
//
// The league picker (stage 2 of the 2026-11-27 plan) re-sorts the board for
// one league: each position's multiplier (League Formats) becomes a shift in
// the score OVR follows (Dynasty until the NFL draft is over, Dynasty+ after),
// priced by the user's Pick Values, and the board sorts by score + shift
// (lib/helpers/leagueBoard.ts). Same-position order and tiers never change;
// the unranked stay below; Save Board still saves the OVR order.

// How long typing must pause before a note saves to the account.
const NOTE_SYNC_DELAY_MS = 800;
const SAMPLE_UNIT: Record<string, string> = { QB: "throws", RB: "runs", WR: "routes", TE: "routes" };

// One grid for the header and every row, so the columns line up:
// OVR · sample dot · player · Dyn · Dyn+ · FC · Proj · tier · note. A league's
// order adds his move from OVR after the place (# · ± · sample dot · …); on a
// phone the move sits under the place instead, and Proj (the rookie model's
// year-1 points, prediction model stage 16) under the name, so the name keeps
// its width. A phone shows place · dot · player · Dyn · tier · note: Dyn+ and
// Market only from sm up (the user, 12/04: rank, name, position and tier come
// first; the eight phone columns left the name a few pixels).
const GRID =
  "grid grid-cols-[2rem_0.75rem_minmax(0,1fr)_2.75rem_2.25rem_2rem] " +
  "sm:grid-cols-[3.5rem_2.5rem_minmax(0,1fr)_5.5rem_6.5rem_5.5rem_4.5rem_4rem_3rem] gap-x-2 items-center";
const LEAGUE_GRID =
  "grid grid-cols-[2rem_0.75rem_minmax(0,1fr)_2.75rem_2.25rem_2rem] " +
  "sm:grid-cols-[3.5rem_2.75rem_2.5rem_minmax(0,1fr)_5.5rem_6.5rem_5.5rem_4.5rem_4rem_3rem] gap-x-2 items-center";
/** A band across the board: a tier's name and range, or where the unranked begin. */
const BAND = "flex h-[34px] items-center border-b border-line bg-ground px-4 text-[12px] font-semibold uppercase tracking-[.08em]";

const signed = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;

const OVR_TOOLTIP = "OVR: your Scouting Big Board's overall rank for the class. Change it there. Unranked prospects sit below, by Dynasty Score.";
const DYN_TOOLTIP = "Dynasty Score as of your last Scouting Big Board visit (live, without traits, at the sliders' weights then).";
const PLUS_TOOLTIP = "Dynasty Score Plus: Dynasty plus draft capital, less a share of the gap between the two (the Big Board's Gap slider), so a player ranks high only when tape and draft agree. Shows once the NFL draft round is set on the Scouting Big Board; before that, projected (P) from the consensus big board uploaded there.";
const FC_TOOLTIP = "FantasyCalc Superflex dynasty value, matched by name to FantasyCalc's rookies of this class. Blank until FantasyCalc lists him.";
const NO_SCORES = "No saved scores yet: open Scouting → Big Board to save them";
const PROJ_TOOLTIP = "The projection model's rookie season: points a game he plays × expected games, from his draft pick and the room he joins (before the draft: his place on the consensus big board, no team). Display only: it never moves the board. Hover a row's for the range, hit chance and years 2–3.";

/** A row's Proj hover: the line, its range, the hit chance, years 2–3 and where the pick comes from. */
function projTitle(row: NextSeasonRow, scoring: Record<string, number>, scoringName: string): string {
  const s = nextSeasonSummary(row, scoring);
  const r = row.rookie;
  if (!r) return "";
  const later = r.later.map((l, i) => `year ${i + 2}: ${(s.ppg * l.mult).toFixed(1)} × ${l.games.toFixed(1)} games`).join(", ");
  return `Rookie season (${scoringName}): ${s.ppg.toFixed(1)} points a game × ${s.games.toFixed(1)} games = ${s.total.toFixed(0)}. ` +
    `Range ${(s.ppg * r.range[0]).toFixed(1)}–${(s.ppg * r.range[2]).toFixed(1)} a game. Hit chance ${(100 * r.hit).toFixed(0)}% (a top-${r.hitCut} ${row.pos} season within three years). ` +
    `${later}. ${row.why[0]}${row.team ? `, ${row.team}` : ""}.`;
}

const NO_PROSPECTS: DraftBoardProspect[] = [];

interface LoadedBoard {
  /** The load this answers (user, class, reload count). */
  key: string;
  year: number;
  error: boolean;
  rows: DraftBoardProspect[];
  notes: Record<string, string>;
}

interface PendingNotes {
  year: number;
  notes: Record<string, string>;
  timer: ReturnType<typeof setTimeout> | null;
}

interface RookieBigBoardProps {
  nflState: SleeperNFLState | null;
  draftedPlayerIds: Set<string>;
  rookieSearch: string;
  setRookieSearch: (s: string) => void;
  onOpenScouting: () => void;
  /** Opens a prospect's page in Scouting (his name on the board). */
  onOpenProspect?: (prospectId: string) => void;
  /** The user's leagues, for the league picker. */
  leagues: readonly SleeperLeague[];
  /** The league whose order the board shows; null = OVR (the usual format). Kept by the Draft Hub across its tabs. */
  leagueViewId: string | null;
  setLeagueViewId: (id: string | null) => void;
}

const multText = (pos: string, m: number | null) => `${pos} ×${m == null ? "1.00" : m.toFixed(2)}`;

/** What the picked league's order rests on, or why the board is still in OVR order. */
function LeagueViewNote({
  format, value, curve, rate, scoreName, seasons, error, onRetry, takenFrom,
}: {
  format: LeagueFormat;
  value: LeagueValue | null;
  curve: PickCurve | null;
  /** What a point of the score is worth on the user's Pick Values; null when too few places are scored to read it. */
  rate: ScoreRate | null;
  /** The score the order reads: Dynasty, or Dynasty+ once the NFL draft is over. */
  scoreName: string;
  seasons: number[];
  error: string | null;
  onRetry: () => void;
  /** The league the TAKEN marks come from, when it isn't the one picked here. */
  takenFrom: string | null;
}) {
  const span = seasons.length ? `${seasons[0]}–${seasons[seasons.length - 1]}` : "";
  let body: ReactNode;
  if (error) {
    body = (
      <span className="text-rose-300">
        {error} The board stays in OVR order.{" "}
        <button onClick={onRetry} className="ml-1 rounded bg-slate-800 px-2 py-0.5 text-slate-200 hover:bg-slate-700">Retry</button>
      </span>
    );
  } else if (!value) {
    body = <>Reading the {span} NFL seasons for {format.name}&apos;s numbers… the board stays in OVR order until then.</>;
  } else if (!curve) {
    body = <>No pick values for this class yet (Draft Hub → Pick Values), so the board stays in OVR order.</>;
  } else if (!rate) {
    body = (
      <>
        Too few of your top {pricedPlaces(curve)} have a {scoreName} score to read what a point of it is worth on your {curve.year}{" "}
        Pick Values, so the board stays in OVR order.
      </>
    );
  } else {
    const uncounted = uncountedScoringKeys(format.scoring).length;
    body = (
      <>
        <span className="font-semibold text-slate-300">
          {LINE_POSITIONS.map((pos) => multText(pos, value.mult[pos])).join(" · ")}
        </span>{" "}
        against your usual format (League Formats shows why{uncounted > 0 ? `; ${uncounted} of this league's rules aren't counted` : ""}).
        {" "}{rateText(rate, scoreName, curve.year)}, so in {scoreName} those are{" "}
        <span className="font-semibold text-slate-300">{shiftsText(LINE_POSITIONS, value.mult, rate)}</span>, and the board sorts by{" "}
        {scoreName} plus that: a small gap gets crossed, a tier break holds. A position keeps its own order, tiers stay your usual
        ones (no dividers here), and the unranked stay below. Hover ± for the math.
        {takenFrom && <> TAKEN marks are from {takenFrom}&apos;s draft (the league picked at the top of the app).</>}
      </>
    );
  }
  return <p className="text-[13px] leading-relaxed text-ink-3">{body}</p>;
}

/** A row's place in the league's order and its move from OVR: two cells from sm up, one on a phone (the move under the place). */
function LeaguePlaceCells({ lp, title }: { lp: LeaguePlace | undefined; title: string | undefined }) {
  if (!lp) {
    return (
      <>
        <span className="text-center text-ink-3">—</span>
        <span aria-hidden="true" className="hidden sm:block" />
      </>
    );
  }
  const d = lp.ovr - lp.place;
  const label = d > 0 ? `Up ${d} from OVR ${lp.ovr}` : d < 0 ? `Down ${-d} from OVR ${lp.ovr}` : `Same as OVR ${lp.ovr}`;
  const tone = d > 0 ? "text-teal-300" : d < 0 ? "text-rose-300" : "text-slate-600";
  const mark = d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : "·";
  return (
    <>
      <span className="text-center font-display text-[18px] font-semibold leading-tight tabular-nums text-ink">
        {lp.place}
        <span title={title} aria-label={label} className={`sm:hidden block text-[12px] font-semibold font-sans ${tone}`}>{mark}</span>
      </span>
      <span title={title} aria-label={label} className={`hidden sm:block text-center text-[12px] font-semibold tabular-nums ${tone}`}>
        {mark}
      </span>
    </>
  );
}

function sampleDot(pos: string, s: BoardScores["sample"] | undefined) {
  const t = s && SAMPLE_TIERS.find((x) => x.tier === s.tier);
  if (!s || !t) return <span aria-hidden="true" />;
  const how = s.tier === "full" ? "full" : `${Math.floor(s.share * 100)}% of full`;
  const count = s.n == null ? "under the sample floor" : `${s.n} ${SAMPLE_UNIT[pos] ?? "plays"} charted`;
  return (
    <span
      role="img"
      aria-label={`Sample: ${t.label}`}
      title={`Sample ${how}: ${count}`}
      className={`justify-self-center inline-block w-2.5 h-2.5 rounded-full ${t.dot}`}
    />
  );
}

function scoreCell(v: number | null | undefined, title: string, projected: "P" | "NC" | null = null, strong = false, cls = "") {
  if (v == null) return <span className={`text-right text-ink-3 ${cls}`} title={title}>—</span>;
  return (
    <span className={`text-right tabular-nums ${strong ? "font-semibold text-ink" : "text-ink-2"} ${cls}`} title={title}>
      {signed(v)}
      {/* Projected from the consensus big board (Scouting Big Board → Consensus board): his rank (P), or undrafted, left off it (NC). */}
      {projected === "P" && <sup className="ml-0.5 text-[12px] text-ink-3" aria-label="projected">P</sup>}
      {projected === "NC" && <sup className="ml-0.5 text-[12px] text-ink-3" aria-label="projected undrafted, not on the consensus board">NC</sup>}
    </span>
  );
}

export default function RookieBigBoard({
  nflState, draftedPlayerIds, rookieSearch, setRookieSearch, onOpenScouting, onOpenProspect,
  leagues, leagueViewId, setLeagueViewId,
}: RookieBigBoardProps) {
  const { supabaseUser } = useAuth();
  const { selectedLeague } = useLeague();
  const { pickFcValues, rawFcValues, leagueAdjustedFcValues } = useValues();
  const players = usePlayers();
  const userId = supabaseUser?.id ?? null;
  const { classYear, ready } = useDraftBoardClass(nflState);

  const [posFilter, setPosFilter]           = useState<string | null>(null);
  // The legends and how fresh the scores are, behind the toolbar's Key (site revamp R18).
  const [keyOpen, setKeyOpen] = useState(false);
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);
  const [reloads, setReloads]               = useState(0);
  const [saveFailed, setSaveFailed]         = useState(false);

  const [showSaveModal, setShowSaveModal] = useState(false);
  const [snapshotName, setSnapshotName]   = useState("");
  const [saving, setSaving]               = useState(false);
  const [saveSuccess, setSaveSuccess]     = useState(false);
  const [snapshotError, setSnapshotError] = useState(false);

  // ── Load ────────────────────────────────────────────────────
  // The class's prospects and the year's notes, fresh on every
  // visit (this mounts each time the board is opened). Waits for the class
  // to settle, so it doesn't load one class and then the other.
  const loadKey = userId && ready ? `${userId}|${classYear}|${reloads}` : null;
  const [loaded, setLoaded] = useState<LoadedBoard | null>(null);
  useEffect(() => {
    if (!loadKey || !userId) return;
    let cancelled = false;
    const year = classYear;
    const fail = (err: string) => {
      if (cancelled) return;
      log.error("draft board load failed", { err });
      setLoaded({ key: loadKey, year, error: true, rows: [], notes: {} });
    };
    Promise.all([
      supabase
        .from("prospects")
        .select(DRAFT_BOARD_COLUMNS)
        .eq("user_id", userId)
        .eq("draft_class_year", year)
        .in("position", [...DRAFT_BOARD_POSITIONS]),
      supabase
        .from("rookie_board_tiers")
        .select("notes")
        .eq("user_id", userId)
        .eq("year", String(year))
        .maybeSingle(),
    ]).then(([prospects, saved]) => {
      if (cancelled) return;
      const err = prospects.error ?? saved.error;
      if (err) { fail(err.message); return; }
      setLoaded({
        key: loadKey,
        year,
        error: false,
        rows: sortDraftBoard((prospects.data ?? []) as DraftBoardProspect[]),
        notes: readNotes(saved.data?.notes),
      });
    }, (e: unknown) => fail(String(e)));
    return () => { cancelled = true; };
  }, [loadKey, userId, classYear]);
  const board = loaded && loaded.key === loadKey ? loaded : null;
  const rows = board?.rows;
  // D7c: a drafted receiver at X / Z / Slot on his depth chart whose college role fit there is under the line. The
  // chart is read only once a WR of the class has a team, a Sleeper link and saved role fits.
  const anyRoleRead = useMemo(() => (rows ?? []).some((p) => p.position === "WR" && p.draft_team && p.sleeper_id && p.board_scores?.roles), [rows]);
  const chartRead = useChartRead(players, rawFcValues && Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues, anyRoleRead);

  // ── FantasyCalc (the shared store; no extra request when it's warm) ──
  const [fcRaw, setFcRaw] = useState<unknown[]>([]);
  useEffect(() => {
    let cancelled = false;
    getFcValuesRaw(2, true).then(
      (data) => { if (!cancelled) setFcRaw(data); },
      (e: unknown) => log.warn("FantasyCalc values unavailable", { err: String(e) }),
    );
    return () => { cancelled = true; };
  }, []);
  const fcMap = useMemo(() => fcClassValues(fcRaw, classYear), [fcRaw, classYear]);
  const fcBySleeper = useMemo(() => fcSleeperValues(fcRaw), [fcRaw]);
  // By his Sleeper id once linked (migration 110), else by name in the class.
  const fcById = useMemo(() => {
    const out = new Map<string, number>();
    for (const p of rows ?? []) out.set(p.id, boardFcValue(p, fcMap, fcBySleeper));
    return out;
  }, [rows, fcMap, fcBySleeper]);
  // Prediction model stage 16: each prospect's rookie season (display only).
  const rookieRows = useBoardRookieRows(rows ?? NO_PROSPECTS, board?.year ?? null, !!board);

  // ── Saves ───────────────────────────────────────────────────
  // Notes ride the user's rookie_board_tiers row for the year; the upsert
  // leaves the row's old hand-picked `tiers` column alone. One write at a
  // time, so an older map can't land after a newer one.
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  const saveYearRow = useCallback((year: number, patch: { notes: Record<string, string> }) => {
    if (!userId) return;
    const row = { user_id: userId, year: String(year), ...patch, updated_at: new Date().toISOString() };
    writeChainRef.current = writeChainRef.current
      .then(() => supabase.from("rookie_board_tiers").upsert(row, { onConflict: "user_id,year" }))
      .then(
        ({ error }) => {
          if (error) log.error("draft board save failed", { err: error.message });
          setSaveFailed(!!error);
        },
        (e: unknown) => {
          log.error("draft board save failed", { err: String(e) });
          setSaveFailed(true);
        },
      );
  }, [userId]);

  // Typing saves once it pauses; leaving the board saves anything waiting.
  const pendingNotesRef = useRef<PendingNotes | null>(null);
  const flushNotes = useCallback(() => {
    const pending = pendingNotesRef.current;
    if (!pending) return;
    if (pending.timer) clearTimeout(pending.timer);
    pendingNotesRef.current = null;
    saveYearRow(pending.year, { notes: readNotes(pending.notes) });
  }, [saveYearRow]);
  useEffect(() => () => flushNotes(), [flushNotes]);

  const saveNote = (id: string, text: string) => {
    if (!board) return;
    const next = { ...board.notes, [id]: text };
    setLoaded((prev) => (prev && prev.key === board.key ? { ...prev, notes: next } : prev));
    if (pendingNotesRef.current && pendingNotesRef.current.year !== board.year) flushNotes();
    const pending = pendingNotesRef.current;
    if (pending?.timer) clearTimeout(pending.timer);
    pendingNotesRef.current = { year: board.year, notes: next, timer: setTimeout(flushNotes, NOTE_SYNC_DELAY_MS) };
  };

  async function saveSnapshot() {
    if (!userId || !board || !snapshotName.trim()) return;
    setSaving(true);
    setSnapshotError(false);
    const snapshotData = draftBoardSnapshotRows(board.rows, tiers, (p) => fcById.get(p.id) ?? 0);
    try {
      const { error } = await supabase
        .from("big_board_snapshots")
        .upsert(
          { user_id: userId, name: snapshotName.trim(), snapshot_data: snapshotData, saved_at: new Date().toISOString() },
          { onConflict: "user_id,name" }
        );
      if (error) throw new Error(error.message);
      setSaveSuccess(true);
      setTimeout(() => { setSaveSuccess(false); setShowSaveModal(false); setSnapshotName(""); }, 1000);
    } catch (e: unknown) {
      log.error("snapshot save failed", { err: e instanceof Error ? e.message : String(e) });
      setSnapshotError(true);
    } finally {
      setSaving(false);
    }
  }

  // ── A league's order (the league picker) ───────────────────
  // The seasons load only once a league is picked.
  const pv = useLeaguePositionalValues(leagues, leagueViewId != null);
  const viewFormat = leagueViewId != null ? pv.formats.find((f) => f.leagueId === leagueViewId) ?? null : null;
  const viewValue = viewFormat ? pv.values?.byLeague.get(viewFormat.leagueId) ?? null : null;
  const boardClass = board?.year;
  const curve = useMemo(() => (boardClass != null ? pickValueCurve(pickFcValues, boardClass) : null), [pickFcValues, boardClass]);
  // The score the tiers and a league's order read: Dynasty until the class's NFL draft is over
  // (draft Saturday, 6:00 pm Central), Dynasty+ from then (nflDraftOver).
  const plus = useMemo(() => boardClass != null && nflDraftOver(boardClass, new Date()), [boardClass]);
  const scoreName = plus ? "Dynasty+" : "Dynasty";
  const leagueView = useMemo(
    () => (rows && viewValue && curve
      ? leagueBoardRows(rows, (p) => tierScore(p, plus), viewValue.mult, curve)
      : null),
    [rows, viewValue, curve, plus],
  );
  const ordered = leagueView?.rows ?? rows;

  // ── What shows ──────────────────────────────────────────────
  const visible = useMemo(() => {
    const q = rookieSearch.trim().toLowerCase();
    return (ordered ?? []).filter((p) =>
      (!posFilter || p.position === posFilter) &&
      (!q || p.name.toLowerCase().includes(q) || (p.school ?? "").toLowerCase().includes(q)));
  }, [ordered, rookieSearch, posFilter]);

  const ranked = useMemo(() => (rows ?? []).filter((p) => p.overall_rank != null).length, [rows]);
  const savedAt = useMemo(() => latestScoresSavedAt(rows ?? []), [rows]);
  const unscored = useMemo(() => (rows ?? []).filter((p) => !p.board_scores).length, [rows]);

  // Tiers off the same score (draftBoardTiers).
  const tiers = useMemo(() => draftBoardTiers(rows ?? [], plus), [rows, plus]);

  if (!supabaseUser) {
    return (
      <div className="text-slate-500 text-center py-16 text-sm">
        Sign in to see your draft board. It lists your Scouting prospects in your Big Board&apos;s order.
      </div>
    );
  }

  if (!board) {
    return <div className="text-slate-500 text-center py-16 text-sm">Loading your draft board…</div>;
  }

  if (board.error) {
    return (
      <div className="text-center py-16">
        <p className="text-slate-400 text-sm">Couldn&apos;t load your {board.year} draft board.</p>
        <button
          onClick={() => setReloads((n) => n + 1)}
          className={`mt-3 ${buttonClass("secondary")}`}
        >
          Try again
        </button>
      </div>
    );
  }

  if (board.rows.length === 0) {
    return (
      <div className="text-center py-16 max-w-md mx-auto px-4">
        <p className="text-slate-300 text-sm font-medium">No {board.year} prospects yet.</p>
        <p className="text-slate-500 text-xs mt-2">
          The draft board lists your Scouting prospects in the {board.year} class, in your Big Board&apos;s OVR
          order. Add them in Scouting, then rank them on the Big Board.
        </p>
        <button
          onClick={onOpenScouting}
          className={`mt-4 ${buttonClass("primary")}`}
        >
          Open Scouting
        </button>
      </div>
    );
  }

  const searching = !!rookieSearch.trim();
  const grid = leagueView ? LEAGUE_GRID : GRID;
  // Proj is scored with the picked league's rules (the app's default without one).
  const projScoring = leagueView && viewFormat ? viewFormat.scoring : DEFAULT_SCORING;
  const projScoringName = leagueView && viewFormat ? viewFormat.name : "PPR, TE +0.5";
  const noteProspect = expandedNoteId ? board.rows.find((p) => p.id === expandedNoteId) : undefined;

  return (
    <div>

      {/* Save Board modal */}
      {showSaveModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => { if (!saving) setShowSaveModal(false); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-board-title"
            tabIndex={-1}
            onKeyDown={(e) => { if (e.key === "Escape" && !saving) setShowSaveModal(false); }}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-5 w-full max-w-sm mx-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="save-board-title" className="text-white font-semibold text-sm mb-1">Save Big Board Snapshot</h2>
            <p className="text-slate-500 text-xs mb-4">
              Give this snapshot a name. Saving with the same name overwrites the previous version.
              {leagueView && viewFormat && ` It saves your OVR order, not ${viewFormat.name}'s.`}
            </p>
            <input
              autoFocus
              type="text"
              placeholder={`e.g. ${board.year} Pre-Draft`}
              value={snapshotName}
              onChange={(e) => setSnapshotName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") saveSnapshot(); }}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white text-sm placeholder-slate-500 focus:outline-none focus:border-indigo-500 mb-4"
            />
            {snapshotError && <p role="alert" className="text-red-400 text-xs -mt-2 mb-3">Couldn&apos;t save the snapshot. Try again.</p>}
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

      {/* Note popup */}
      {noteProspect && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => setExpandedNoteId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="note-popup-title"
            tabIndex={-1}
            onKeyDown={(e) => { if (e.key === "Escape") setExpandedNoteId(null); }}
            className="bg-slate-900 border border-slate-700 rounded-2xl p-5 w-full max-w-md mx-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div>
                <div id="note-popup-title" className="text-sm font-semibold text-white">{noteProspect.name}</div>
                <div className="text-xs text-slate-500">{noteProspect.position}{noteProspect.school ? ` · ${noteProspect.school}` : ""}</div>
              </div>
              <button aria-label="Close note editor" onClick={() => setExpandedNoteId(null)} className="text-slate-500 hover:text-white text-lg leading-none">✕</button>
            </div>
            <textarea
              autoFocus
              aria-label={`Note on ${noteProspect.name}`}
              value={board.notes[noteProspect.id] || ""}
              onChange={(e) => saveNote(noteProspect.id, e.target.value)}
              placeholder="Scouting notes, injury flags, scheme fit..."
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2.5 text-sm text-white resize-none focus:outline-none focus:border-blue-500 placeholder:text-slate-600"
              rows={5}
            />
            <div className="flex justify-end mt-3">
              <button
                onClick={() => setExpandedNoteId(null)}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-lg transition"
              >Done</button>
            </div>
          </div>
        </div>
      )}

      {/* The class, and saving the board as it stands */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="min-w-0">
          <h2 className="font-display text-[30px] font-bold uppercase leading-none tracking-[.02em] text-ink">{board.year} rookie class</h2>
          <p className="mt-2 text-[13px] text-ink-3">
            {ranked} ranked · {board.rows.length - ranked} unranked · {leagueView && viewFormat
              ? `${viewFormat.name}'s order: ${scoreName} + positional value`
              : "order from Scouting → Big Board (OVR)"}
          </p>
        </div>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => { setSnapshotError(false); setShowSaveModal(true); }}
          className={buttonClass("secondary")}
        >
          Save a snapshot
        </button>
      </div>

      {/* One card: the toolbar, what Key opens, then the board (site revamp R18, the mock-up the user approved). */}
      <section aria-label={`${board.year} Rookie Big Board`} className="mt-4 rounded-[14px] border border-line bg-card">
        <div className="flex flex-wrap items-center gap-2.5 px-4 py-3.5">
          <Segmented
            label="Position"
            value={posFilter ?? "all"}
            onChange={(pos) => setPosFilter(pos === "all" ? null : pos)}
            options={[{ id: "all", label: "All" }, ...DRAFT_BOARD_POSITIONS.map((pos) => ({ id: pos as string, label: pos as string }))]}
          />
          {/* The league picker: OVR (the usual format), or one league's order. */}
          <label htmlFor="rookie-board-league" className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">Order for</label>
          <select
            id="rookie-board-league"
            value={viewFormat ? viewFormat.leagueId : ""}
            onChange={(e) => setLeagueViewId(e.target.value || null)}
            className="h-11 min-w-0 max-w-full rounded-[9px] border border-line-strong bg-ground px-3 text-[13px] text-ink focus:border-ink-3 focus:outline-none sm:h-8"
          >
            <option value="">Your usual format (OVR)</option>
            {pv.dynasty.map((f) => (
              <option key={f.leagueId} value={f.leagueId}>{f.name}</option>
            ))}
          </select>
          <input
            type="text"
            aria-label="Search prospects"
            placeholder="Name or school"
            value={rookieSearch}
            onChange={(e) => setRookieSearch(e.target.value)}
            className={`${SEARCH_CLASS} w-48`}
          />
          {searching && <span className="text-[12px] text-ink-3">Tier bands hidden while searching</span>}
          <span className="flex-1" />
          {unscored > 0 && (
            <button type="button" onClick={onOpenScouting} className="text-[13px] font-semibold text-gold hover:underline"
              title="Scores are saved when you open Scouting → Big Board">
              {unscored} without scores
            </button>
          )}
          <button type="button" aria-expanded={keyOpen} onClick={() => setKeyOpen((o) => !o)} className={`${buttonClass("secondary")} ${keyOpen ? "bg-selected" : ""}`}>Key</button>
        </div>

        {keyOpen && (
          <div className="grid gap-x-8 gap-y-4 border-t border-line px-4 py-4 text-[13px] text-ink-2 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]">
            <div>
              <h3 className="text-[14px] font-semibold text-ink">Smp: how much of him is charted</h3>
              <ul aria-label="Sample charted" className="mt-2 space-y-1.5">
                {SAMPLE_TIERS.map((t) => (
                  <li key={t.tier} className="flex items-center gap-2 whitespace-nowrap">
                    <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${t.dot}`} />
                    {t.label}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-[14px] font-semibold text-ink">Scores and tiers</h3>
              <p className="mt-2 leading-relaxed text-ink-3">
                {savedAt
                  ? `Scores from your last Big Board visit, ${new Date(savedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`
                  : "No saved scores yet."}
                {unscored > 0 && ` ${unscored} without scores: open Scouting → Big Board to save them.`}
                {` Tiers step down ${TIER_STEP.toFixed(2)} of ${scoreName} from the top score; an empty step skips its tier.`}
              </p>
              <p className="mt-2 leading-relaxed text-ink-3">
                Dynasty+ P = projected from the consensus big board. NC = not on it, read as undrafted. Market = FantasyCalc&apos;s
                Superflex value, blank until it lists him. Proj = the rookie model&apos;s first season.
              </p>
            </div>
          </div>
        )}

        {viewFormat && (
          <div className="border-t border-line px-4 py-3">
            <LeagueViewNote
              format={viewFormat}
              value={viewValue}
              curve={curve}
              rate={leagueView?.rate ?? null}
              scoreName={scoreName}
              seasons={pv.seasons}
              error={pv.error}
              onRetry={pv.retry}
              takenFrom={selectedLeague && selectedLeague.league_id !== viewFormat.leagueId ? selectedLeague.name : null}
            />
          </div>
        )}

        {saveFailed && (
          <p role="alert" className="border-t border-line px-4 py-2.5 text-[13px] text-bad">
            Couldn&apos;t save your last note change. It&apos;ll try again with your next edit.
          </p>
        )}

        {/* Column headers */}
        <div className={`${grid} h-[42px] border-y border-line px-3 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3 sm:px-4`}>
          {leagueView && viewFormat ? (
            <>
              <span className="text-center" title={`Place in ${viewFormat.name}'s order: OVR re-sorted by your pick values × positional value.`}>#</span>
              <span className="hidden text-center sm:block" title="Spots up (▲) or down (▼) from OVR. Hover a row's for the math.">±</span>
            </>
          ) : (
            <span className="text-center" title={OVR_TOOLTIP}>OVR</span>
          )}
          <span className="text-center" title="Sample: how much of a full sample is charted">
            <span className="hidden sm:inline">Smp</span>
          </span>
          <span>Player</span>
          <span className="text-right" title={DYN_TOOLTIP}><span className="sm:hidden">Dyn</span><span className="hidden sm:inline">Dynasty</span></span>
          <span className="hidden text-right sm:block" title={PLUS_TOOLTIP}>Dynasty+</span>
          <span className="hidden text-right sm:block" title={FC_TOOLTIP}>Market</span>
          <span className="hidden text-right sm:block" title={PROJ_TOOLTIP}>Proj</span>
          <span className="text-center" title={`Tier: ${TIER_STEP.toFixed(2)} brackets of ${scoreName}, T1 holding the class's top score. Filled automatically.`}>Tier</span>
          <span className="text-center"><span className="hidden sm:inline">Note</span></span>
        </div>

        {visible.length === 0 && (
          <p className="px-4 py-10 text-center text-[14px] text-ink-3">No prospects match.</p>
        )}

        {visible.map((p, i) => {
          const prev = i > 0 ? visible[i - 1] : null;
          const myTier = tiers.get(p.id);
          const unrankedStart = p.overall_rank == null && (!prev || prev.overall_rank != null);
          // A band wherever the tier changes, and above the first row when it has one (OVR order only:
          // a league's order runs across tiers).
          const showTierDivider = !searching && !leagueView && (prev ? myTier?.tier !== tiers.get(prev.id)?.tier : !!myTier);
          const lp = leagueView?.places.get(p);
          const hasNote = !!(board.notes[p.id] || "").trim();
          const fc = fcById.get(p.id) ?? 0;
          const nfl = nflDraftLabel(p);
          const taken = boardProspectTaken(p, draftedPlayerIds);
          const s = p.board_scores;
          const proj = rookieRows.get(p.id);
          const projTotal = proj ? nextSeasonSummary(proj, projScoring).total : null;
          const projHover = proj ? projTitle(proj, projScoring, projScoringName) : PROJ_TOOLTIP;
          const dynTitle = !s ? NO_SCORES
            : s.dynasty == null ? "Needs an AE Score first (chart more of him in Scouting)"
            : `${DYN_TOOLTIP} Age ×${s.weights.age}, size ×${s.weights.size}.`;
          // The tape-vs-draft dock the saved Dynasty+ was taken with (absent on rows saved before 2026-12-07: no dock).
          const gapNote = s?.weights.gap ? ` ${Math.round(s.weights.gap * 100)}% of the gap between his Dynasty Score and that capital is off (Gap slider).` : "";
          const plusTitle = !s ? NO_SCORES
            : s.plus == null ? (s.dynasty == null ? "Needs an AE Score first" : "Shows once the NFL draft round is set, or once his class's consensus big board is uploaded on the Scouting Big Board")
            : s.plus_projected && s.plus_nc
              ? `Projected Dynasty Score Plus as of your last Big Board visit: not on the consensus big board, so read as going undrafted (draft capital −1 ×${s.weights.draft}).${gapNote} His real pick replaces it.`
            : s.plus_projected
              ? `Projected Dynasty Score Plus as of your last Big Board visit: draft capital ×${s.weights.draft} read from his consensus big board rank (the picks within 25% of it averaged), capital only.${gapNote} His real pick replaces it.`
              : `Dynasty Score Plus as of your last Big Board visit. Draft capital ×${s.weights.draft}.${gapNote}`;

          return (
            <div key={p.id}>
              {unrankedStart && (
                <div className={BAND}>
                  <span className="text-ink">Unranked · by Dynasty Score</span>
                </div>
              )}
              {showTierDivider && myTier && (
                <div className={BAND}>
                  <span className="text-ink">
                    Tier {myTier.tier} <span className="font-semibold normal-case tracking-normal text-ink-3 tabular-nums">· {tierRangeLabel(myTier)}</span>
                  </span>
                </div>
              )}

              <div className={`${grid} min-h-[50px] border-b border-line px-3 py-1.5 text-[13px] hover:bg-raised sm:px-4${taken ? " opacity-40" : ""}`}>
                {leagueView && viewFormat ? (
                  <LeaguePlaceCells lp={lp} title={lp ? leaguePlaceTitle(lp, p.position, scoreName, viewFormat.name) : undefined} />
                ) : (
                  <span className={`text-center font-display text-[18px] font-semibold leading-none tabular-nums ${p.overall_rank != null ? "text-ink" : "text-ink-3"}`}>{p.overall_rank ?? "—"}</span>
                )}
                {sampleDot(p.position, s?.sample)}
                {/* His name opens his page in Scouting; the position and school (his NFL team once drafted) sit under it. */}
                <div className="min-w-0">
                  {onOpenProspect ? (
                    <button type="button" data-prospect-name onClick={() => onOpenProspect(p.id)} title={`Open ${p.name}'s page in Scouting`}
                      className="block max-w-full truncate text-left text-[14px] font-semibold text-ink underline-offset-2 hover:underline focus-visible:underline">
                      {p.name}
                    </button>
                  ) : (
                    <span data-prospect-name className="block truncate text-[14px] font-semibold text-ink">{p.name}</span>
                  )}
                  <div className="truncate text-[12px] text-ink-3">
                    {p.position} · {nfl ? <span className="text-ink-2">{nfl}</span> : (p.school || "—")}
                    {taken && <span className="ml-1.5 font-bold text-ink-2">TAKEN</span>}
                    {(() => {
                      // His place counts only in a room he set on his chart (a Sleeper-order room isn't his call).
                      const place = p.position === "WR" && p.sleeper_id ? chartRead?.places.get(p.sleeper_id) : undefined;
                      if (!place?.set || !p.board_scores?.roles) return null;
                      return (
                        <span className="ml-1.5">
                          <RolePositionChip place={place.label}
                            reads={{ prospectId: p.id, name: p.name, classYear: p.draft_class_year ?? classYear, roles: p.board_scores.roles, savedAt: p.board_scores.saved_at ?? null }} />
                        </span>
                      );
                    })()}
                    {projTotal != null && <span className="ml-1.5 tabular-nums sm:hidden" title={projHover}>proj {projTotal.toFixed(0)}</span>}
                  </div>
                </div>
                {scoreCell(s?.dynasty, dynTitle, null, true)}
                {scoreCell(s?.plus, plusTitle, s?.plus_projected ? (s.plus_nc ? "NC" : "P") : null, false, "hidden sm:block")}
                <span className="hidden text-right tabular-nums text-ink-2 sm:block" title={FC_TOOLTIP}>
                  {fc > 0 ? fc.toLocaleString() : <span className="text-ink-3">—</span>}
                </span>
                <span data-col="proj" className="hidden text-right tabular-nums text-ink-2 sm:block" title={projHover}>
                  {projTotal != null ? projTotal.toFixed(0) : <span className="text-ink-3">—</span>}
                </span>
                <span
                  title={myTier
                    ? `Tier ${myTier.tier}: ${scoreName} ${tierRangeLabel(myTier)}`
                    : plus ? "No tier: Dynasty+ shows once his NFL draft round is set on the Scouting Big Board"
                    : "No tier: no Dynasty Score yet"}
                  className={`justify-self-center rounded-md border px-1.5 py-0.5 text-center text-[12px] font-semibold tabular-nums ${
                    myTier ? "border-line-strong text-ink-2" : "border-transparent text-ink-3"
                  }`}
                >
                  {myTier ? `T${myTier.tier}` : "—"}
                </span>
                <button
                  type="button"
                  onClick={() => setExpandedNoteId(p.id)}
                  aria-label={hasNote ? `Edit note on ${p.name}` : `Add note on ${p.name}`}
                  title={hasNote ? "View/edit note" : "Add note"}
                  className={`grid h-8 w-8 place-items-center justify-self-center rounded-md transition hover:bg-selected ${hasNote ? "text-gold" : "text-ink-3 hover:text-ink-2"}`}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
