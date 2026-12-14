"use client";
// The Big Board's Post-Draft tab, the one place for post-draft inputs: load a
// class's NFL draft results (every pick, CollegeFootballData via POST
// /api/scouting/nfl-draft, cached in cfd_draft_picks by migration 090), review
// what changes for the prospects on the board, and apply it (round, overall
// pick, team); then set each drafted player's Will Play (Post), the role
// bucket he'll play. Dynasty+ counts rookie competition and role standing
// (lib/scouting/landingSpot.ts, roleStanding.ts). Then load every team's room
// from PFF (POST /api/scouting/nfl-rooms: the live depth chart with the prior
// season's grades), save each drafted player's own room on his row
// (prospects.landing_inputs, migration 091), and enter or accept his team
// inputs: vets ahead, QB, offense and path by year 2 (teamLanding.ts).
// Classes from LANDING_FIRST_CLASS only: the 2026 class is left out (the
// user's call).

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "../ui/Button";
import ClassPicker from "./shared/ClassPicker";
import { BLURB, CARD, CARD_PART, FIELD_SM, HEAD_ROW, ROW, SectionCard, SUBTITLE, TABLE, TABLE_BOX, TD, TH, TOOLBAR } from "./shared/look";
import { UNDRAFTED_ROUND, draftRoundLabel, nflDraftSlotLabel } from "../../lib/draftRound";
import { logger } from "../../lib/logger";
import {
  draftChanges, draftSkillPosition, isCompleteDraft,
  type DraftPickRow, type DraftResultUpdate, type NflDraftResponse,
} from "../../lib/nflDraft";
import { draftNameCheck, pairedWithPick, pairWhyText, restUndrafted, type BoardLeftover, type LikelyPair } from "../../lib/scouting/draftNameCheck";
import { LANDING_FIRST_CLASS, type DynastyBreakdown, type DynastyWeights } from "../../lib/scouting/dynastyScore";
import { nflTeamId } from "../../lib/nflDraft";
import type { NflRoomsResponse, RoomPos } from "../../lib/nflRooms";
import { competitionLine, standingPoolText } from "../../lib/scouting/landingSpot";
import { roleInfo, type RoleFit, type RolePos } from "../../lib/scouting/roleFit";
import { poolRankText, rolePlayed, roleStandingText, type RoleStanding } from "../../lib/scouting/roleStanding";
import {
  ONE_STARTER, OFFENSE_LABEL, OFFENSE_LEANS, PATH_CALLS, PATH_LABEL, offenseLine, pathLine, patchedLandingInputs, qbLine, resolveTeamLanding,
  snapPlayerText, suggestedOffense, suggestedPath, suggestedVetsAhead, teamSnapshotFor, vetsAheadLabel, vetsAheadLine, vetsAheadMax,
  type LandingSaved, type TeamLanding, type TeamSnapshot,
} from "../../lib/scouting/teamLanding";
import type { Prospect } from "../../lib/types";
import { chartFor } from "../../lib/depthChartLanding";
import { WillPlayPostSelect } from "./shared/RoleFields";
import { surprisePicks, surpriseWhyText, UDFA_COLUMNS, type SurpriseRow, type UdfaRow } from "../../lib/scouting/surprisePicks";
import { sampleText, type SampleSize } from "../../lib/scouting/sampleSize";
import { ContractOutlookSection } from "./ContractOutlookSection";

const log = logger("PostDraftTab");
const SKILL = new Set(["QB", "RB", "WR", "TE"]);
/** A line in a card's list. */
const LIST_ROW = "border-b border-line last:border-b-0";

interface Props {
  prospects: readonly Prospect[];
  /** Stored picks from LANDING_FIRST_CLASS's draft on. */
  draftPicks: readonly DraftPickRow[];
  dynasty: ReadonlyMap<string, DynastyBreakdown>;
  weights: DynastyWeights;
  roleFits: ReadonlyMap<string, RoleFit>;
  /** Role standing per 2027+ prospect with a role (roleStandings). */
  standings: ReadonlyMap<string, RoleStanding>;
  onReloadDraftPicks?: () => void;
  onApplyDraftResults?: (updates: readonly DraftResultUpdate[]) => Promise<number>;
  onUpdateWillPlayPost?: (id: string, value: string) => Promise<boolean>;
  /** Save prospects' team inputs (whole new values); resolves with how many failed. */
  onSaveLandingInputs?: (updates: readonly { id: string; next: LandingSaved | null }[]) => Promise<number>;
  /** Each prospect's sample (the Big Board's sampleSizes), for the surprise picks' thin check. */
  samples?: ReadonlyMap<string, SampleSize>;
  /** Every play has loaded, so the samples are whole (BigBoard scoresReady). */
  samplesReady?: boolean;
  /** The start of the toolbar: the Big Board's Board / Post-draft switch. */
  toolbarStart?: ReactNode;
}

const slot = (round: number | null, pick: number | null, team: string | null) =>
  nflDraftSlotLabel({ team, round, pick }) ?? "—";

/** A surprise row's slot: the pick, or "Eagles · UDFA (released)". */
const slotText = (r: SurpriseRow) =>
  r.pick ? slot(r.pick.round, r.pick.overall, r.team) : `${r.team ? `${r.team} · ` : ""}UDFA${r.released ? " (released)" : ""}`;

