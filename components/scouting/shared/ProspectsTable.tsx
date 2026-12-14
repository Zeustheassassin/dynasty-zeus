"use client";
// The Prospects list of one position (site revamp R18): one card, one toolbar, one table sorted from its headers.
// It replaces four near-copies (the WR, RB and TE lists and the QB hub's own), each a row of sort chips over a
// stack of pill rows. A position passes only what is its own: how many games a prospect has logged and its
// charted rates (a WR's open rate by coverage, an RB's success by run type, a QB's on-target by depth, a TE's
// open rate and blocking).
import { useMemo, useState, type ReactNode } from "react";
import { useConfirm } from "../../../lib/ConfirmContext";
import { supabase } from "../../../lib/supabaseclient";
import { buttonClass } from "../../ui/Button";
import { SEARCH_CLASS } from "../../ui/Segmented";
import ClassPicker from "./ClassPicker";
import type { ChartingDecision, Prospect, ProspectWithStats } from "../../../lib/types";
import { useRecruitIndex } from "../../../hooks/useRecruitIndex";
import { displayConference, isRedConference, lookupConference } from "../../../lib/scouting/schoolConferences";
import { BASE_YEAR, CLASS_YEARS } from "../../../lib/helpers/season";
import RecruitStarBadge from "../RecruitStarBadge";
import { DraftFocusChip } from "../FocusTagChip";
import { AllStarChip, ChartedGamesCount, CollegeStatusChip, ReadyPffGrade } from "../ProspectRowMeta";
import StatusFilterPicker from "../status/StatusFilterPicker";
import { passesStatusFilter, shownAllStar, shownOrSenior, statusCycle, type StatusFilter } from "../../../lib/scouting/collegeStatus";
import { draftFocusSortValue } from "../../../lib/scouting/focusTag";
import { draftFocus, inDraftWhy } from "../../../lib/scouting/declarationLists";
import { rankSortValue } from "../../../lib/scouting/readyToChart";
import { watchSortValue } from "../../../lib/scouting/watchRank";

export type ProspectsPosition = "QB" | "RB" | "WR" | "TE";

/** One of a position's charted rates: "74%" over "38/51". */
export interface ProspectRateColumn {
  id: string;
  label: string;
  /** What the rate is, for the header's hover note. */
  title: string;
  /** Made of count (open of routes, successes of runs); null or a zero count shows a dash. */
  read: (p: ProspectWithStats) => { made: number; count: number } | null | undefined;
}

/** A plain number column of the position's own (a WR's routes). */
export interface ProspectNumberColumn {
  id: string;
  label: string;
  title: string;
  read: (p: ProspectWithStats) => number | null | undefined;
}

const DECISION_DOT: Record<ChartingDecision, string> = {
  fully_charted: "bg-emerald-500",
  partial_chart: "bg-blue-400",
  charting:      "bg-amber-400",
  pending:       "bg-orange-400",
  not_charting:  "bg-red-500",
};
const DECISION_LABEL: Record<ChartingDecision, string> = {
  fully_charted: "Fully charted",
  partial_chart: "Partial chart",
  charting: "Charting",
  pending: "Undecided",
  not_charting: "Not charting",
};

type SortDir = "asc" | "desc";
const NO_VALUE = Number.MAX_SAFE_INTEGER;

interface Props {
  position: ProspectsPosition;
  /** This position's prospects, every class. */
  prospects: ProspectWithStats[];
  loading: boolean;
  /** The toolbar's left end: the position picker, then List / Data sheet (the hub's). */
  toolbarStart?: ReactNode;
  loggedGames: (p: ProspectWithStats) => number;
  /** Charted games per prospect ("6/8G"); null = unknown, logged only. */
  chartedGames: ReadonlyMap<string, number> | null;
  /** Ready-to-chart prospects' PFF grades (lib/scouting/readyToChart.ts), for the Rank sort. */
  readyGrades: ReadonlyMap<string, number | null> | null;
  numbers?: readonly ProspectNumberColumn[];
  rates: readonly ProspectRateColumn[];
  onSelectProspect: (p: ProspectWithStats) => void;
  onAddProspect: (data: Omit<Prospect, "id" | "user_id" | "created_at" | "updated_at">) => Promise<void>;
  onDataChanged: () => void;
  draftYearFilter: number | null;
  setDraftYearFilter: (y: number | null) => void;
}

