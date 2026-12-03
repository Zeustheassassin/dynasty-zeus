// The grade badge from the R0 rules board: the same badge for leagues and owners everywhere.
// A solid green, B green tint, C neutral, D red tint, F solid red. Built in R1 for the league
// sidebar; it replaced the older ActivityGradeChip everywhere (the last one went with the Dashboard in R13).
import type { ActivityGrade } from "../../lib/helpers/owners/ownerBook";

const GRADE_CLASS: Record<ActivityGrade, string> = {
  A: "bg-good text-[#06130d]",
  B: "bg-good/[.13] text-good",
  C: "bg-selected text-ink-2",
  D: "bg-bad/[.13] text-bad",
  F: "bg-bad text-[#1a0707]",
};

/** The pair from the R0 rules board: the overall grade, then the last six months (Grades v2, site revamp R7). */
export function GradePair({ grade, recent, title, small = false }: { grade: ActivityGrade | null; recent: ActivityGrade | null; title?: string; small?: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      <GradeBadge grade={grade} title={title ?? "Overall"} small={small} />
      {grade && recent && (
        <span className="inline-flex items-center gap-1" title="The last 6 months">
          <span className="text-[12px] text-ink-3">6 mo</span>
          <GradeBadge grade={recent} title="The last 6 months" small />
        </span>
      )}
    </span>
  );
}

export default function GradeBadge({ grade, title, small = false }: { grade: ActivityGrade | null; title?: string; small?: boolean }) {
  const size = small ? "min-w-5 h-5 rounded-md text-[13px]" : "min-w-6 h-6 rounded-[7px] text-[15px]";
  if (!grade) {
    return (
      <span className={`inline-grid shrink-0 place-items-center px-1.5 font-display font-bold text-ink-3 ${size}`} title={title ?? "Too early in the season to grade"} aria-label="Not graded yet">
        –
      </span>
    );
  }
  return (
    <span
      className={`inline-grid shrink-0 place-items-center px-1.5 font-display font-bold leading-none ${size} ${GRADE_CLASS[grade]}`}
      title={title}
      aria-label={`Grade ${grade}${title ? `: ${title}` : ""}`}
    >
      {grade}
    </span>
  );
}
