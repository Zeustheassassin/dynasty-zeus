"use client";
// The Analysis tables (WR / RB / QB / TE). Site revamp R16: a Core / Expanded switch (Core shows the column groups
// the table names in `coreGroups`, Expanded every column; the user, S-4: "core and expanded views; my choice of
// columns"), and the sort, the view and the Min boxes are remembered on this device per table (V-11), like the
// site's other tables (components/ui/DataTable.tsx).
import { useRef, useCallback, useState, useEffect, useMemo } from "react";
import Segmented, { SEARCH_CLASS } from "../../ui/Segmented";
import Note from "../../ui/Note";
import { useRememberedState } from "../../../lib/hooks/useRememberedState";

export interface StatRow {
  id: string;
  name: string;
  [key: string]: number | string | null;
}

export interface ColDef {
  key: string;
  label: string;
  group: string;
  fmt?: "pct" | "pct0" | "count" | "dec1" | "dec2" | "plusMinus" | "name" | "yr";
  sticky?: boolean;
  width?: number;
  /** 1 = higher is better, -1 = lower is better, 0/undefined = no color */
  colorDir?: 1 | -1;
  tooltip?: string;
  /** Fixed value to show in the League footer row instead of the computed mean/total */
  leagueOverride?: number;
  /** Row field holding this cell's own tooltip (e.g. why a role match is what it is). */
  titleKey?: string;
  /** For pct / plusMinus columns: row field name holding the denominator (e.g. number of attempts).
   *  When set, the league total is sum(value*weight) / sum(weight), not mean of values.
   *  This produces a true global rate / play-weighted mean instead of average-of-averages. */
  weightBy?: string;
  /** For pct columns: row fields holding the rate's own counts (`hit` of `of`, e.g. 3 open of 5
   *  rated routes). The Compare tab shows them beside the % as "3/5", so a 100% on one rep reads
   *  differently from a 100% on 50. */
  counts?: { hit: string; of: string };
}

/** A "Min {label}" box next to the search bar that hides rows whose `key`
 *  value is below the number typed — e.g. only WRs with 100+ routes. */
export interface MinFilterDef {
  /** Row field holding a raw count (e.g. "routes"). */
  key: string;
  /** Shown as "Min {label}". */
  label: string;
}

interface Props {
  /** Names the table for its remembered sort, view and Min boxes ("scouting-wr"). */
  tableId: string;
  /** The column groups the Core view shows (the sticky name column always shows). None = no switch. */
  coreGroups?: readonly string[];
  cols: ColDef[];
  rows: StatRow[];
  defaultSortKey?: string;
  defaultSortDir?: "asc" | "desc";
  loading?: boolean;
  draftYearFilter?: number | null;
  onNameClick?: (id: string) => void;
  minFilters?: MinFilterDef[];
}

export function fmtVal(val: number | string | null, f?: ColDef["fmt"]): string {
  if (val == null) return "—";
  if (typeof val === "string") return val;
  if (isNaN(val)) return "—";
  switch (f) {
    case "pct":       return `${val.toFixed(1)}%`;
    case "pct0":      return `${Math.round(val)}%`;
    case "count":     return String(Math.round(val));
    case "dec1":      return val.toFixed(1);
    case "dec2":      return val.toFixed(2);
    case "plusMinus": return `${val >= 0 ? "+" : ""}${val.toFixed(1)}`;
    case "yr":        return String(Math.round(val));
    default:          return val.toFixed(1);
  }
}

interface Memory {
  sort: { key: string; dir: "asc" | "desc" } | null;
  view: "core" | "expanded";
  /** Typed text per Min box (kept as a string so the box can be cleared). */
  mins: Record<string, string>;
}
const NO_MEMORY: Memory = { sort: null, view: "core", mins: {} };