const TH = "whitespace-nowrap px-3 py-2.5 text-[12px] font-semibold uppercase tracking-[.06em]";
const TD = "px-3 py-2.5 align-middle";
const FIELD = "h-11 w-full rounded-[9px] border border-line-strong bg-ground px-3 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none sm:h-[34px]";

export default function ProspectsTable({
  position, prospects, loading, toolbarStart, loggedGames, chartedGames, readyGrades, numbers = [], rates,
  onSelectProspect, onAddProspect, onDataChanged, draftYearFilter, setDraftYearFilter,
}: Props) {
  const confirm = useConfirm();
  const { matchProspect } = useRecruitIndex();
  const [sort, setSort] = useState<{ key: string; dir: SortDir }>({ key: "rank", dir: "asc" });
  const [search, setSearch] = useState("");
  // Declared / Returning / Transferred this cycle (migration 140): the chip after a name, and the filter.
  const [cycle] = useState(() => statusCycle(new Date()));
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [keyOpen, setKeyOpen] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", school: "", conference: "", draft_class_year: BASE_YEAR });

  const years = useMemo(() => Array.from(new Set(prospects.map((p) => p.draft_class_year))).sort((a, b) => a - b), [prospects]);

  // Each sortable column's value. Lower sorts first on the first tap unless the column opens high to low.
  const sorters = useMemo(() => {
    const m = new Map<string, { value: (p: ProspectWithStats) => number | string; first: SortDir }>([
      ["rank", { value: (p) => rankSortValue(p, readyGrades), first: "asc" }],
      ["name", { value: (p) => p.name ?? "", first: "asc" }],
      ["school", { value: (p) => p.school ?? "", first: "asc" }],
      ["focus", { value: (p) => draftFocusSortValue(p, draftFocus(p, cycle)), first: "asc" }],
      ["watch", { value: (p) => watchSortValue(p), first: "asc" }],
      ["games", { value: (p) => loggedGames(p), first: "desc" }],
      ["eligible", { value: (p) => p.eligible_thru_year ?? NO_VALUE, first: "asc" }],
      ["class", { value: (p) => p.draft_class_year ?? NO_VALUE, first: "asc" }],
    ]);
    for (const c of numbers) m.set(c.id, { value: (p) => c.read(p) ?? -1, first: "desc" });
    for (const c of rates) m.set(c.id, { value: (p) => { const r = c.read(p); return r && r.count > 0 ? r.made / r.count : -1; }, first: "desc" });
    return m;
  }, [readyGrades, loggedGames, numbers, rates, cycle]);

  const rows = useMemo(() => {
    let list = draftYearFilter ? prospects.filter((p) => p.draft_class_year === draftYearFilter) : prospects;
    const q = search.trim().toLowerCase();
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q) || (p.school ?? "").toLowerCase().includes(q));
    if (statusFilter !== "all") list = list.filter((p) => passesStatusFilter(p, statusFilter, cycle));
    const by = sorters.get(sort.key) ?? sorters.get("rank")!;
    return [...list].sort((a, b) => {
      const va = by.value(a), vb = by.value(b);
      const cmp = typeof va === "string" || typeof vb === "string" ? String(va).localeCompare(String(vb)) : va - vb;
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [prospects, draftYearFilter, search, statusFilter, cycle, sorters, sort]);

  const toggleSort = (key: string) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: sorters.get(key)?.first ?? "asc" }));

  async function deleteProspect(id: string) {
    await supabase.from("prospects").delete().eq("id", id);
    setConfirmDeleteId(null);
    onDataChanged();
  }

  async function handleAdd() {
    const name = form.name.trim();
    if (!name) { setAddError("A name is required."); return; }
    const dup = prospects.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
    if (dup) {
      const detail = `${dup.school || "no school"}, class of ${dup.draft_class_year}`;
      if (!(await confirm({ title: `A ${position} prospect named "${dup.name}" already exists`, body: `${detail}. Add another?`, confirmLabel: "Add anyway" }))) return;
    }
    setAddError(null);
    setSaving(true);
    await onAddProspect({
      name,
      school: form.school.trim(),
      conference: form.conference.trim(),
      position,
      draft_class_year: form.draft_class_year,
      height: "", weight: null, birthday: null,
      personal_rank: null, pff_rank: null, mock_draft_rank: null, drafttek_rank: null, pfn_rank: null,
      draft_round: null, draft_pick: null, draft_team: null,
      pre_draft_grade: null, post_draft_grade: null,
      should_play: "", will_play_pre: "", will_play_post: "",
      charting_decision: "pending", charting_notes: "", overall_rank: null,
    });
    setForm({ name: "", school: "", conference: "", draft_class_year: BASE_YEAR });
    setShowAdd(false);
    setSaving(false);
  }

  /** A header that sorts its column. `hide` holds the column back on narrow screens. */
  const th = (label: string, key: string, opts: { align?: "left" | "center" | "right"; title?: string; hide?: string } = {}) => {
    const active = sort.key === key;
    const align = opts.align === "left" ? "text-left" : opts.align === "right" ? "text-right" : "text-center";
    return (
      <th key={key} scope="col" title={opts.title} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
        className={`${TH} ${align} ${opts.hide ?? ""}`}>
        <button type="button" onClick={() => toggleSort(key)} className={`uppercase tracking-[.06em] hover:text-white ${active ? "text-ink" : "text-ink-3"}`}>
          {label}{active ? (sort.dir === "asc" ? "↑" : "↓") : ""}
        </button>
      </th>
    );
  };

  const empty = !loading && rows.length === 0;

  return (
    <section aria-label={`${position} prospects`} className="rounded-[14px] border border-line bg-card">
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3.5">
        {toolbarStart}
        <ClassPicker years={years} value={draftYearFilter} onChange={setDraftYearFilter} />
        <input
          className={`${SEARCH_CLASS} w-48`}
          aria-label="Search name or school"
          placeholder="Name or school"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <StatusFilterPicker value={statusFilter} onChange={setStatusFilter} />
        <span className="flex-1" />
        <span className="text-[13px] text-ink-3">{rows.length} {rows.length === 1 ? "prospect" : "prospects"}</span>
        <button type="button" aria-expanded={keyOpen} onClick={() => setKeyOpen((o) => !o)} className={`${buttonClass("secondary")} ${keyOpen ? "bg-selected" : ""}`}>Key</button>
        <button type="button" aria-expanded={showAdd} onClick={() => { setAddError(null); setShowAdd((s) => !s); }} className={buttonClass("primary")}>Add prospect</button>
      </div>

      {keyOpen && (
        <div className="grid gap-x-8 gap-y-4 border-t border-line px-4 py-4 text-[13px] text-ink-2 [grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr))]">
          <div>
            <h3 className="text-[14px] font-semibold text-ink">Charting</h3>
            <ul aria-label="Charting status" className="mt-2 space-y-1.5">
              {(Object.keys(DECISION_DOT) as ChartingDecision[]).map((k) => (
                <li key={k} className="flex items-center gap-2">
                  <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${DECISION_DOT[k]}`} />
                  {DECISION_LABEL[k]}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-[14px] font-semibold text-ink">Reading a row</h3>
            <p className="mt-2 leading-relaxed text-ink-3">
              Games 6/8G = 6 of his 8 logged games are charted (gold while some aren&apos;t). A red conference is Big Ten, Big 12,
              an Independent or FCS. PFF 78.1 in the Rank column is an unranked prospect with games logged and none charted:
              the Rank sort lists those after your ranked ones, by that grade. A chip after a name is his status this cycle:
              Declared, Returning, or a transfer&apos;s new school (Portal while he has none). Tap a header to sort by it.
            </p>
          </div>
        </div>
      )}

      {showAdd && (
        <div className="border-t border-line px-4 py-4">
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr))]">
            <input className={FIELD} aria-label="Player name" placeholder="Player name *" value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            <input className={FIELD} aria-label="School" placeholder="School" value={form.school}
              onChange={(e) => setForm((f) => ({ ...f, school: e.target.value }))}
              onBlur={() => {
                // His school's conference fills itself in when the box is still empty.
                if (form.conference.trim() === "") {
                  const auto = lookupConference(form.school);
                  if (auto) setForm((f) => ({ ...f, conference: auto }));
                }
              }} />
            <input className={FIELD} aria-label="Conference" placeholder="Conference" value={form.conference}
              onChange={(e) => setForm((f) => ({ ...f, conference: e.target.value }))} />
            <select className={FIELD} aria-label="Draft class" value={form.draft_class_year}
              onChange={(e) => setForm((f) => ({ ...f, draft_class_year: Number(e.target.value) }))}>
              {CLASS_YEARS.map((y) => <option key={y}>{y}</option>)}
            </select>
          </div>
          {addError && <p role="alert" className="mt-2 text-[13px] text-bad">{addError}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => { void handleAdd(); }} disabled={saving || !form.name.trim()} className={buttonClass("primary")}>
              {saving ? "Saving…" : `Add ${position}`}
            </button>
            <button type="button" onClick={() => setShowAdd(false)} className={buttonClass("ghost")}>Cancel</button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="border-t border-line px-4 py-12 text-center text-[14px] text-ink-3">Loading prospects…</p>
      ) : empty ? (
        <p className="border-t border-line px-4 py-12 text-center text-[14px] text-ink-3">
          {prospects.length === 0 ? `No ${position} prospects yet. Add one to get started.` : "No prospects match."}
        </p>
      ) : (
        // relative: the last header's screen-reader label is positioned absolutely, and would otherwise escape this
        // box's sideways scroll and widen a phone's page (the R16 gotcha).
        <div className="relative overflow-x-auto border-t border-line">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line">
                {th("Rank", "rank", { title: "Your position rank. Unranked prospects with games logged and none charted follow, by PFF grade; then the rest by last eligible year." })}
                <th scope="col" className={`${TH} text-left`} aria-sort={sort.key === "name" || sort.key === "school" ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                  <button type="button" onClick={() => toggleSort("name")} className={`uppercase tracking-[.06em] hover:text-white ${sort.key === "name" ? "text-ink" : "text-ink-3"}`}>
                    Player{sort.key === "name" ? (sort.dir === "asc" ? "↑" : "↓") : ""}
                  </button>
                  <span aria-hidden="true" className="mx-1.5 text-ink-3">·</span>
                  <button type="button" onClick={() => toggleSort("school")} className={`uppercase tracking-[.06em] hover:text-white ${sort.key === "school" ? "text-ink" : "text-ink-3"}`}>
                    School{sort.key === "school" ? (sort.dir === "asc" ? "↑" : "↓") : ""}
                  </button>
                </th>
                {th("Focus", "focus", { align: "left", hide: "hidden sm:table-cell", title: "Charting priority: In draft first (declared, an all-star invite, or a senior out of eligibility), then your Focus Tag, then Back (returning to college)" })}
                {th("Watch", "watch", { hide: "hidden xl:table-cell", title: "Watch Rank: which prospects' games to watch first" })}
                <th scope="col" className={`${TH} hidden text-left text-ink-3 md:table-cell`}>Charting</th>
                {th("Games", "games", { title: "Charted of logged games" })}
                {numbers.map((c) => th(c.label, c.id, { hide: "hidden lg:table-cell", title: c.title }))}
                {rates.map((c) => th(c.label, c.id, { hide: "hidden lg:table-cell", title: c.title }))}
                <th scope="col" className={`${TH} hidden text-center text-ink-3 xl:table-cell`} title="His recruiting stars, when he is matched to a recruit">Recruit</th>
                {th("Eligible", "eligible", { hide: "hidden md:table-cell", title: "Eligible thru: the last draft he can enter" })}
                {th("Class", "class", { hide: "hidden md:table-cell", title: "The draft class you have him in" })}
                <th scope="col" className={TH}><span className="sr-only">Delete</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const decision = (p.charting_decision ?? "pending") as ChartingDecision;
                const conf = displayConference({ conference: p.conference, school: p.school });
                const ready = readyGrades?.get(p.id) != null;
                return (
                  <tr key={p.id} onClick={() => { setConfirmDeleteId(null); onSelectProspect(p); }}
                    className="group cursor-pointer border-b border-line transition last:border-b-0 hover:bg-raised">
                    <td className={`${TD} w-[72px] text-center`}>
                      {p.personal_rank != null
                        ? <span className="font-display text-[18px] font-semibold leading-none tabular-nums text-ink">#{p.personal_rank}</span>
                        : ready ? <ReadyPffGrade id={p.id} position={p.position} ready={readyGrades} />
                        : <span className="text-ink-3">—</span>}
                    </td>
                    <td className={`${TD} min-w-[200px] text-left`}>
                      <span className="flex items-center gap-2">
                        <span aria-hidden="true" title={DECISION_LABEL[decision]} className={`h-2.5 w-2.5 shrink-0 rounded-full md:hidden ${DECISION_DOT[decision]}`} />
                        <span className="min-w-0">
                          <button type="button" onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(null); onSelectProspect(p); }}
                            className="block max-w-[320px] truncate text-left text-[14px] font-semibold text-ink underline-offset-2 hover:underline focus-visible:underline">
                            {p.name}
                          </button>
                          <span className="block max-w-[320px] truncate text-[12px] text-ink-3">
                            {p.school || "No school"}
                            {conf && <> · <span className={isRedConference(conf) ? "font-medium text-bad" : ""}>{conf}</span></>}
                          </span>
                        </span>
                        <CollegeStatusChip status={shownOrSenior(p, cycle)} />
                        <AllStarChip invite={shownAllStar(p, cycle)} />
                      </span>
                    </td>
                    <td className={`${TD} hidden text-left sm:table-cell`}><DraftFocusChip focus={draftFocus(p, cycle)} why={inDraftWhy(p, cycle)} tag={p.focus_tag} className="inline-flex" /></td>
                    <td className={`${TD} hidden text-center tabular-nums text-ink-2 xl:table-cell`}>{p.watch_rank != null ? `#${p.watch_rank}` : <span className="text-ink-3">—</span>}</td>
                    <td className={`${TD} hidden whitespace-nowrap text-left text-ink-2 md:table-cell`}>
                      <span aria-hidden="true" className={`mr-2 inline-block h-2.5 w-2.5 rounded-full ${DECISION_DOT[decision]}`} />
                      {DECISION_LABEL[decision]}
                    </td>
                    <td className={`${TD} text-center`}>
                      {loggedGames(p) > 0
                        ? <ChartedGamesCount logged={loggedGames(p)} charted={chartedGames ? (chartedGames.get(p.id) ?? 0) : null} className="text-[13px] text-ink-2" />
                        : <span className="text-ink-3">—</span>}
                    </td>
                    {numbers.map((c) => {
                      const v = c.read(p);
                      return <td key={c.id} className={`${TD} hidden text-center tabular-nums text-ink-2 lg:table-cell`}>{v != null && v > 0 ? v : <span className="text-ink-3">—</span>}</td>;
                    })}
                    {rates.map((c) => {
                      const r = c.read(p);
                      return (
                        <td key={c.id} className={`${TD} hidden text-center tabular-nums lg:table-cell`}>
                          {r && r.count > 0 ? (
                            <>
                              <span className="block font-semibold text-ink">{Math.round((r.made / r.count) * 100)}%</span>
                              <span className="block text-[12px] text-ink-3">{r.made}/{r.count}</span>
                            </>
                          ) : <span className="text-ink-3">—</span>}
                        </td>
                      );
                    })}
                    <td className={`${TD} hidden text-center xl:table-cell`}>
                      <RecruitStarBadge recruit={matchProspect({ name: p.name, position: p.position, draft_class_year: p.draft_class_year })} />
                    </td>
                    <td className={`${TD} hidden text-center tabular-nums text-ink-2 md:table-cell`}
                      title={p.eligible_thru_year != null ? `Eligible thru ${p.eligible_thru_year}: his college eligibility runs out, so the ${p.eligible_thru_year} draft is the last he can enter` : undefined}>
                      {p.eligible_thru_year ?? <span className="text-ink-3">—</span>}
                    </td>
                    <td className={`${TD} hidden text-center tabular-nums text-ink-3 md:table-cell`}>{p.draft_class_year}</td>
                    <td className={`${TD} w-[64px] text-right`}>
                      {confirmDeleteId === p.id ? (
                        <button type="button" onClick={(e) => { e.stopPropagation(); void deleteProspect(p.id); }} className={buttonClass("danger", "sm")}>Delete?</button>
                      ) : (
                        <button type="button" onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(p.id); }}
                          title="Delete prospect" aria-label={`Delete ${p.name}`}
                          className="grid h-8 w-8 place-items-center rounded-md text-ink-3 opacity-60 hover:bg-selected hover:text-bad hover:opacity-100 group-hover:opacity-100">
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
