"use client";
import { useConfirm, useNotice } from "../../lib/ConfirmContext";
import { buttonClass } from "../ui/Button";
import { useMemo, useState, type ReactNode } from "react";
import ClassPicker from "./shared/ClassPicker";
import { BLURB, CARD, SUBTITLE, TOOLBAR } from "./shared/look";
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
  const inp = "h-8 rounded-[7px] border border-transparent bg-transparent px-1.5 text-[13px] text-ink hover:border-line-strong focus:border-ink-3 focus:bg-ground focus:outline-none";
  // Same as `inp` plus spinner-button removal so number inputs aren't padded by browser-default arrows.
  const inpNum = `${inp} w-14 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`;
  const sel = "h-8 cursor-pointer rounded-[7px] border border-transparent bg-card px-1 text-[13px] text-ink hover:border-line-strong focus:border-ink-3 focus:bg-ground focus:outline-none group-hover:bg-raised";
  const inpFull = `${inp} w-full min-w-[12rem]`;
  const tdShrink = "whitespace-nowrap border-b border-line px-1.5 py-1 group-hover:bg-raised";
  // A read-only cell: lined up with the text inside the boxes beside it.
  const tdText = "whitespace-nowrap border-b border-line px-3 py-1 text-[13px] group-hover:bg-raised";

  return (
    <tr className={`group transition ${saving ? "opacity-50" : ""}`}>
      {/* Name: stays in view while the sheet scrolls sideways */}
      <td title={p.name} className="sticky left-0 z-10 max-w-[10rem] truncate whitespace-nowrap border-b border-r border-line bg-card px-4 py-2 text-[14px] font-semibold text-ink group-hover:bg-raised sm:max-w-none">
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
            className="ml-0.5 rounded-[6px] border border-hue-violet/40 bg-hue-violet/[.12] px-1.5 py-0.5 text-[12px] font-semibold text-hue-violet hover:border-hue-violet">
            {measured}
          </button>
        )}
      </td>

      {/* 40: read only (Edit Bio or Fill 40s); a projection greyed with ~ */}
      {(() => {
        const f = fortyDisplay(p);
        return (
          <td className={`${tdText} tabular-nums ${f?.projected ? "italic text-ink-3" : "text-ink-2"}`} title={f?.title}>
            {f?.text ?? <span className="text-ink-3">—</span>}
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
      <td className={`${tdText} text-right tabular-nums text-ink-2`}>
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
      <td className={tdText}>
        <ShouldPlayText fit={fit} ready={fitsReady} earlier={p.should_play} />
      </td>

      {/* Notes: takes the width that is left */}
      <td className="border-b border-line px-1.5 py-1 group-hover:bg-raised">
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
  /** The toolbar's left end: the position picker, then List / Data sheet (the hub's). */
  toolbarStart?: ReactNode;
}

// Shrink-to-content: width: 1px + white-space: nowrap forces the column to its content width.
const thShrink = "whitespace-nowrap border-b border-line px-2.5 py-2.5 text-left text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3";
const shrinkStyle = { width: "1px" } as const;

export default function ProspectRosterSheet({ prospects, rolePos, overviewData, onDataChanged, toolbarStart }: Props) {
  const confirm = useConfirm();
  const notice = useNotice();
  const { fits, ready: fitsReady } = usePositionRoleFits(rolePos, overviewData);
  const [sortKey, setSortKey] = useState<SortKey>("personal_rank");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [yearFilter, setYearFilter] = useState<number | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  // The four fills (PFF, 40s, measured sizes, conferences) sit behind Fill, each with what it does written out.
  const [fillOpen, setFillOpen] = useState(false);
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

  const sortHead = (k: SortKey, label: string, title?: string) => (
    <button type="button" onClick={() => toggleSort(k)} title={title}
      className={`uppercase tracking-[.06em] hover:text-white ${sortKey === k ? "text-ink" : "text-ink-3"}`}>
      {label}{sortIndicator(k)}
    </button>
  );
  const shownCount = filteredSorted.length;

  return (
    <section aria-label={`${rolePos} data sheet`} className={CARD}>
      <div className={TOOLBAR}>
        {toolbarStart}
        <ClassPicker years={years} value={yearFilter} onChange={setYearFilter} />
        <span className="flex-1" />
        <span className="text-[13px] text-ink-3">{shownCount} {shownCount === 1 ? "prospect" : "prospects"}</span>
        <button type="button" aria-expanded={fillOpen} onClick={() => setFillOpen((o) => !o)}
          className={`${buttonClass("secondary")} ${fillOpen ? "bg-selected" : ""}`}>
          Fill
        </button>
      </div>

      {fillOpen && (
        <div className="grid gap-x-8 gap-y-5 border-t border-line px-4 py-4 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]">
          <div>
            <h3 className={SUBTITLE}>From PFF</h3>
            <p className={`mt-1 ${BLURB}`}>
              Height, weight (unless measured), birthday and Eligible Thru for the {shownCount} shown. New prospects are linked to PFF first.
              You review every change before it&apos;s saved.
            </p>
            <button type="button" onClick={() => fill.start(filteredSorted)} disabled={fillBusy || shownCount === 0}
              className={`mt-2 ${buttonClass("secondary", "sm")}`}>
              {fillBusy ? "Filling…" : "Fill from PFF"}
            </button>
          </div>
          <div>
            <h3 className={SUBTITLE}>40 times</h3>
            <p className={`mt-1 ${BLURB}`}>
              For the {shownCount} {rolePos}{shownCount === 1 ? "" : "s"} shown: the combine&apos;s official times and weigh-ins once that class&apos;s combine is out (early March of its
              draft year; they count in the RB speed floor), and WalterFootball&apos;s projections for the players it ranks (shown only, never counted).
            </p>
            <button type="button" onClick={() => forty.start(filteredSorted, rolePos)} disabled={fortyBusy || shownCount === 0}
              className={`mt-2 ${buttonClass("secondary", "sm")}`}>
              {fortyBusy ? "Reading 40s…" : "Fill 40s"}
            </button>
          </div>
          <div>
            <h3 className={SUBTITLE}>Measured sizes</h3>
            <p className={`mt-1 ${BLURB}`}>
              Measured heights and weights for every QB, RB, WR and TE in the {sizeClasses} class(es): the combine from nflverse, or a pasted
              Senior Bowl / Shrine Bowl / pro day / all-star list. They replace the listed size, and Fill from PFF leaves them alone.
            </p>
            <button type="button" onClick={size.open} disabled={sizeBusy || sizePool.length === 0}
              className={`mt-2 ${buttonClass("secondary", "sm")}`}>
              {sizeBusy ? "Reading sizes…" : "Measured sizes"}
            </button>
          </div>
          <div>
            <h3 className={SUBTITLE}>Conferences</h3>
            <p className={`mt-1 ${BLURB}`}>
              Overwrite Conference for every prospect whose school is in the school → conference map. Asks first.
            </p>
            <button type="button" onClick={autofillConferences} disabled={bulkSaving}
              className={`mt-2 ${buttonClass("secondary", "sm")}`}>
              {bulkSaving ? "Updating…" : "Auto-fill Conferences"}
            </button>
          </div>
        </div>
      )}

      <PffBioFillPanel fill={fill} />
      <FortyFillPanel fill={forty} />
      <SizeFillPanel fill={size} pool={sizePool} classes={sizeClasses} />

      {rankError && (
        <p className="border-t border-line px-4 py-3 text-[13px] text-bad" role="alert">{rankError}</p>
      )}

      {prospects.length === 0 ? (
        <p className="border-t border-line px-4 py-12 text-center text-[14px] text-ink-3">No prospects added yet.</p>
      ) : (
      <div className="relative overflow-x-auto border-t border-line">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr>
              <th
                scope="col"
                className={`${thShrink} sticky left-0 z-10 border-r bg-card px-4`}
                style={shrinkStyle}
                aria-sort={sortKey === "name" ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
              >
                {sortHead("name", "Name")}
              </th>
              <th scope="col" className={thShrink} style={shrinkStyle}>School</th>
              <th scope="col" className={thShrink} style={shrinkStyle}>Conf</th>
              <th scope="col" className={thShrink} style={shrinkStyle}>Height</th>
              <th scope="col" className={thShrink} style={shrinkStyle}>Weight</th>
              <th scope="col" className={thShrink} style={shrinkStyle}
                title="40-yard dash, read only: type it in Edit Bio, or Fill 40s. PD = pro day. ~ = projected, shown only (the speed floor counts real 40s)">40</th>
              <th scope="col" className={thShrink} style={shrinkStyle}>Birthday</th>
              <th scope="col" className={thShrink} style={shrinkStyle}>{sortHead("draft_class_year", "Draft year", "Projected draft year")}</th>
              <th scope="col" className={thShrink} style={shrinkStyle}>
                {sortHead("eligible_thru_year", "Eligible thru", "The last draft he can enter: the year his college eligibility runs out (from PFF via Fill from PFF, or set by hand)")}
              </th>
              <th scope="col" className={thShrink} style={shrinkStyle}>Charting</th>
              <th scope="col" className={thShrink} style={shrinkStyle}>
                {sortHead("focus", "Focus", "Focus Tag: charting priority (first filled from your 2027 Scouting Board sheet; edit it here)")}
              </th>
              <th scope="col" className={thShrink} style={shrinkStyle}>
                {sortHead("watch", "Watch score", "Watch Score from your 2027 Scouting Board sheet. Sorts by its Watch Rank: highest score (watch first) at the top.")}
              </th>
              <th scope="col" className={thShrink} style={shrinkStyle}>{sortHead("personal_rank", "Rank")}</th>
              <th scope="col" className={thShrink} style={shrinkStyle} title="His best role bucket from the charting (read only; the Big Board's Role column)">Should play</th>
              {/* Notes: width 100% claims the space that is left, so the other columns shrink to their content */}
              <th scope="col" className={thShrink} style={{ width: "100%" }}>Notes</th>
            </tr>
          </thead>
          <tbody>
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
      )}
    </section>
  );
}