export default function StatsTableShell({
  tableId, coreGroups, cols: allCols, rows, defaultSortKey, defaultSortDir = "desc", loading, draftYearFilter, onNameClick, minFilters,
}: Props) {
  const [memory, setMemory] = useRememberedState<Memory>(`table:${tableId}`, NO_MEMORY);
  const hasViews = !!coreGroups && allCols.some((c) => !c.sticky && !coreGroups.includes(c.group));
  const view = hasViews ? memory.view ?? "core" : "expanded";
  // What shows: every column in Expanded; in Core the name and the core groups.
  const cols = useMemo(
    () => (view === "expanded" || !coreGroups ? allCols : allCols.filter((c) => c.sticky || coreGroups.includes(c.group))),
    [allCols, coreGroups, view],
  );
  const firstDataCol = allCols.find((c) => !c.sticky);
  // A remembered sort on a column the table no longer has falls back to the default.
  const remembered = memory.sort && allCols.some((c) => c.key === memory.sort?.key) ? memory.sort : null;
  const sortKey = remembered?.key ?? defaultSortKey ?? firstDataCol?.key ?? "";
  const sortDir = remembered?.dir ?? defaultSortDir;
  const [search, setSearch] = useState("");
  const minText = memory.mins ?? {};
  const setMinText = (key: string, value: string) => setMemory((m) => ({ ...m, mins: { ...(m.mins ?? {}), [key]: value } }));

  const topRef = useRef<HTMLDivElement>(null);
  const midRef = useRef<HTMLDivElement>(null);
  const botRef = useRef<HTMLDivElement>(null);

  const syncScroll = useCallback((src: HTMLDivElement, left: number) => {
    for (const r of [topRef, midRef, botRef]) {
      if (r.current && r.current !== src) r.current.scrollLeft = left;
    }
  }, []);

  useEffect(() => {
    const cleanup: (() => void)[] = [];
    for (const r of [topRef, midRef, botRef]) {
      const el = r.current;
      if (!el) continue;
      const h = () => syncScroll(el, el.scrollLeft);
      el.addEventListener("scroll", h, { passive: true });
      cleanup.push(() => el.removeEventListener("scroll", h));
    }
    return () => cleanup.forEach((f) => f());
  }, [syncScroll]);

  // Filter. Like search, the min filters only hide rows — the League footer and
  // the color scale still come from every row.
  const activeMins = (minFilters ?? [])
    .map((f) => ({ key: f.key, min: Number(minText[f.key]) }))
    .filter((m) => Number.isFinite(m.min) && m.min > 0);
  const filtered = rows.filter((r) => {
    if (draftYearFilter && r.yr !== draftYearFilter) return false;
    for (const { key, min } of activeMins) {
      const v = r[key];
      if (typeof v !== "number" || !(v >= min)) return false;
    }
    return !search || (r.name as string).toLowerCase().includes(search.toLowerCase());
  });

  // Sort — nulls always last
  const sorted = [...filtered].sort((a, b) => {
    const av = a[sortKey], bv = b[sortKey];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === "string" && typeof bv === "string")
      return sortDir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
    const diff = (av as number) < (bv as number) ? -1 : 1;
    return sortDir === "asc" ? diff : -diff;
  });

  // Column group metadata
  const groupSpans: { group: string; span: number }[] = [];
  const groupIndexByKey: Record<string, number> = {};
  const firstInGroupKeys = new Set<string>();
  {
    let gIdx = -1;
    let lastGroup = "";
    for (const c of cols) {
      if (c.group !== lastGroup) {
        gIdx++;
        lastGroup = c.group;
        groupSpans.push({ group: c.group, span: 1 });
        firstInGroupKeys.add(c.key);
      } else {
        groupSpans[groupSpans.length - 1].span++;
      }
      groupIndexByKey[c.key] = gIdx;
    }
  }

  // Per-column min/max for span calculation — always from ALL rows so span is stable
  const colRange = useMemo(() => {
    const r: Record<string, { min: number; max: number }> = {};
    for (const c of allCols) {
      if (!c.colorDir) continue;
      let min = Infinity, max = -Infinity;
      for (const row of rows) {
        const v = row[c.key];
        if (typeof v === "number" && !isNaN(v)) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
      if (min !== Infinity) r[c.key] = { min, max };
    }
    return r;
  }, [allCols, rows]);

  // League totals/averages — always computed from ALL rows (true league baseline)
  const leagueTotals = useMemo(() => {
    const result: Record<string, number | null> = {};
    for (const c of allCols) {
      if (c.fmt === "yr" || c.fmt === "name" || c.sticky) { result[c.key] = null; continue; }
      if (c.leagueOverride !== undefined) { result[c.key] = c.leagueOverride; continue; }
      // Weighted average for pct / plusMinus columns with a denominator:
      // sum(value*weight) / sum(weight). For pct columns this gives a true global
      // rate; for plusMinus (AAE) columns it gives the play-weighted league mean,
      // which the math guarantees ≈ 0 when every QB's plays feed the baseline.
      // Falls through to plain mean if the denominator field isn't on any row.
      if (c.weightBy && (c.fmt === "pct" || c.fmt === "plusMinus")) {
        let weightedSum = 0;
        let totalWeight = 0;
        for (const row of rows) {
          const pct = row[c.key];
          const weight = row[c.weightBy];
          if (typeof pct === "number" && !isNaN(pct) && typeof weight === "number" && !isNaN(weight) && weight > 0) {
            weightedSum += pct * weight;
            totalWeight += weight;
          }
        }
        if (totalWeight > 0) {
          result[c.key] = parseFloat((weightedSum / totalWeight).toFixed(1));
          continue;
        }
        // fall through to mean fallback
      }
      const vals = rows.map((r) => r[c.key]).filter((v): v is number => typeof v === "number" && !isNaN(v));
      if (vals.length === 0) { result[c.key] = null; continue; }
      if (c.fmt === "count") {
        // Raw count columns: show total
        result[c.key] = vals.reduce((s, v) => s + v, 0);
      } else {
        // Pct / dec1 / dec2 / plusMinus without a weightBy: fall back to mean
        result[c.key] = parseFloat((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(c.fmt === "dec2" ? 2 : 1));
      }
    }
    return result;
  }, [allCols, rows]);

  function cellColor(c: ColDef, val: number | string | null): string {
    if (!c.colorDir || typeof val !== "number" || isNaN(val)) return "";
    const range = colRange[c.key];
    const avg = leagueTotals[c.key];
    if (!range || range.max === range.min || typeof avg !== "number") return "";
    const span = range.max - range.min;
    const delta = ((val - avg) / span) * c.colorDir;
    if (delta >= 0.2) return "text-emerald-400";
    if (delta >= 0.05) return "text-emerald-300";
    if (delta <= -0.2) return "text-red-400";
    if (delta <= -0.05) return "text-red-300";
    return "text-slate-200";
  }

  function handleSort(key: string) {
    setMemory((m) => ({ ...m, sort: sortKey === key ? { key, dir: sortDir === "asc" ? "desc" : "asc" } : { key, dir: "desc" } }));
  }
  const coreNote = coreGroups ? `Core: ${coreGroups.filter((g) => allCols.some((c) => c.group === g)).map((g) => (g === "Identity" ? "name, class and sample" : g)).join(", ")}.\nExpanded: every column.` : "";

  const declaredWidth = cols.reduce((s, c) => s + (c.width ?? 72), 0);

  // Cells use minWidth (soft), so content can push the table wider than the
  // declared total. The top/bottom proxy scrollbars need the *actual* rendered
  // width to scroll all the way to the last column, otherwise rightmost
  // columns get clipped.
  const [actualWidth, setActualWidth] = useState(declaredWidth);
  useEffect(() => {
    const el = midRef.current;
    if (!el) return;
    const update = () => setActualWidth(Math.max(el.scrollWidth, declaredWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const tbl = el.querySelector("table");
    if (tbl) ro.observe(tbl);
    return () => ro.disconnect();
  }, [declaredWidth, cols, rows]);
  const totalWidth = actualWidth;

  // Group separator + alternating tint helpers
  function groupSepClass(key: string): string {
    if (!firstInGroupKeys.has(key)) return "";
    const gIdx = groupIndexByKey[key];
    if (gIdx === 0) return ""; // no separator before Identity group
    return "border-l-2 border-slate-600";
  }

  function thGroupClass(group: string, isFirst: boolean, gIdx: number): string {
    const sep = isFirst && gIdx > 0 ? "border-l-2 border-slate-600" : "";
    const tint = gIdx % 2 === 1 ? "bg-slate-900/80" : "bg-slate-950";
    return `px-2 py-1 text-center text-xs font-semibold uppercase tracking-wide ${
      group === "Raw" ? "text-slate-500" : "text-slate-400"
    } ${sep} ${tint}`;
  }

  return (
    <div className="space-y-2">
      {/* Search bar — wraps on a phone, where search + the Min boxes + the
          count don't fit one line (TE has two Min boxes). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <input
          type="text"
          placeholder="Search player..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${SEARCH_CLASS} w-52`}
          aria-label="Search players"
        />
        {minFilters?.map((f) => (
          <label key={f.key} className="flex items-center gap-1.5 text-xs text-slate-400 whitespace-nowrap">
            Min {f.label}
            <input
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              placeholder="0"
              value={minText[f.key] ?? ""}
              onChange={(e) => setMinText(f.key, e.target.value)}
              className={`${SEARCH_CLASS} w-20 min-w-0`}
            />
          </label>
        ))}
        <span className="text-xs text-slate-500 whitespace-nowrap">{sorted.length} player{sorted.length !== 1 ? "s" : ""}</span>
        {hasViews && (
          <span className="ml-auto inline-flex items-center gap-1.5">
            <Segmented
              label="Columns"
              value={view}
              onChange={(v) => setMemory((m) => ({ ...m, view: v }))}
              options={[{ id: "core", label: "Core" }, { id: "expanded", label: "Expanded" }]}
            />
            <Note label="What Core and Expanded show" heading="Core and Expanded" align="right">{coreNote}</Note>
          </span>
        )}
      </div>

      {/* Top scrollbar — proxy that scrolls the middle table div via syncScroll.
          Thin styling matches the bottom proxy so only one visual bar shows on
          each side; the middle div hides its own native scrollbar below. */}
      <div
        ref={topRef}
        className="overflow-x-auto [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-track]:bg-slate-900 [&::-webkit-scrollbar-thumb]:bg-slate-600 [&::-webkit-scrollbar-thumb]:rounded hover:[&::-webkit-scrollbar-thumb]:bg-slate-400"
        aria-hidden="true"
      >
        <div style={{ width: totalWidth, height: 1 }} />
      </div>

      {/* Table — native scrollbar hidden so the only visible bars are the
          top + bottom proxies, all kept in sync. */}
      <div
        ref={midRef}
        className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <table className="border-collapse text-xs" style={{ minWidth: totalWidth }}>
          <thead>
            {/* Group header row */}
            <tr>
              {groupSpans.map(({ group, span }, gi) => (
                <th
                  key={group}
                  colSpan={span}
                  className={thGroupClass(group, true, gi)}
                >
                  {group === "Identity" ? "" : group}
                </th>
              ))}
            </tr>
            {/* Column header row */}
            <tr className="border-y border-slate-700">
              {cols.map((c) => {
                const gIdx = groupIndexByKey[c.key];
                const bgClass = gIdx % 2 === 1 ? "bg-slate-900" : "bg-slate-950";
                return (
                  <th
                    key={c.key}
                    onClick={() => handleSort(c.key)}
                    title={c.tooltip ?? c.label}
                    style={{ minWidth: c.width ?? 72 }}
                    className={[
                      "px-2 py-1.5 text-left font-medium whitespace-nowrap cursor-pointer select-none transition",
                      sortKey === c.key ? "text-white" : "text-slate-400 hover:text-slate-200",
                      c.sticky ? `sticky left-0 z-20 ${bgClass} shadow-[2px_0_4px_rgba(0,0,0,0.5)]` : bgClass,
                      groupSepClass(c.key),
                    ].join(" ")}
                  >
                    {c.label}
                    {sortKey === c.key && (
                      <span className="ml-0.5 text-gold">{sortDir === "asc" ? "↑" : "↓"}</span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={cols.length} className="px-4 py-10 text-center text-slate-500">
                  Loading stats...
                </td>
              </tr>
            )}
            {!loading && sorted.length === 0 && (
              <tr>
                <td colSpan={cols.length} className="px-4 py-10 text-center text-slate-500">
                  No data
                </td>
              </tr>
            )}
            {!loading && sorted.map((row, ri) => (
              <tr
                key={row.id}
                className={ri % 2 === 0 ? "hover:bg-slate-700/30" : "hover:bg-slate-700/30"}
              >
                {cols.map((c) => {
                  const rawVal = row[c.key];
                  const display = fmtVal(rawVal, c.fmt);
                  const color = typeof rawVal === "number" ? cellColor(c, rawVal) : "";
                  const gIdx = groupIndexByKey[c.key];
                  const cellTitle = c.titleKey ? row[c.titleKey] : null;
                  const baseBg = ri % 2 === 0
                    ? (gIdx % 2 === 1 ? "bg-slate-800/40" : "bg-slate-900/40")
                    : (gIdx % 2 === 1 ? "bg-slate-800/20" : "bg-slate-900/10");
                  return (
                    <td
                      key={c.key}
                      title={typeof cellTitle === "string" ? cellTitle : undefined}
                      className={[
                        "px-2 py-1.5 whitespace-nowrap",
                        c.sticky
                          ? "sticky left-0 z-10 bg-slate-900 shadow-[2px_0_4px_rgba(0,0,0,0.5)] font-medium text-white"
                          : `${baseBg} ${color || "text-slate-300"}`,
                        groupSepClass(c.key),
                      ].join(" ")}
                    >
                      {c.sticky && onNameClick ? (
                        <button
                          onClick={() => onNameClick(row.id)}
                          className="text-left hover:text-blue-400 transition-colors"
                        >
                          {display}
                        </button>
                      ) : display}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>

          {/* League totals footer */}
          {!loading && rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-blue-800/60">
                {cols.map((c) => {
                  const val = leagueTotals[c.key];
                  const isName = c.sticky;
                  const isCount = c.fmt === "count";
                  const display = isName
                    ? "League"
                    : c.fmt === "yr"
                    ? "—"
                    : fmtVal(val, c.fmt);
                  const label = isCount && !isName ? "total" : "";
                  const gIdx = groupIndexByKey[c.key];
                  const bgClass = gIdx % 2 === 1 ? "bg-slate-900/80" : "bg-slate-900/60";
                  return (
                    <td
                      key={c.key}
                      title={label}
                      className={[
                        "px-2 py-2 whitespace-nowrap font-semibold",
                        c.sticky
                          ? "sticky left-0 z-10 bg-slate-900 text-blue-300 shadow-[2px_0_4px_rgba(0,0,0,0.5)]"
                          : `${bgClass} text-blue-300/80`,
                        groupSepClass(c.key),
                      ].join(" ")}
                    >
                      {display}
                      {label && <span className="ml-0.5 text-blue-400/40 text-[12px]">Σ</span>}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Bottom scrollbar — same thin styling as the top proxy. */}
      <div
        ref={botRef}
        className="overflow-x-auto [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-track]:bg-slate-900 [&::-webkit-scrollbar-thumb]:bg-slate-600 [&::-webkit-scrollbar-thumb]:rounded hover:[&::-webkit-scrollbar-thumb]:bg-slate-400"
        aria-hidden="true"
      >
        <div style={{ width: totalWidth, height: 1 }} />
      </div>
    </div>
  );
}
