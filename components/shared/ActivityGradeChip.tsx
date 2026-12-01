"use client";
// A trade-activity grade (A–F): owners and leagues, stage 22 of the
// 2026-11-30 Finder rework plan (lib/helpers/owners/ownerBook.ts).
import type { ActivityGrade } from "../../lib/helpers/owners/ownerBook";

const GRADE_CLASS: Record<ActivityGrade, string> = {
  A: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  B: "bg-sky-500/20 text-sky-300 border-sky-500/40",
  C: "bg-slate-500/20 text-slate-200 border-slate-500/40",
  D: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  F: "bg-red-500/20 text-red-300 border-red-500/40",
};

export function ActivityGradeChip({ grade, title, prefix }: { grade: ActivityGrade | null; title?: string; prefix?: string }) {
  if (!grade) {
    return <span className="text-[11px] text-slate-500" title={title ?? "Too early in the season to grade"}>{prefix ? `${prefix} –` : "–"}</span>;
  }
  return (
    <span
      className={`inline-flex items-center justify-center gap-1 min-w-[1.5rem] px-1.5 py-0.5 rounded border text-[11px] font-bold ${GRADE_CLASS[grade]}`}
      title={title}
      aria-label={`${prefix ? `${prefix} ` : ""}grade ${grade}${title ? `: ${title}` : ""}`}
    >
      {prefix && <span className="font-medium opacity-80">{prefix}</span>}
      {grade}
    </span>
  );
}