/** What the board side says about a prospect no pick went to. */
function boardNote(b: BoardLeftover, paired: boolean): { text: string; tone: string } | null {
  const marked = b.draft_round === UNDRAFTED_ROUND;
  if (b.signed) {
    const s = b.signed;
    return {
      text: `signed: ${s.team ?? "team unknown"} (UDFA${s.released ? ", released" : ""}${s.byHand ? ", paired by hand" : ""})${marked ? " · marked undrafted" : ""}`,
      tone: "text-ink-2",
    };
  }
  if (paired) return { text: "in a likely pair above", tone: "text-gold" };
  if (marked) return { text: "marked undrafted", tone: "text-ink-3" };
  if (b.draft_round != null) return { text: `${draftRoundLabel(b.draft_round)} round set, but no pick in the draft is his`, tone: "text-gold" };
  return null;
}

const sgn2 = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;
const isRoomPos = (pos: string): pos is RoomPos => pos === "QB" || pos === "RB" || pos === "WR" || pos === "TE";
const dateOf = (iso: string) => iso.slice(0, 10);
const SELECT_CLS = FIELD_SM;

/** A room in a line: "vets ahead 2 (Smith 90.5 (88%), …) · QB Hurts 78.2 · pass-heavy". */
function snapshotSummary(snap: TeamSnapshot, pos: RoomPos, classYear: number): string {
  const ahead = suggestedVetsAhead(snap, pos);
  const parts = [`vets ahead ${vetsAheadLabel(pos, ahead.length)}${ahead.length ? ` (${ahead.map(snapPlayerText).join(", ")})` : ""}`];
  const path = suggestedPath(pos, classYear, snap, ahead);
  if (path.call === "opens") parts.push(`path opens (${path.why})`);
  if (pos !== "QB") parts.push(snap.qb ? `QB ${snap.qb.name}${snap.qb.rookie ? " (rookie)" : snap.qb.grade != null ? ` ${snap.qb.grade.toFixed(1)}` : " (no grade)"}` : "no QB listed");
  const lean = suggestedOffense(snap.passOe);
  if (lean) parts.push(OFFENSE_LABEL[lean].toLowerCase());
  return parts.join(" · ");
}

/** The QB grade box: blank shows the suggestion; Enter or leaving it saves, Escape cancels. */
function QbGradeInput({ value, suggested, onSave, label, disabled }: {
  value: number | null;
  suggested: number | null;
  onSave: (v: number | null) => void;
  label: string;
  disabled?: boolean;
}) {
  const shown = value != null ? String(value) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? shown;
  function commit() {
    const t = text.trim();
    setDraft(null);
    const v = t === "" ? null : Math.round(Number(t) * 10) / 10;
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 100)) return;
    if (v !== value) onSave(v);
  }
  return (
    <input type="text" inputMode="decimal" value={text} disabled={disabled} aria-label={label}
      placeholder={suggested != null ? suggested.toFixed(1) : "—"}
      title="His starting QB's passing grade (0–100). Blank = the suggestion from the saved room."
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") { setDraft(shown); (e.target as HTMLInputElement).blur(); }
      }}
      className={`w-16 ${SELECT_CLS}`} />
  );
}

