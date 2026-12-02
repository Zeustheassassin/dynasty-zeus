"use client";
// A trade-activity grade (A–F): owners and leagues, stage 22 of the
// 2026-11-30 Finder rework plan (lib/helpers/owners/ownerBook.ts).
// Site revamp R2: drawn with the one grade badge (components/ui/GradeBadge.tsx), the same for
// leagues and owners everywhere; the optional prefix names what is graded ("Trades").
import type { ActivityGrade } from "../../lib/helpers/owners/ownerBook";
import GradeBadge from "../ui/GradeBadge";

export function ActivityGradeChip({ grade, title, prefix }: { grade: ActivityGrade | null; title?: string; prefix?: string }) {
  if (!prefix) return <GradeBadge grade={grade} title={title} small />;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-[12px] text-ink-3">{prefix}</span>
      <GradeBadge grade={grade} title={title} small />
    </span>
  );
}
