"use client";
import { useEffect, useMemo, useState } from "react";
import Tabs from "../../ui/Tabs";
import { buttonClass } from "../../ui/Button";
import { CARD, FIELD, LABEL } from "../shared/look";
import type { Prospect, ProspectWithStats, ScoutingGame, RBPlay, QBPlay, TEPlay } from "../../../lib/types";
import { fmtVal, type ColDef, type StatRow } from "./StatsTableShell";
import { RB_STAT_COLS, buildRBStatRows } from "./RBStatsTable";
import { QB_STAT_COLS, buildQBStatRows } from "./QBStatsTable";
import { TE_STAT_COLS, buildTEStatRows } from "./TEStatsTable";
import { WR_STAT_COLS, buildWRStatRows } from "./WRStatsTable";
import type { LoadPositionPlaysFn } from "../../ScoutingHub";
import type { PffTotals } from "../../../lib/pff/totals";
import type { GradingData } from "../../../lib/scouting/aeComponents";
import { tagValuesFor } from "./tagCols";
import { contextExtras } from "./contextCols";

// A % row's counts as "3/5" (ColDef.counts), or null when the column has none
// or nothing was rated.
function countsText(row: StatRow, c: ColDef): string | null {
  if (!c.counts) return null;
  const hit = row[c.counts.hit];
  const of = row[c.counts.of];
  return typeof hit === "number" && typeof of === "number" && of > 0 ? `${hit}/${of}` : null;
}

type PositionTab = "QB" | "RB" | "WR" | "TE";
const POSITIONS: PositionTab[] = ["QB", "RB", "WR", "TE"];
const POSITION_LABELS: Record<PositionTab, string> = {
  QB: "Quarterback",
  RB: "Running Back",
  WR: "Wide Receiver",
  TE: "Tight End",
};

interface Props {
  prospects: Prospect[];
  prospectsWithStats: ProspectWithStats[];
  games: ScoutingGame[];
  rbPlays: RBPlay[];
  qbPlays: QBPlay[];
  tePlays: TEPlay[];
  loadPositionPlays: LoadPositionPlaysFn;
  loading?: boolean;
  /** PFF over each prospect's charted games. */
  pffTotals?: Map<string, PffTotals>;
  /** PFF rows and migration-064 views (the WR tag stats read its tag cells). */
  gradingData?: GradingData;
}

