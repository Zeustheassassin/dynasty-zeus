"use client";
import { useConfirm, useNotice } from "../../lib/ConfirmContext";
import { useMemo, useState } from "react";
import { supabase } from "../../lib/supabaseclient";
import { lookupConference } from "../../lib/scouting/schoolConferences";
import { classYearOptionsWith } from "../../lib/helpers/season";
import { isUnrankInput, reorderRanksWithinClass } from "../../lib/scouting/rankReorder";
import { logger } from "../../lib/logger";
import type { ProspectWithStats, ChartingDecision, FocusTag } from "../../lib/types";
import { FOCUS_TAGS, focusSortValue, parseFocusTag } from "../../lib/scouting/focusTag";
import { formatWatchScore, watchSortValue } from "../../lib/scouting/watchRank";
import PffBioFillPanel from "./pff/PffBioFillPanel";
import { usePffBioFill } from "./pff/usePffBioFill";
import FortyFillPanel from "./forty/FortyFillPanel";
import { useFortyFill } from "./forty/useFortyFill";
import SizeFillPanel from "./size/SizeFillPanel";
import { useSizeFill } from "./size/useSizeFill";
import { backToListedPatch, measuredShort, measuredTitle, type SizeProspect } from "../../lib/scouting/measuredSize";
import { fortyDisplay } from "../../lib/scouting/speedFloor";
import type { RoleFit, RolePos } from "../../lib/scouting/roleFit";
import type { OverviewData } from "./overview/useProspectReport";
import { usePositionRoleFits } from "./shared/hooks/usePositionRoleFits";
import { ShouldPlayText } from "./shared/RoleFields";
import { CHARTING_DECISIONS, FULLY_CHARTED_HINT } from "./shared/chartingConstants";

const log = logger("ProspectRosterSheet");

interface RowState {
  school: string;
  conference: string;
  height: string;
  weight: number | null;
  birthday: string | null;
  draft_class_year: number;
  eligible_thru_year: number | null;
  charting_decision: ChartingDecision;
  focus_tag: FocusTag | null;
  charting_notes: string;
}

function rowState(p: ProspectWithStats): RowState {
  return {
    school: p.school,
    conference: p.conference,
    height: p.height,
    weight: p.weight,
    birthday: p.birthday,
    draft_class_year: p.draft_class_year,
    eligible_thru_year: p.eligible_thru_year ?? null,
    charting_decision: p.charting_decision,
    focus_tag: p.focus_tag ?? null,
    charting_notes: p.charting_notes,
  };
}

/** After a reload: each field the database changed comes from `after`; the rest stay as typed. */
function syncChanged(local: RowState, before: RowState, after: RowState): RowState {
  const pick = <K extends keyof RowState>(k: K): RowState[K] => (after[k] !== before[k] ? after[k] : local[k]);
  return {
    school: pick("school"),
    conference: pick("conference"),
    height: pick("height"),
    weight: pick("weight"),
    birthday: pick("birthday"),
    draft_class_year: pick("draft_class_year"),
    eligible_thru_year: pick("eligible_thru_year"),
    charting_decision: pick("charting_decision"),
    focus_tag: pick("focus_tag"),
    charting_notes: pick("charting_notes"),
  };
}

interface ColumnSizes {
  school: number;
  conference: number;
  height: number;
}

interface RosterRowProps {
  p: ProspectWithStats;
  /** His role buckets (Should Play, read only); undefined without enough tape. */
  fit: RoleFit | undefined;
  /** The position's plays have loaded, so a missing fit means not enough tape. */
  fitsReady: boolean;
  sizes: ColumnSizes;
  /** Effective rank for this prospect (parent-owned, reflects pending reorders). */
  rank: number | null;
  /** Commit a new rank for this prospect; the parent re-sequences the position. */
  onRankCommit: (raw: string) => void;
  /** The hub reloads its prospects (after Back to listed). */
  onDataChanged?: () => void;
}