export default function PostDraftTab({
  prospects, draftPicks, dynasty, weights, roleFits, standings, onReloadDraftPicks, onApplyDraftResults, onUpdateWillPlayPost,
  onSaveLandingInputs, samples, samplesReady = false, toolbarStart,
}: Props) {
  const thisYear = new Date().getFullYear();
  const years = useMemo(
    () => [...new Set(prospects.map((p) => p.draft_class_year).filter((y): y is number => y != null && y >= LANDING_FIRST_CLASS))].sort((a, b) => a - b),
    [prospects],
  );
  const [year, setYear] = useState<number | null>(null);
  const shown = year ?? years[0] ?? null;

  const [busy, setBusy] = useState(false);
  // The page's explanation, behind "How it works".
  const [helpOpen, setHelpOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Every team's room as last loaded from PFF (not saved until "Save rooms").
  const [rooms, setRooms] = useState<NflRoomsResponse | null>(null);
  // The class's undrafted free agents as last read from nfl_contracts (surprisePicks.ts).
  const [udfas, setUdfas] = useState<{ year: number; rows: UdfaRow[] } | null>(null);

  const yearPicks = useMemo(() => draftPicks.filter((pk) => pk.year === shown), [draftPicks, shown]);
  const complete = isCompleteDraft(yearPicks);
  const changes =useMemo(() => (shown == null ? [] : draftChanges(prospects, draftPicks, shown)), [prospects, draftPicks, shown]);

  const classSkill = useMemo(() => prospects.filter((p) => p.draft_class_year === shown && SKILL.has(p.position)), [prospects, shown]);
  const drafted = useMemo(
    () => classSkill.filter((p) => p.draft_round != null).sort((a, b) => (a.draft_pick ?? 999) - (b.draft_pick ?? 999) || (a.draft_round! - b.draft_round!)),
    [classSkill],
  );
  const boardPicks = yearPicks.filter((pk) => draftSkillPosition(pk.position) != null).length;
  const udfaRows = udfas && udfas.year === shown ? udfas.rows : null;
  const udfaAskedRef = useRef<number | null>(null);
  useEffect(() => {
    if (shown == null || shown > new Date().getFullYear() || udfaAskedRef.current === shown) return;
    udfaAskedRef.current = shown;
    void loadUdfas();
    // loadUdfas reads `shown` from this render; once per class shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  const surprises = useMemo(
    () => (shown == null ? null : surprisePicks(shown, yearPicks, udfaRows ?? [], prospects, samples ?? new Map(), samplesReady)),
    [shown, yearPicks, udfaRows, prospects, samples, samplesReady],
  );
  // Both sides of what didn't match, and the likely pairs (draftNameCheck.ts). "Not him" sets a pair aside for this visit.
  const check = useMemo(
    () => (shown == null || !surprises ? null : draftNameCheck(shown, yearPicks, udfaRows ?? [], prospects, surprises.rows)),
    [shown, yearPicks, udfaRows, prospects, surprises],
  );
  const [notHim, setNotHim] = useState<ReadonlySet<string>>(() => new Set());
  const pairs = useMemo(() => (check ? check.pairs.filter((p) => !notHim.has(p.key)) : []), [check, notHim]);
  const paired = useMemo(() => (check ? pairedWithPick(check, notHim) : new Set<string>()), [check, notHim]);
  const rest = useMemo(() => (check ? restUndrafted(check, notHim) : []), [check, notHim]);
  const thin = surprises ? surprises.rows.filter((r) => r.why === "thin") : [];

  // His role halves the QB and offense values for a Blocking TE, as in Dynasty+ (landingInputsFrom).
  const team = useMemo(
    () => new Map(drafted.map((p) => [p.id, resolveTeamLanding(p, rolePlayed(p, roleFits.get(p.id))?.role ?? null)])),
    [drafted, roleFits],
  );
  // After a load: each drafted player's room from it, split into rooms not saved
  // yet (or saved for another team) and rooms that would replace a saved one.
  const roomRows = useMemo(() => {
    if (!rooms || rooms.year !== shown) return null;
    const byTeam = new Map(rooms.teams.map((t) => [t.teamId, t]));
    const fresh: { p: Prospect; snap: TeamSnapshot }[] = [];
    const replace: { p: Prospect; snap: TeamSnapshot }[] = [];
    const noTeam: Prospect[] = [];
    for (const p of drafted) {
      const room = byTeam.get(nflTeamId(p.draft_team) ?? -1);
      if (!room || !isRoomPos(p.position)) { noTeam.push(p); continue; }
      const snap = teamSnapshotFor(rooms, room, p.position);
      const saved = p.landing_inputs?.pff;
      (saved && saved.teamId === room.teamId ? replace : fresh).push({ p, snap });
    }
    return { fresh, replace, noTeam };
  }, [rooms, shown, drafted]);
  const inSeason = shown != null && Date.now() >= Date.UTC(shown, 8, 1);

  async function load() {
    if (shown == null) return;
    setBusy(true); setError(null); setStatus(null);
    try {
      // Loaded on click: the client module opens the Supabase client.
      const { pffAuthHeader } = await import("./pff/pffClient");
      const res = await fetch("/api/scouting/nfl-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await pffAuthHeader()) },
        body: JSON.stringify({ year: shown }),
      });
      const body = (await res.json().catch(() => null)) as (NflDraftResponse & { error?: string }) | null;
      if (!res.ok || !body) throw new Error(body?.error ?? `HTTP ${res.status}`);
      onReloadDraftPicks?.();
      setStatus(body.picks.length
        ? `${body.picks.length} picks${isCompleteDraft(body.picks) ? "" : " so far (the draft isn't finished)"}${body.fetched && body.remaining != null ? ` · CollegeFootballData calls left this month: ${body.remaining}` : ""}`
        : `CollegeFootballData has no ${shown} picks yet.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("load draft results", { msg });
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  // The class's undrafted free agents: skill players of that draft year with no
  // round in the contracts table (OverTheCap via nflverse, refreshed daily
  // March–May). Read on their own each time a class's surprise picks show (site revamp R2: no
  // Load buttons), so signings announced since the last visit come in.
  async function loadUdfas() {
    if (shown == null) return;
    setError(null);
    try {
      const { supabase } = await import("../../lib/supabaseclient");
      const { data, error: err } = await supabase.from("nfl_contracts").select(UDFA_COLUMNS)
        .eq("draft_year", shown).is("draft_round", null).in("position", ["QB", "RB", "FB", "WR", "TE"]);
      if (err) throw new Error(err.message);
      const rows = (data ?? []) as unknown as UdfaRow[];
      setUdfas({ year: shown, rows });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("load UDFA signings", { msg });
      setError(`Couldn't read the UDFA signings: ${msg}`);
    } finally {
      setBusy(false);
    }
  }

  async function saveWillPlay(p: Prospect, value: string) {
    if (!onUpdateWillPlayPost) return;
    setError(null);
    const ok = await onUpdateWillPlayPost(p.id, value);
    if (!ok) setError(`${p.name}'s Will Play (Post) didn't save; try again.`);
  }

  async function loadRooms() {
    if (shown == null) return;
    setBusy(true); setError(null); setStatus(null);
    try {
      const { pffAuthHeader } = await import("./pff/pffClient");
      const res = await fetch("/api/scouting/nfl-rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await pffAuthHeader()) },
        body: JSON.stringify({ year: shown }),
      });
      const body = (await res.json().catch(() => null)) as (NflRoomsResponse & { error?: string }) | null;
      if (!res.ok || !body) throw new Error(body?.error ?? `HTTP ${res.status}`);
      setRooms(body);
      setStatus(`${body.teams.length} teams' rooms read from PFF${body.missing.length ? ` (not read: ${body.missing.join(", ")})` : ""}.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("load NFL rooms", { msg });
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  async function saveRooms(rows: readonly { p: Prospect; snap: TeamSnapshot }[], what: string) {
    if (!onSaveLandingInputs || rows.length === 0) return;
    setBusy(true); setError(null);
    const failed = await onSaveLandingInputs(rows.map(({ p, snap }) => ({ id: p.id, next: patchedLandingInputs(p.landing_inputs, { pff: snap }) })));
    setBusy(false);
    if (failed) setError(`${failed} of ${rows.length} didn't save; is migration 091 applied?`);
    else setStatus(`${what}: ${rows.length} saved.`);
  }

  async function savePatches(rows: readonly { p: Prospect; patch: Partial<LandingSaved> }[], what: string) {
    if (!onSaveLandingInputs || rows.length === 0) return;
    setBusy(true); setError(null);
    const failed = await onSaveLandingInputs(rows.map(({ p, patch }) => ({ id: p.id, next: patchedLandingInputs(p.landing_inputs, patch) })));
    setBusy(false);
    if (failed) setError(`${failed} of ${rows.length} didn't save; is migration 091 applied?`);
    else setStatus(`${what}: ${rows.length} saved.`);
  }

  async function saveEntry(p: Prospect, patch: Partial<LandingSaved>) {
    if (!onSaveLandingInputs) return;
    setError(null);
    const failed = await onSaveLandingInputs([{ id: p.id, next: patchedLandingInputs(p.landing_inputs, patch) }]);
    if (failed) setError(`${p.name}'s team inputs didn't save; is migration 091 applied?`);
  }

  async function apply(updates: readonly DraftResultUpdate[], what: string) {
    if (!onApplyDraftResults || updates.length === 0) return;
    setBusy(true); setError(null);
    const failed = await onApplyDraftResults(updates);
    setBusy(false);
    if (failed) setError(`${failed} of ${updates.length} didn't save; try again.`);
    else setStatus(`${what}: ${updates.length} saved.`);
  }

  // A likely pair is one player: the drafted pick (round, pick, team) or the signing (undrafted, its team) goes on the board prospect.
  function samePlayer(pr: LikelyPair) {
    const r = pr.draft;
    return apply([r.pick
      ? { id: pr.board.id, draft_round: r.pick.round, draft_pick: r.pick.overall, draft_team: r.team }
      : { id: pr.board.id, draft_round: UNDRAFTED_ROUND, draft_pick: null, draft_team: r.team }],
    `${pr.board.name} as ${r.name}`);
  }

  if (shown == null) {
    return (
      <section aria-label="Post-draft" className={CARD}>
        {toolbarStart && <div className={TOOLBAR}>{toolbarStart}</div>}
        <p className={`px-4 py-12 text-center text-[14px] text-ink-3 ${toolbarStart ? "border-t border-line" : ""}`}>No {LANDING_FIRST_CLASS}+ class on the board yet.</p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* One card: Board / Post-draft (the Big Board's switch), the class, the two loads, and what is stored. */}
      <section aria-label="Post-draft" className={CARD}>
        <div className={TOOLBAR}>
          {toolbarStart}
          <ClassPicker requireOne years={years} value={shown} onChange={(y) => { setYear(y); setStatus(null); setError(null); }} />
          <button type="button" onClick={() => { void load(); }} disabled={busy || shown > thisYear}
            className={buttonClass("primary")}>
            {busy ? "Working…" : `Load ${shown} draft results`}
          </button>
          <button type="button" onClick={() => { void loadRooms(); }} disabled={busy || shown > thisYear}
            title="Every team's QB / RB / WR / TE room on PFF's depth chart today, with last season's grades and pass rates (about 35 PFF reads)"
            className={buttonClass("secondary")}>
            Load NFL rooms (PFF)
          </button>
          <span className="flex-1" />
          <button type="button" aria-expanded={helpOpen} onClick={() => setHelpOpen((o) => !o)}
            className={`${buttonClass("secondary")} ${helpOpen ? "bg-selected" : ""}`}>
            How it works
          </button>
        </div>
        {helpOpen && (
          <p className={`${CARD_PART} max-w-5xl ${BLURB}`}>
            After a draft: load its results, apply them to your prospects (round, pick, team), then set each drafted
            player&apos;s Will Play (Post), the role he&apos;ll play. Dynasty+ counts rookie competition (the players at his position his
            team drafted ahead of him; WRs and Move TEs count against each other) and role standing (his rank among his class&apos;s
            players at that role; blank = his best role bucket). Then load every team&apos;s room from PFF (its depth chart today, with
            last season&apos;s grades) and save each player&apos;s: it suggests his vets ahead, path by year 2, QB and offense, and
            anything you enter wins. Load the rooms soon after the draft; a saved room never changes. The {LANDING_FIRST_CLASS - 1} class is left out.
          </p>
        )}
        <p className="border-t border-line px-4 py-3 text-[13px] text-ink-3" aria-live="polite">
          {shown > thisYear
            ? `The ${shown} draft is in late April ${shown}.`
            : yearPicks.length
              ? `${yearPicks.length} picks stored (${boardPicks} QB/RB/WR/TE)${complete ? "" : ", not the whole draft yet"}.`
              : `No ${shown} picks stored yet.`}
          {status && <span className="text-good"> {status}</span>}
          {error && <span className="text-bad"> {error}</span>}
        </p>
      </section>

      {changes.length > 0 && (
        <SectionCard
          id="pd-changes" title={`Changes from the draft (${changes.length})`}
          action={(
            <button type="button" onClick={() => { void apply(changes.map((c) => c.update), "Draft results"); }} disabled={busy || !onApplyDraftResults}
              className={buttonClass("primary", "sm")}>Apply all</button>
          )}
        >
          <ul className="border-t border-line text-[13px]">
            {changes.map(({ p, update }) => (
              <li key={p.id} className={`flex flex-wrap items-baseline gap-x-2 px-4 py-2 ${LIST_ROW}`}>
                <span className="font-semibold text-ink">{p.name}</span>
                <span className="text-ink-3">{p.position} · {p.school}</span>
                <span className="text-ink-3">{slot(p.draft_round, p.draft_pick, p.draft_team)} →</span>
                <span className="font-medium text-ink">{slot(update.draft_round, update.draft_pick, update.draft_team)}</span>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      {shown <= thisYear && surprises && check && (
        <SectionCard
          id="pd-surprises" title={`Surprise picks (${check.unmatched.length + thin.length})`}
          note={(
            <>
              Drafted{udfaRows ? " and undrafted" : ""} QB / RB / WR / TE your board can&apos;t speak for yet (not on it for {shown}, or under a
              quarter sample), beside your {shown} players no pick went to, so a name that just didn&apos;t match shows up.
              {" "}{surprises.drafted} drafted{udfaRows ? `, ${surprises.udfa} undrafted signings` : " (reading the undrafted signings…)"}.
              {!surprises.samplesChecked && " Thin samples show once every play has loaded."}
            </>
          )}
        >
          {surprises.drafted + surprises.udfa === 0 ? (
            <p className={`${CARD_PART} text-[13px] text-ink-2`}>Load the {shown} draft results first.</p>
          ) : (
            <>
              {pairs.length > 0 && (
                <div className="border-t border-line">
                  <div className="px-4 pb-2 pt-3.5">
                    <h4 className="text-[14px] font-semibold text-gold">Likely the same player ({pairs.length})</h4>
                    <p className={`mt-1 max-w-4xl ${BLURB}`}>
                      A drafted or signed name beside an unmatched one on your board. Same player saves the pick on him (round, pick, team;
                      for a signing, undrafted at that team), and he holds it from then on. Not him sets the pair aside until you leave the tab.
                    </p>
                  </div>
                  <div className={TABLE_BOX}>
                    <table className={TABLE}>
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th scope="col" className={TH}>Draft</th>
                          <th scope="col" className={TH}>Your board</th>
                          <th scope="col" className={TH}>Why</th>
                          <th scope="col" className={TH}><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {pairs.map((pr) => (
                          <tr key={pr.key} className={ROW}>
                            <td className={TD}>
                              <span className="whitespace-nowrap text-ink-3">{slotText(pr.draft)}</span>{" "}
                              <span className="font-semibold text-ink">{pr.draft.name}</span>{" "}
                              <span className="text-ink-3">{pr.draft.position}{pr.draft.college ? ` · ${pr.draft.college}` : ""}</span>
                            </td>
                            <td className={TD}>
                              <span className="font-semibold text-ink">{pr.board.name}</span>{" "}
                              <span className="text-ink-3">
                                {pr.board.position}{pr.board.school ? ` · ${pr.board.school}` : ""}{pr.board.overall_rank != null ? ` · OVR ${pr.board.overall_rank}` : ""}
                                {pr.board.draft_round === UNDRAFTED_ROUND ? " · marked undrafted" : ""}
                              </span>
                            </td>
                            <td className={TD}>{pairWhyText(pr.why)}</td>
                            <td className={`${TD} whitespace-nowrap text-right`}>
                              <span className="inline-flex gap-2">
                                <button type="button" onClick={() => { void samePlayer(pr); }} disabled={busy || !onApplyDraftResults}
                                  aria-label={`${pr.board.name} is ${pr.draft.name}: save ${slotText(pr.draft)}`}
                                  className={buttonClass("secondary", "sm")}>Same player</button>
                                <button type="button" onClick={() => setNotHim((prev) => new Set(prev).add(pr.key))}
                                  aria-label={`${pr.board.name} isn't ${pr.draft.name}`}
                                  className={buttonClass("ghost", "sm")}>Not him</button>
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className={`${CARD_PART} grid gap-x-8 gap-y-5 md:grid-cols-2`}>
                <div>
                  <h4 className={SUBTITLE}>
                    Drafted{udfaRows ? " or signed" : ""}, not on your {shown} board ({check.unmatched.length})
                  </h4>
                  {check.unmatched.length === 0 ? (
                    <p className="mt-1.5 text-[13px] text-ink-3">None: every one matched a prospect.</p>
                  ) : (
                    <ul className="mt-2 max-h-96 space-y-1.5 overflow-y-auto pr-1 text-[13px]" aria-label={`Drafted, not on your ${shown} board`}>
                      {check.unmatched.map((r) => (
                        <li key={r.key} className="flex flex-wrap gap-x-2">
                          <span className="whitespace-nowrap text-ink-3">{slotText(r)}</span>
                          <span className="font-medium text-ink">{r.name}</span>
                          <span className="text-ink-3">{r.position}{r.college ? ` · ${r.college}` : ""}</span>
                          <span className={r.why === "off_board" ? "text-bad" : "text-ink-2"}>{surpriseWhyText(r, sampleText)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className={SUBTITLE}>
                      On your {shown} board, {check.complete ? "not drafted" : "no pick yet"} ({check.board.length})
                    </h4>
                    {check.complete && (
                      <button
                        type="button"
                        onClick={() => { void apply(rest.map((r) => ({ id: r.id, draft_round: UNDRAFTED_ROUND, draft_pick: null, draft_team: r.draft_team })), "Undrafted"); }}
                        disabled={busy || !onApplyDraftResults || rest.length === 0}
                        title="Every one here with no round set, as undrafted, at the team of the signing his name matches. Those in a likely pair with a drafted pick are left for you."
                        className={buttonClass("secondary", "sm")}>
                        Mark the rest undrafted ({rest.length})
                      </button>
                    )}
                  </div>
                  {!check.complete ? (
                    <p className="mt-1.5 text-[13px] text-ink-3">They show here once the draft is finished (round 7 loaded).</p>
                  ) : check.board.length === 0 ? (
                    <p className="mt-1.5 text-[13px] text-ink-3">None: every one holds a pick.</p>
                  ) : (
                    <ul className="mt-2 max-h-96 space-y-1.5 overflow-y-auto pr-1 text-[13px]" aria-label={`On your ${shown} board, not drafted`}>
                      {check.board.map((b) => {
                        const note = boardNote(b, paired.has(b.id));
                        return (
                          <li key={b.id} className="flex flex-wrap gap-x-2">
                            <span className="w-7 text-right tabular-nums text-ink-3" title="OVR rank">{b.overall_rank ?? "—"}</span>
                            <span className="font-medium text-ink">{b.name}</span>
                            <span className="text-ink-3">{b.position}{b.school ? ` · ${b.school}` : ""}</span>
                            {note && <span className={note.tone}>{note.text}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>

              {thin.length > 0 && (
                <div className={CARD_PART}>
                  <h4 className={SUBTITLE}>On your board, under a quarter sample ({thin.length})</h4>
                  <ul className="mt-2 space-y-1.5 text-[13px]" aria-label={`On your ${shown} board, under a quarter sample`}>
                    {thin.map((r) => (
                      <li key={r.key} className="flex flex-wrap gap-x-2">
                        <span className="whitespace-nowrap text-ink-3">{slotText(r)}</span>
                        <span className="font-medium text-ink">{r.name}</span>
                        <span className="text-ink-3">{r.position}{r.college ? ` · ${r.college}` : ""}</span>
                        <span className="text-gold">{surpriseWhyText(r, sampleText)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </SectionCard>
      )}

      {roomRows && rooms && (
        <SectionCard
          id="pd-rooms" title="Team rooms from PFF"
          count={`depth charts ${dateOf(rooms.asOf)}, grades from ${rooms.season}`}
          action={(
            <>
              <button type="button" onClick={() => { void saveRooms(roomRows.fresh, "Rooms"); }} disabled={busy || !onSaveLandingInputs || roomRows.fresh.length === 0}
                className={buttonClass("primary", "sm")}>Save rooms ({roomRows.fresh.length})</button>
              {roomRows.replace.length > 0 && (
                <button type="button" onClick={() => { void saveRooms(roomRows.replace, "Rooms replaced"); }} disabled={busy || !onSaveLandingInputs}
                  title="Replace the rooms already saved for these players with today's"
                  className={buttonClass("secondary", "sm")}>Replace saved ({roomRows.replace.length})</button>
              )}
            </>
          )}
          note={inSeason ? (
            <span className="text-gold">
              The {shown} season has started: today&apos;s depth charts show how the rookies have played. Replace a saved room only if you mean to.
            </span>
          ) : undefined}
        >
          <ul className="border-t border-line text-[13px]">
            {[...roomRows.fresh, ...roomRows.replace].map(({ p, snap }) => (
              <li key={p.id} className={`flex flex-wrap items-baseline gap-x-2 px-4 py-2 ${LIST_ROW}`}>
                <span className="font-semibold text-ink">{p.name}</span>
                <span className="text-ink-3">{p.position} · {snap.team}</span>
                <span className="text-ink-2">{snapshotSummary(snap, p.position as RoomPos, p.draft_class_year)}</span>
                {p.landing_inputs?.pff?.teamId === snap.teamId && <span className="text-ink-3">(saved {dateOf(p.landing_inputs.pff.asOf)})</span>}
              </li>
            ))}
          </ul>
          {roomRows.noTeam.length > 0 && (
            <p className="border-t border-line px-4 py-3 text-[13px] text-ink-3">No room (no NFL team set, or its depth chart wasn&apos;t read): {roomRows.noTeam.map((p) => p.name).join(", ")}</p>
          )}
        </SectionCard>
      )}

      {drafted.length > 0 && (
        <ContractOutlookSection classYear={shown} drafted={drafted} team={team} busy={busy}
          onSave={onSaveLandingInputs ? (rows, what) => { void savePatches(rows, what); } : undefined} />
      )}

      <SectionCard id="pd-drafted" title={`Drafted (${drafted.length})`}>
        {drafted.length === 0 ? (
          <p className={`${CARD_PART} text-[13px] text-ink-3`}>Nobody in the {shown} class has a round set yet.</p>
        ) : (
          <div className={TABLE_BOX}>
            <table className={TABLE}>
              <thead>
                <tr className={HEAD_ROW}>
                  <th scope="col" className={TH}>Player</th>
                  <th scope="col" className={TH}>Pos</th>
                  <th scope="col" className={TH}>Drafted</th>
                  <th scope="col" className={TH} title="The role bucket he'll play on his NFL team. Blank = his best role bucket (Should Play).">Will Play (Post)</th>
                  <th scope="col" className={TH} title="His rank at that role among his class's players who play it (this counts), and across every 2027+ class (shown only). Weighted by the Role slider.">Role standing</th>
                  <th scope="col" className={TH} title="Rookie competition: the players at his position (WRs and Move TEs count against each other) his team drafted ahead of him, and the cost. Landing slider.">Rookies ahead</th>
                  <th scope="col" className={TH} title="Established veterans at his position he has to pass: regulars graded above their position's bottom quarter last season. Auto = the count from his saved room. Landing slider.">Vets ahead</th>
                  <th scope="col" className={TH} title="Does the way open, stay the same, or close by his second season? Auto opens when a veteran ahead will be past his prime (or, ahead of a QB, is a bridge). Landing slider.">Path Y2</th>
                  <th scope="col" className={TH} title="His starting QB's passing grade last season (not for a QB). Blank = the depth chart's first QB, from his saved room. Offense slider.">QB</th>
                  <th scope="col" className={TH} title="Pass-heavy / balanced / run-heavy. Auto from last season's pass rate over expectation (±3%). Offense slider.">Offense</th>
                  <th scope="col" className={`${TH} text-right`}>Dynasty+</th>
                </tr>
              </thead>
              <tbody>
                {drafted.map((p) => {
                  const d = dynasty.get(p.id);
                  const comp = d?.landing ? competitionLine(d.landing, weights.landing) : d ? "—" : "needs an AE Score";
                  const competition = d?.landing?.competition ?? null;
                  const st = standings.get(p.id);
                  const fit = roleFits.get(p.id);
                  const t = team.get(p.id) ?? null;
                  // D7a: his depth chart set his role (a receiver at X / Z / Slot): changed there, not here.
                  const chartRead = chartFor(p);
                  const chartRole = chartRead?.role ? chartRead : null;
                  return (
                    <tr key={p.id} className={ROW}>
                      <td className={`${TD} whitespace-nowrap font-semibold text-ink`}>{p.name}</td>
                      <td className={`${TD} text-ink-3`}>{p.position}</td>
                      <td className={`${TD} whitespace-nowrap`}>
                        {p.draft_round === UNDRAFTED_ROUND ? "Undrafted" : `${draftRoundLabel(p.draft_round!)}${p.draft_pick ? ` #${p.draft_pick}` : ""}`}
                        {p.draft_team ? ` · ${p.draft_team}` : ""}
                      </td>
                      <td className={TD}>
                        <WillPlayPostSelect pos={p.position as RolePos} value={p.will_play_post ?? ""}
                          onChange={(v) => { void saveWillPlay(p, v); }} disabled={!onUpdateWillPlayPost || chartRole != null}
                          ariaLabel={`Will Play (Post) for ${p.name}`}
                          className={SELECT_CLS} />
                        {chartRole && (
                          <span className="mt-0.5 block text-[12px] text-ink-3" title="Set by your depth chart (Players → Depth Charts): move him there to change it.">
                            from your depth chart ({chartRole.place})
                          </span>
                        )}
                        {!chartRole && !p.will_play_post?.trim() && fit && (
                          <span className="mt-0.5 block text-[12px] text-ink-3">best: {roleInfo(fit.best).label}</span>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}
                        title={st ? `${roleStandingText(st, p.draft_class_year)}\n${standingPoolText(st, p.draft_class_year, p.id)}` : "No role fit yet (not enough tape)"}>
                        {st ? (
                          <>
                            {roleInfo(st.role).label} {st.pct}% · {poolRankText(st.inClass)}
                            <span className="text-ink-3"> ({poolRankText(st.allClasses)} all)</span>
                            <span className={`ml-1 font-semibold ${st.value > 0 ? "text-good" : st.value < 0 ? "text-bad" : "text-ink-3"}`}>
                              {sgn2(weights.role * st.value)}
                            </span>
                          </>
                        ) : "—"}
                      </td>
                      <td className={`${TD} whitespace-nowrap`} title={comp}>
                        {competition ? `${competition.competitors.length} · ${sgn2(weights.landing * competition.value)}` : "—"}
                      </td>
                      {t ? (
                        <TeamCells p={p} t={t} weights={weights} disabled={!onSaveLandingInputs} onSave={(patch) => { void saveEntry(p, patch); }} />
                      ) : <td colSpan={4} className={`${TD} text-ink-3`}>—</td>}
                      <td className={`${TD} text-right font-display text-[18px] font-semibold tabular-nums ${d?.plus == null ? "text-ink-3" : d.plus >= 0 ? "text-good" : "text-bad"}`}>
                        {d?.plus == null ? "—" : `${d.plus >= 0 ? "+" : ""}${d.plus.toFixed(2)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

/** The four team-input cells: vets ahead and path (Landing), QB and offense (Offense). Blank = the suggestion. */
function TeamCells({ p, t, weights, disabled, onSave }: {
  p: Prospect;
  t: TeamLanding;
  weights: DynastyWeights;
  disabled: boolean;
  onSave: (patch: Partial<LandingSaved>) => void;
}) {
  const pos = t.pos;
  const saved = p.landing_inputs ?? null;
  const snap = t.snapshot;
  const ahead = snap ? suggestedVetsAhead(snap, pos) : [];
  const autoVets = snap ? `Auto: ${vetsAheadLabel(pos, ahead.length)}` : "—";
  const autoPath = snap ? `Auto: ${PATH_LABEL[suggestedPath(pos, p.draft_class_year, snap, ahead).call]}` : "—";
  const pffLean = snap ? suggestedOffense(snap.passOe) : null;
  const autoLean = pffLean ? `Auto: ${OFFENSE_LABEL[pffLean]}` : "—";
  const pffQb = snap?.qb && !snap.qb.rookie ? snap.qb.grade : null;
  // D7a: his depth chart beats the entry and the room for vets ahead.
  const fromChart = t.vetsAhead?.source === "chart" ? t.chart : null;
  const roomTitle = snap
    ? `${snap.team}, depth chart ${dateOf(snap.asOf)}, ${snap.season} grades:\n${snap.room.map(snapPlayerText).join("\n") || "no veterans at his position"}${snap.bar ? `\nEstablished = 40%+ of snaps and ${snap.bar.regular.toFixed(1)}+ (or 15%+ and ${snap.bar.star.toFixed(1)}+).` : ""}${ONE_STARTER[pos] ? "\nThe first on the depth chart counts at 40%+ of snaps whatever his grade (one starting spot)." : ""}`
    : t.stale ? "The saved room is for another team: load the rooms and save his again." : "No room saved yet: load the NFL rooms and save them.";
  const tone = (v: number) => (v > 0 ? "text-good" : v < 0 ? "text-bad" : "text-ink-3");
  const val = (v: number) => <span className={`ml-1 ${tone(v)}`}>{sgn2(v)}</span>;
  return (
    <>
      <td className={`${TD} whitespace-nowrap`} title={`${vetsAheadLine(t, weights.landing)}\n${roomTitle}`}>
        {fromChart ? (
          <span>{vetsAheadLabel(pos, fromChart.ahead.length)} <span className="text-ink-3">from your depth chart ({fromChart.place})</span></span>
        ) : (
          <select className={SELECT_CLS} value={saved?.vetsAhead ?? ""} disabled={disabled} aria-label={`Vets ahead for ${p.name}`}
            onChange={(e) => onSave({ vetsAhead: e.target.value === "" ? null : Number(e.target.value) })}>
            <option value="">{autoVets}</option>
            {Array.from({ length: vetsAheadMax(pos) + 1 }, (_, n) => <option key={n} value={n}>{vetsAheadLabel(pos, n)}</option>)}
          </select>
        )}
        {val(weights.landing * t.values.pecking)}
      </td>
      <td className={`${TD} whitespace-nowrap`} title={pathLine(t, weights.landing)}>
        <select className={SELECT_CLS} value={saved?.path ?? ""} disabled={disabled} aria-label={`Path by year 2 for ${p.name}`}
          onChange={(e) => onSave({ path: e.target.value === "" ? null : (e.target.value as LandingSaved["path"]) })}>
          <option value="">{autoPath}</option>
          {PATH_CALLS.map((c) => <option key={c} value={c}>{PATH_LABEL[c]}</option>)}
        </select>
        {val(weights.landing * t.values.path)}
      </td>
      <td className={`${TD} whitespace-nowrap`} title={qbLine(t, weights.offense) ?? "Not for a QB: vets ahead and the path say whether he plays."}>
        {pos === "QB" ? <span className="text-ink-3">n/a</span> : (
          <>
            <QbGradeInput value={saved?.qbGrade ?? null} suggested={pffQb} disabled={disabled} label={`QB grade for ${p.name}`}
              onSave={(v) => onSave({ qbGrade: v })} />
            {val(weights.offense * t.values.qb)}
          </>
        )}
      </td>
      <td className={`${TD} whitespace-nowrap`} title={offenseLine(t, weights.offense)}>
        <select className={SELECT_CLS} value={saved?.offense ?? ""} disabled={disabled} aria-label={`Offense for ${p.name}`}
          onChange={(e) => onSave({ offense: e.target.value === "" ? null : (e.target.value as LandingSaved["offense"]) })}>
          <option value="">{autoLean}</option>
          {OFFENSE_LEANS.map((l) => <option key={l} value={l}>{OFFENSE_LABEL[l]}</option>)}
        </select>
        {val(weights.offense * t.values.offense)}
      </td>
    </>
  );
}