function ProspectPicker({
  label, prospect, onSelect, options, excludeId,
}: {
  label: string;
  prospect: Prospect | null;
  onSelect: (p: Prospect | null) => void;
  options: Prospect[];
  excludeId?: string;
}) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 1) return options.filter((p) => p.id !== excludeId).slice(0, 8);
    return options.filter((p) => p.id !== excludeId && p.name.toLowerCase().includes(q)).slice(0, 8);
  }, [query, options, excludeId]);

  if (prospect) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0">
          <p className={LABEL}>{label}</p>
          <p className="mt-0.5 truncate text-[16px] font-semibold text-ink">{prospect.name}</p>
          <p className="truncate text-[12px] text-ink-3">{prospect.school || "No school"} · {prospect.draft_class_year}</p>
        </div>
        <button type="button" onClick={() => onSelect(null)} className={`shrink-0 ${buttonClass("secondary", "sm")}`}>Change</button>
      </div>
    );
  }

  return (
    <div className="px-4 py-3.5">
      <p className={LABEL}>{label}</p>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search prospect"
        className={`mt-1.5 w-full ${FIELD}`}
        aria-label={`Search for ${label.toLowerCase()}`}
      />
      {results.length > 0 && (
        <ul className="mt-2 max-h-64 overflow-y-auto rounded-[9px] border border-line">
          {results.map((p) => (
            <li key={p.id} className="border-b border-line last:border-b-0">
              <button
                type="button"
                onClick={() => { onSelect(p); setQuery(""); }}
                className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-[13px] text-ink hover:bg-raised sm:min-h-9"
              >
                <span className="truncate font-medium">{p.name}</span>
                <span className="shrink-0 text-[12px] text-ink-3">{p.school} · {p.draft_class_year}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function CompareProspectsTab({
  prospects, prospectsWithStats, games, rbPlays, qbPlays, tePlays, loadPositionPlays, loading, pffTotals, gradingData,
}: Props) {
  const [position, setPosition] = useState<PositionTab>("WR");
  const [prospectA, setProspectA] = useState<Prospect | null>(null);
  const [prospectB, setProspectB] = useState<Prospect | null>(null);

  useEffect(() => {
    if (position === "RB" || position === "QB" || position === "TE") loadPositionPlays(position);
  }, [position, loadPositionPlays]);

  const handlePositionChange = (pos: PositionTab) => {
    setPosition(pos);
    setProspectA(null);
    setProspectB(null);
  };

  // The tag-only stats, from whatever plays (and WR tag cells) are loaded.
  const tags = useMemo(
    () => tagValuesFor({ games, qbPlays, rbPlays, tePlays, wrTagRows: gradingData?.routeTagCells ?? [] }),
    [games, qbPlays, rbPlays, tePlays, gradingData],
  );
  // Game context (Stage 5).
  const extras = useMemo(() => contextExtras(prospects, games, gradingData?.context), [prospects, games, gradingData]);
  const { cols, rows } = useMemo((): { cols: ColDef[]; rows: StatRow[] } => {
    switch (position) {
      case "RB": return { cols: RB_STAT_COLS, rows: buildRBStatRows(prospects, games, rbPlays, pffTotals, tags, extras) };
      case "QB": return { cols: QB_STAT_COLS, rows: buildQBStatRows(prospects, games, qbPlays, pffTotals, tags, extras) };
      case "TE": return { cols: TE_STAT_COLS, rows: buildTEStatRows(prospects, games, tePlays, pffTotals, tags, extras) };
      default:   return { cols: WR_STAT_COLS, rows: buildWRStatRows(prospectsWithStats, pffTotals, tags, extras) };
    }
  }, [position, prospects, prospectsWithStats, games, rbPlays, qbPlays, tePlays, pffTotals, tags, extras]);

  const positionProspects = useMemo(
    () => prospects.filter((p) => p.position === position),
    [prospects, position],
  );

  const rowA = prospectA ? rows.find((r) => r.id === prospectA.id) ?? null : null;
  const rowB = prospectB ? rows.find((r) => r.id === prospectB.id) ?? null : null;

  // Group columns (skip the sticky "name" identity column — shown in the header instead).
  const groups = useMemo(() => {
    const dataCols = cols.filter((c) => c.fmt !== "name");
    const byGroup = new Map<string, ColDef[]>();
    for (const c of dataCols) {
      if (!byGroup.has(c.group)) byGroup.set(c.group, []);
      byGroup.get(c.group)!.push(c);
    }
    return [...byGroup.entries()];
  }, [cols]);

  return (
    <div className="mx-auto max-w-4xl">
      <Tabs small label="Compare positions" className="mb-4" active={position} onSelect={handlePositionChange}
        tabs={POSITIONS.map((pos) => ({ id: pos, label: POSITION_LABELS[pos], short: pos }))} />

      {/* One card: the two prospects side by side, then their numbers group by group. */}
      <section aria-label={`Compare ${POSITION_LABELS[position]}s`} className={CARD}>
        <div className="grid grid-cols-1 sm:grid-cols-2">
          <ProspectPicker label="Prospect A" prospect={prospectA} onSelect={setProspectA} options={positionProspects} excludeId={prospectB?.id} />
          <div className="border-t border-line sm:border-l sm:border-t-0">
            <ProspectPicker label="Prospect B" prospect={prospectB} onSelect={setProspectB} options={positionProspects} excludeId={prospectA?.id} />
          </div>
        </div>

        {loading && <p className="border-t border-line px-4 py-12 text-center text-[14px] text-ink-3">Loading stats…</p>}

        {!loading && rowA && rowB && (
          <div className="border-t border-line">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center border-b border-line bg-raised px-4 py-2.5">
              <span className="truncate text-left text-[14px] font-semibold text-ink">{prospectA!.name}</span>
              <span className="px-3 text-[12px] uppercase tracking-[.08em] text-ink-3">vs</span>
              <span className="truncate text-right text-[14px] font-semibold text-ink">{prospectB!.name}</span>
            </div>
            <div className="max-h-[65vh] overflow-y-auto">
              {groups.map(([group, groupCols]) => (
                <div key={group}>
                  <div className={`border-b border-line px-4 pb-1.5 pt-3 ${LABEL}`}>
                    {group}
                  </div>
                  {groupCols.map((c) => {
                    const va = rowA[c.key];
                    const vb = rowB[c.key];
                    // Counts sit on the inner edge of each side, next to the label.
                    const ca = countsText(rowA, c);
                    const cb = countsText(rowB, c);
                    const numA = typeof va === "number" && !isNaN(va) ? va : null;
                    const numB = typeof vb === "number" && !isNaN(vb) ? vb : null;
                    let betterSide: "a" | "b" | null = null;
                    if (c.colorDir && numA != null && numB != null && numA !== numB) {
                      betterSide = (numA > numB) === (c.colorDir === 1) ? "a" : "b";
                    }
                    return (
                      <div key={c.key} className="grid grid-cols-[1fr_auto_1fr] items-center border-b border-line px-4 py-2 text-[14px] tabular-nums hover:bg-raised">
                        <div
                          className={`text-left ${betterSide === "a" ? "font-semibold text-good" : "text-ink-2"}`}
                          title={c.titleKey && typeof rowA[c.titleKey] === "string" ? (rowA[c.titleKey] as string) : undefined}
                        >
                          {fmtVal(va, c.fmt)}
                          {ca && <span className="ml-1.5 text-[12px] font-normal tabular-nums text-ink-3">{ca}</span>}
                        </div>
                        <div className="whitespace-nowrap px-3 text-center text-[12px] text-ink-3" title={c.tooltip ?? c.label}>
                          {c.label}
                        </div>
                        <div
                          className={`text-right ${betterSide === "b" ? "font-semibold text-good" : "text-ink-2"}`}
                          title={c.titleKey && typeof rowB[c.titleKey] === "string" ? (rowB[c.titleKey] as string) : undefined}
                        >
                          {cb && <span className="mr-1.5 text-[12px] font-normal tabular-nums text-ink-3">{cb}</span>}
                          {fmtVal(vb, c.fmt)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}

        {!loading && (!rowA || !rowB) && (
          <p className="border-t border-line px-4 py-12 text-center text-[14px] text-ink-3">
            Select two {position} prospects above to compare their charted stats.
          </p>
        )}
      </section>
    </div>
  );
}