function RosterRow({ p, fit, fitsReady, sizes, rank, onRankCommit, onDataChanged }: RosterRowProps) {
  const confirm = useConfirm();
  const notice = useNotice();
  const [local, setLocal] = useState<RowState>(() => rowState(p));
  // A hub reload (after Fill from PFF or Auto-fill Conferences) brings new
  // props: take the fields it changed, keep the rest as typed. Render-phase
  // adjust, not an effect (react-set-state-in-effect).
  const [seen, setSeen] = useState(p);
  if (p !== seen) {
    const before = rowState(seen);
    const after = rowState(p);
    setSeen(p);
    setLocal((l) => syncChanged(l, before, after));
  }
  const [saving, setSaving] = useState(false);
  // The rank input is controlled by the parent-owned `rank` prop while not being
  // edited, so a reorder updates every sibling row live. `rankEdit` holds the
  // in-progress text only while the field is focused (no effect/resync needed).
  const [rankEdit, setRankEdit] = useState<string | null>(null);

  async function saveFields(changes: Partial<RowState>) {
    setSaving(true);
    const { error } = await supabase
      .from("prospects")
      .update({ ...changes, updated_at: new Date().toISOString() })
      .eq("id", p.id);
    if (error) log.error("prospect field save failed", { prospectId: p.id, fields: Object.keys(changes), err: error.message, code: error.code });
    setSaving(false);
  }

  // A measured size (migration 108): the chip after the weight puts his listed size back.
  const measured = measuredShort(p);
  const measuredNote = measuredTitle(p);
  async function backToListed() {
    const patch = backToListedPatch(p);
    const listed = `${patch.height || "no height"} ${patch.weight ?? "no weight"}`;
    if (!(await confirm({ title: `Put ${p.name}'s listed size back (${listed})?`, body: `${measuredNote}\n\nThe measurement is dropped; import it again to bring it back.`, confirmLabel: "Put it back" }))) return;
    setSaving(true);
    const { error } = await supabase.from("prospects")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", p.id);
    setSaving(false);
    if (error) {
      log.error("back to listed size failed", { prospectId: p.id, err: error.message, code: error.code });
      void notice({ title: "Couldn't put the listed size back", body: error.message });
      return;
    }
    setLocal((l) => ({ ...l, height: patch.height, weight: patch.weight }));
    onDataChanged?.();
  }

  // No w-full — width comes from `size` attribute (text/number) or browser default (date/select).
  const inp = "bg-transparent text-white text-xs px-1 py-0.5 focus:outline-none focus:bg-slate-800/80 rounded";
  // Same as `inp` plus spinner-button removal so number inputs aren't padded by browser-default arrows.
  const inpNum = "bg-transparent text-white text-xs px-1 py-0.5 focus:outline-none focus:bg-slate-800/80 rounded [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
  const sel = "bg-slate-950 text-white text-xs px-1 py-0.5 focus:outline-none focus:bg-slate-800 rounded cursor-pointer";
  const inpFull = "w-full bg-transparent text-white text-xs px-1 py-0.5 focus:outline-none focus:bg-slate-800/80 rounded min-w-0";
  const tdShrink = "py-1 px-1.5 whitespace-nowrap";

  return (
    <tr className={`border-b border-slate-800/60 hover:bg-slate-900/40 transition ${saving ? "opacity-50" : ""}`}>
      {/* Name — sticky */}
      <td className="py-2 px-3 text-sm font-medium text-white whitespace-nowrap sticky left-0 bg-slate-950 z-10 border-r border-slate-800">
        {p.name}
      </td>

      <td className={tdShrink}>
        <input className={inp} size={sizes.school} value={local.school}
          onChange={(e) => setLocal((l) => ({ ...l, school: e.target.value }))}
          onBlur={() => {
            // If the conference is empty, try to autofill it from the school name.
            const auto = local.conference.trim() === "" ? lookupConference(local.school) : null;
            if (auto) {
              setLocal((l) => ({ ...l, conference: auto }));
              saveFields({ school: local.school, conference: auto });
            } else {
              saveFields({ school: local.school });
            }
          }} />
      </td>

      <td className={tdShrink}>
        <input className={inp} size={sizes.conference} value={local.conference}
          onChange={(e) => setLocal((l) => ({ ...l, conference: e.target.value }))}
          onBlur={() => saveFields({ conference: local.conference })} />
      </td>

      <td className={tdShrink}>
        <input className={inp} size={sizes.height} value={local.height} title={measuredNote ?? undefined}
          onChange={(e) => setLocal((l) => ({ ...l, height: e.target.value }))}
          onBlur={() => saveFields({ height: local.height })} />
      </td>

      <td className={tdShrink}>
        <input type="number" className={inpNum} size={4} value={local.weight ?? ""} title={measuredNote ?? undefined}
          onChange={(e) => setLocal((l) => ({ ...l, weight: e.target.value ? Number(e.target.value) : null }))}
          onBlur={() => saveFields({ weight: local.weight })} />
        {measured && (
          <button type="button" onClick={backToListed}
            title={`${measuredNote} Click to put the listed size back.`}
            aria-label={`${measuredNote} Put the listed size back`}
            className="ml-0.5 rounded border border-violet-800 bg-violet-950/60 px-1 text-[12px] font-semibold text-violet-300 hover:border-violet-500">
            {measured}
          </button>
        )}
      </td>

      {/* 40: read only (Edit Bio or Fill 40s); a projection greyed with ~ */}
      {(() => {
        const f = fortyDisplay(p);
        return (
          <td className={`${tdShrink} text-xs ${f?.projected ? "text-slate-600 italic" : "text-slate-300"}`} title={f?.title}>
            {f?.text ?? <span className="text-slate-700">—</span>}
          </td>
        );
      })()}

      <td className={tdShrink}>
        <input type="date" className={inp} value={local.birthday ?? ""}
          onChange={(e) => {
            const v = e.target.value || null;
            setLocal((l) => ({ ...l, birthday: v }));
            saveFields({ birthday: v });
          }} />
      </td>

      <td className={tdShrink}>
        <select className={sel} value={local.draft_class_year} aria-label={`Projected draft year for ${p.name}`}
          onChange={(e) => {
            const v = Number(e.target.value);
            setLocal((l) => ({ ...l, draft_class_year: v }));
            saveFields({ draft_class_year: v });
          }}>
          {classYearOptionsWith(local.draft_class_year).map((y) => <option key={y}>{y}</option>)}
        </select>
      </td>

      <td className={tdShrink}>
        <select className={sel} value={local.eligible_thru_year ?? ""} aria-label={`Eligible thru year for ${p.name}`}
          onChange={(e) => {
            const v = e.target.value ? Number(e.target.value) : null;
            setLocal((l) => ({ ...l, eligible_thru_year: v }));
            saveFields({ eligible_thru_year: v });
          }}>
          <option value="">—</option>
          {classYearOptionsWith(local.eligible_thru_year).map((y) => <option key={y}>{y}</option>)}
        </select>
      </td>

      <td className={tdShrink}>
        <select className={sel} value={local.charting_decision} title={FULLY_CHARTED_HINT}
          onChange={(e) => {
            const v = e.target.value as ChartingDecision;
            setLocal((l) => ({ ...l, charting_decision: v }));
            saveFields({ charting_decision: v });
          }}>
          {CHARTING_DECISIONS.map((d) => <option key={d.value} value={d.value} disabled={d.value === "fully_charted"}>{d.label}</option>)}
        </select>
      </td>

      <td className={tdShrink}>
        <select className={sel} value={local.focus_tag ?? ""} aria-label={`Focus Tag for ${p.name}`}
          onChange={(e) => {
            const v = parseFocusTag(e.target.value);
            setLocal((l) => ({ ...l, focus_tag: v }));
            saveFields({ focus_tag: v });
          }}>
          <option value="">—</option>
          {FOCUS_TAGS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
      </td>

      {/* Watch Score: read only, copied from the sheet (re-imported on request). */}
      <td className={`${tdShrink} text-right text-xs tabular-nums text-slate-300`}>
        {formatWatchScore(p.watch_score)}
      </td>

      <td className={tdShrink}>
        <input type="number" className={inpNum} size={4} aria-label={`Rank for ${p.name}`}
          value={rankEdit ?? (rank ?? "")}
          onFocus={() => setRankEdit(rank != null ? String(rank) : "")}
          onChange={(e) => setRankEdit(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          onBlur={() => { const v = rankEdit ?? ""; setRankEdit(null); onRankCommit(v); }} />
      </td>

      {/* Should Play: his best role bucket, read only (2026-11-10). */}
      <td className={`${tdShrink} text-xs px-2`}>
        <ShouldPlayText fit={fit} ready={fitsReady} earlier={p.should_play} />
      </td>

      {/* Notes — elastic, fills remaining width */}
      <td className="py-1 px-1.5">
        <input className={inpFull} value={local.charting_notes}
          onChange={(e) => setLocal((l) => ({ ...l, charting_notes: e.target.value }))}
          onBlur={() => saveFields({ charting_notes: local.charting_notes })} />
      </td>
    </tr>
  );
}

type SortKey = "name" | "draft_class_year" | "eligible_thru_year" | "personal_rank" | "focus" | "watch";

interface Props {
  prospects: ProspectWithStats[];
  /** The position, for Should Play's role buckets. */
  rolePos: RolePos;
  /** ScoutingHub's data, for the role buckets (RB / QB / TE load their plays here). */
  overviewData: OverviewData;
  onDataChanged?: () => void;
}

// Shrink-to-content: width: 1px + white-space: nowrap forces the column to its content width.
const thShrink = "text-left py-2 px-2 font-medium whitespace-nowrap";
const shrinkStyle = { width: "1px" } as const;

export default function ProspectRosterSheet({ prospects, rolePos, overviewData, onDataChanged }: Props) {
  const confirm = useConfirm();
  const notice = useNotice();
  const { fits, ready: fitsReady } = usePositionRoleFits(rolePos, overviewData);
  const [sortKey, setSortKey] = useState<SortKey>("personal_rank");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [yearFilter, setYearFilter] = useState<number | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  // Optimistic overrides for personal_rank after a reorder. Lives in the parent
  // so all rows share one source of truth (each RosterRow keeps its own local
  // copy of its other fields and never re-syncs from props, so rank can't live
  // there). An entry present here wins over the prop value; only filled on edit.
  const [rankOverride, setRankOverride] = useState<Map<string, number | null>>(() => new Map());
  const [rankError, setRankError] = useState<string | null>(null);
  const fill = usePffBioFill(onDataChanged);
  const fillBusy = fill.phase === "linking" || fill.phase === "importing" || fill.phase === "reading" || fill.phase === "saving";
  const forty = useFortyFill(onDataChanged);
  const fortyBusy = forty.phase === "reading" || forty.phase === "saving";
  const size = useSizeFill(onDataChanged);
  const sizeBusy = size.phase === "reading" || size.phase === "saving";

  // When a real data reload arrives (onDataChanged → the hub re-fetches and the
  // `prospects` prop identity changes), the optimistic overrides are obsolete:
  // the fresh props already carry our persisted ranks. Drop them so the props
  // become the source of truth again and can't be masked by a stale override.
  // Render-phase reset (React's "adjust state when a prop changes" pattern) —
  // intentionally NOT a useEffect, which would trip react-set-state-in-effect.
  const [prevProspects, setPrevProspects] = useState(prospects);
  if (prospects !== prevProspects) {
    setPrevProspects(prospects);
    setRankOverride(new Map());
  }

  // Effective rank = optimistic override (if any) else the persisted value.
  const effectiveRank = (p: ProspectWithStats): number | null =>
    rankOverride.has(p.id) ? rankOverride.get(p.id)! : p.personal_rank;

  async function commitRank(prospectId: string, raw: string) {
    const mover = prospects.find((p) => p.id === prospectId);
    if (!mover) return;
    const trimmed = raw.trim();
    // Blank or 0 = take him off the ranks (the rest of his class moves up).
    const target = trimmed === "" || isUnrankInput(trimmed) ? null : Number(trimmed);
    // personal_rank is a ladder per (position, draft class). The hub already
    // filtered to one position; scope to the mover's draft class so the reorder
    // matches the Big Board editor and never disturbs another class's ranks.
    const items = prospects.map((p) => ({
      id: p.id,
      rank: effectiveRank(p),
      draftClass: p.draft_class_year,
    }));
    const changes = reorderRanksWithinClass(items, prospectId, target);
    if (changes.size === 0) return;

    // Optimistically apply so every affected row re-renders immediately.
    setRankOverride((prev) => {
      const next = new Map(prev);
      for (const [id, r] of changes) next.set(id, r);
      return next;
    });
    setRankError(null);

    // Persist the minimal diff. These rows already exist, so independent updates
    // are safe; last-write-wins per row converges for a single editor.
    const results = await Promise.all(
      [...changes].map(([id, r]) =>
        supabase
          .from("prospects")
          .update({ personal_rank: r, updated_at: new Date().toISOString() })
          .eq("id", id),
      ),
    );
    const failed = results.filter((res) => res.error);
    if (failed.length > 0) {
      log.error("rank reorder persist failed", {
        prospectId,
        failed: failed.length,
        first: failed[0]?.error?.message,
      });
      setRankError("Couldn't save the new order — reloaded from the server.");
      // Resync from the database so the UI never lies about what was saved.
      setRankOverride(new Map());
      onDataChanged?.();
    }
  }

  async function autofillConferences() {
    const updates = prospects
      .map((p) => ({ id: p.id, current: p.conference, conf: lookupConference(p.school) }))
      .filter((u): u is { id: string; current: string; conf: string } =>
        u.conf !== null && u.conf !== u.current
      );
    if (updates.length === 0) {
      void notice({ title: "Nothing to update", body: "All recognized schools already have the right conference." });
      return;
    }
    if (!(await confirm({
      title: `Overwrite the conference for ${updates.length} prospect${updates.length === 1 ? "" : "s"}?`,
      body: "Uses the school → conference map. Entries typed by hand that don't match are replaced.",
      confirmLabel: "Overwrite",
    }))) return;
    setBulkSaving(true);
    try {
      for (const u of updates) {
        await supabase
          .from("prospects")
          .update({ conference: u.conf, updated_at: new Date().toISOString() })
          .eq("id", u.id);
      }
      onDataChanged?.();
    } finally {
      setBulkSaving(false);
    }
  }

  const years = useMemo(() => {
    const s = new Set(prospects.map((p) => p.draft_class_year));
    return Array.from(s).sort((a, b) => a - b);
  }, [prospects]);

  // Measured sizes match across every position in the classes shown, so one
  // Senior Bowl list (or one combine read) covers the whole board.
  const sizePool = useMemo<SizeProspect[]>(() => (overviewData.prospects ?? []).filter((p) =>
    ["QB", "RB", "WR", "TE"].includes(p.position) && (yearFilter == null || p.draft_class_year === yearFilter)), [overviewData.prospects, yearFilter]);
  const sizeClasses = useMemo(() => {
    if (yearFilter != null) return String(yearFilter);
    const ys = [...new Set(sizePool.flatMap((p) => (p.draft_class_year != null ? [p.draft_class_year] : [])))].sort((a, b) => a - b);
    return ys.length <= 1 ? String(ys[0] ?? "") : `${ys[0]}–${ys[ys.length - 1]}`;
  }, [sizePool, yearFilter]);

  // Per-column max-length so every input in a column is sized to the longest value in that column.
  const sizes = useMemo<ColumnSizes>(() => {
    const maxLen = (vals: (string | null | undefined)[], floor: number) =>
      Math.max(floor, ...vals.map((v) => (v ?? "").length));
    return {
      school: maxLen(prospects.map((p) => p.school), 5),
      conference: maxLen(prospects.map((p) => p.conference), 4),
      height: maxLen(prospects.map((p) => p.height), 4),
    };
  }, [prospects]);

  const filteredSorted = useMemo(() => {
    const rankFor = (p: ProspectWithStats): number | null =>
      rankOverride.has(p.id) ? rankOverride.get(p.id)! : p.personal_rank;
    const list = yearFilter
      ? prospects.filter((p) => p.draft_class_year === yearFilter)
      : [...prospects];
    list.sort((a, b) => {
      let va: string | number = 0;
      let vb: string | number = 0;
      if (sortKey === "name") { va = a.name; vb = b.name; }
      else if (sortKey === "draft_class_year") { va = a.draft_class_year; vb = b.draft_class_year; }
      else if (sortKey === "eligible_thru_year") { va = a.eligible_thru_year ?? 9999; vb = b.eligible_thru_year ?? 9999; }
      else if (sortKey === "focus") {
        va = focusSortValue({ focus_tag: a.focus_tag, personal_rank: rankFor(a) });
        vb = focusSortValue({ focus_tag: b.focus_tag, personal_rank: rankFor(b) });
      }
      else if (sortKey === "watch") { va = watchSortValue(a); vb = watchSortValue(b); }
      else { va = rankFor(a) ?? 9999; vb = rankFor(b) ?? 9999; }
      if (typeof va === "string")
        return sortDir === "asc" ? va.localeCompare(vb as string) : (vb as string).localeCompare(va);
      return sortDir === "asc" ? (va as number) - (vb as number) : (vb as number) - (va as number);
    });
    return list;
  }, [prospects, yearFilter, sortKey, sortDir, rankOverride]);

  function toggleSort(k: SortKey) {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(k); setSortDir("asc"); }
  }

  function sortIndicator(k: SortKey) {
    if (sortKey !== k) return "";
    return sortDir === "asc" ? " ↑" : " ↓";
  }

  if (prospects.length === 0) {
    return (
      <div className="text-slate-500 text-sm text-center py-12">
        No prospects added yet.
      </div>
    );
  }

  return (
    <div>
      {/* Class filter + bulk actions */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="text-sm text-slate-400">Class:</span>
        <button
          onClick={() => setYearFilter(null)}
          className={`px-3 py-1 rounded text-xs font-medium transition ${
            !yearFilter ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
          }`}
        >
          All
        </button>
        {years.map((y) => (
          <button
            key={y}
            onClick={() => setYearFilter(y)}
            className={`px-3 py-1 rounded text-xs font-medium transition ${
              yearFilter === y ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
          >
            {y}
          </button>
        ))}
        <button
          onClick={() => fill.start(filteredSorted)}
          disabled={fillBusy || filteredSorted.length === 0}
          className="ml-auto px-3 py-1 rounded text-xs font-medium bg-sky-700 hover:bg-sky-600 disabled:opacity-50 text-white transition"
          title={`Height, weight (unless measured), birthday and Eligible Thru from PFF for the ${filteredSorted.length} prospect(s) shown. New prospects are linked to PFF first. You review every change before it's saved.`}
        >
          {fillBusy ? "Filling…" : "Fill from PFF"}
        </button>
        <button
          onClick={() => forty.start(filteredSorted, rolePos)}
          disabled={fortyBusy || filteredSorted.length === 0}
          className="px-3 py-1 rounded text-xs font-medium bg-teal-700 hover:bg-teal-600 disabled:opacity-50 text-white transition"
          title={`40 times for the ${filteredSorted.length} ${rolePos}(s) shown: the combine's official times and weigh-ins once that class's combine is out (early March of its draft year; they count in the RB speed floor), and WalterFootball's projections for the players it ranks (shown only, never counted). You review every change before it's saved.`}
        >
          {fortyBusy ? "Reading 40s…" : "Fill 40s"}
        </button>
        <button
          onClick={size.open}
          disabled={sizeBusy || sizePool.length === 0}
          className="px-3 py-1 rounded text-xs font-medium bg-violet-700 hover:bg-violet-600 disabled:opacity-50 text-white transition"
          title={`Measured heights and weights for every QB, RB, WR and TE in the ${sizeClasses} class(es): the combine from nflverse, or a pasted Senior Bowl / Shrine Bowl / pro day / all-star list. They replace the listed size (the combine, then the latest measurement, outrank the rest), and Fill from PFF leaves them alone. You review every change before it's saved.`}
        >
          {sizeBusy ? "Reading sizes…" : "Measured sizes"}
        </button>
        <button
          onClick={autofillConferences}
          disabled={bulkSaving}
          className="px-3 py-1 rounded text-xs font-medium bg-amber-700 hover:bg-amber-600 disabled:opacity-50 text-white transition"
          title="Overwrite Conference for every prospect whose school is recognized in the school→conference map."
        >
          {bulkSaving ? "Updating…" : "Auto-fill Conferences"}
        </button>
      </div>

      <PffBioFillPanel fill={fill} />
      <FortyFillPanel fill={forty} />
      <SizeFillPanel fill={size} pool={sizePool} classes={sizeClasses} />

      {rankError && (
        <p className="text-red-400 text-xs mb-3" role="alert">{rankError}</p>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-800">
        <table className="text-sm border-collapse w-full">
          <thead>
            <tr className="bg-slate-900 text-xs text-slate-500 border-b border-slate-700">
              <th
                className="text-left py-2 px-3 font-medium whitespace-nowrap sticky left-0 bg-slate-900 z-10 border-r border-slate-800"
                style={shrinkStyle}
              >
                <button
                  onClick={() => toggleSort("name")}
                  className="text-slate-300 hover:text-white transition"
                >
                  Name{sortIndicator("name")}
                </button>
              </th>
              <th className={thShrink} style={shrinkStyle}>School</th>
              <th className={thShrink} style={shrinkStyle}>Conf</th>
              <th className={thShrink} style={shrinkStyle}>Height</th>
              <th className={thShrink} style={shrinkStyle}>Weight</th>
              <th className={thShrink} style={shrinkStyle}
                title="40-yard dash, read only: type it in Edit Bio, or Fill 40s. PD = pro day. ~ = projected, shown only (the speed floor counts real 40s)">40</th>
              <th className={thShrink} style={shrinkStyle}>Birthday</th>
              <th className={thShrink} style={shrinkStyle}>
                <button
                  onClick={() => toggleSort("draft_class_year")}
                  className="text-slate-500 hover:text-white transition"
                >
                  Projected Draft Year{sortIndicator("draft_class_year")}
                </button>
              </th>
              <th className={thShrink} style={shrinkStyle}>
                <button
                  onClick={() => toggleSort("eligible_thru_year")}
                  className="text-slate-500 hover:text-white transition"
                  title="The last draft he can enter: the year his college eligibility runs out (from PFF via Fill from PFF, or set by hand)"
                >
                  Eligible Thru{sortIndicator("eligible_thru_year")}
                </button>
              </th>
              <th className={thShrink} style={shrinkStyle}>Charting</th>
              <th className={thShrink} style={shrinkStyle}>
                <button
                  onClick={() => toggleSort("focus")}
                  className="text-slate-500 hover:text-white transition"
                  title="Focus Tag: charting priority (first filled from your 2027 Scouting Board sheet; edit it here)"
                >
                  Focus{sortIndicator("focus")}
                </button>
              </th>
              <th className={thShrink} style={shrinkStyle}>
                <button
                  onClick={() => toggleSort("watch")}
                  className="text-slate-500 hover:text-white transition"
                  title="Watch Score from your 2027 Scouting Board sheet. Sorts by its Watch Rank: highest score (watch first) at the top."
                >
                  Watch Score{sortIndicator("watch")}
                </button>
              </th>
              <th className={thShrink} style={shrinkStyle}>
                <button
                  onClick={() => toggleSort("personal_rank")}
                  className="text-slate-500 hover:text-white transition"
                >
                  Rank{sortIndicator("personal_rank")}
                </button>
              </th>
              <th className={thShrink} style={shrinkStyle} title="His best role bucket from the charting (read only; the Big Board's Role column)">Should Play</th>
              {/* Notes — width 100% claims all remaining space, forcing other columns to shrink to content */}
              <th
                className="text-left py-2 px-2 font-medium whitespace-nowrap"
                style={{ width: "100%" }}
              >
                Notes
              </th>
            </tr>
          </thead>
          <tbody className="bg-slate-950">
            {filteredSorted.map((p) => (
              <RosterRow
                key={p.id}
                p={p}
                fit={fits.get(p.id)}
                fitsReady={fitsReady}
                sizes={sizes}
                rank={effectiveRank(p)}
                onRankCommit={(raw) => commitRank(p.id, raw)}
                onDataChanged={onDataChanged}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
