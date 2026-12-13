import { displayConference, isRedConference } from "../../lib/scouting/schoolConferences";
import { PFF_GRADE } from "../../lib/scouting/readyToChart";
import type { CompositePos } from "../../lib/scouting/aeComposite";
import { ALL_STAR_LABEL, allStarLine, statusChipText, statusLine, type AllStarInvite, type CollegeStatus } from "../../lib/scouting/collegeStatus";

/**
 * A Prospects-list row's conference, after the school. Big Ten, Big 12,
 * Independents and FCS are red (isRedConference). Shown from sm up only (with
 * the school); phones are too tight for it. Renders nothing when neither the
 * prospect nor his school gives one.
 */
export function ProspectConference({ conference, school }: { conference?: string | null; school?: string | null }) {
  const conf = displayConference({ conference, school });
  if (!conf) return null;
  return (
    <span className={`text-xs whitespace-nowrap flex-shrink-0 hidden sm:block ${isRedConference(conf) ? "text-red-400 font-medium" : "text-slate-500"}`}>
      {conf}
    </span>
  );
}

/**
 * A Prospects-list row's last eligible year, after the conference: the last
 * draft he can enter, when his college eligibility runs out
 * (`eligible_thru_year`, migration 071; Fill from PFF or the Prospect Data
 * sheet). The user asked for it 2026-11-23. Violet so it never reads as a
 * Focus Tag. Shown from sm up only, like the conference. Renders nothing when
 * the year is unknown.
 */
export function EligibleThruChip({ year }: { year?: number | null }) {
  if (year == null) return null;
  return (
    <span
      className="hidden sm:inline-flex flex-shrink-0 items-center rounded border border-violet-800 bg-violet-950/40 px-1.5 py-px text-[12px] font-medium leading-4 text-violet-300 whitespace-nowrap"
      title={`Eligible thru ${year}: his college eligibility runs out, so the ${year} draft is the last he can enter`}
    >
      <span className="sr-only">Eligible thru </span>
      {year}
    </span>
  );
}

/**
 * A prospect's Declared / Returning / Transferred status of this cycle (migration 140;
 * lib/scouting/collegeStatus.ts shownStatus): "Declared" green, "Returning" grey, a transfer blue with his new
 * school ("→ Texas") or "Portal" while he has none. The hover line gives the day and who set it. Renders nothing
 * without a status.
 */
export function CollegeStatusChip({ status, className = "" }: { status: CollegeStatus | null | undefined; className?: string }) {
  if (!status) return null;
  const tone = status.status === "declared" ? "border-good/40 bg-good/[.08] text-good"
    : status.status === "returning" ? "border-line-strong text-ink-2"
    : "border-hue-sky/40 bg-hue-sky/[.08] text-hue-sky";
  return (
    <span title={statusLine(status)}
      className={`inline-block max-w-[11rem] flex-shrink-0 truncate whitespace-nowrap rounded border px-1.5 py-px align-middle text-[12px] font-medium leading-4 ${tone} ${className}`}>
      {status.status === "transferred" && <span className="sr-only">{status.to ? "Transferred " : "In the transfer "}</span>}
      {statusChipText(status)}
    </span>
  );
}

/**
 * A senior's accepted all-star game invite of this cycle (lib/scouting/declarationLists.ts, from the public lists):
 * "Senior Bowl" or "Shrine Bowl", gold. The hover line gives the day and the list. Renders nothing without one.
 */
export function AllStarChip({ invite, className = "" }: { invite: AllStarInvite | null | undefined; className?: string }) {
  if (!invite) return null;
  return (
    <span title={allStarLine(invite)}
      className={`inline-block flex-shrink-0 whitespace-nowrap rounded border border-gold/40 bg-gold/[.08] px-1.5 py-px align-middle text-[12px] font-medium leading-4 text-gold ${className}`}>
      {ALL_STAR_LABEL[invite.game]}
    </span>
  );
}

/**
 * A Prospects-list row's games: "6/8G" = 6 charted of 8 logged. The charted
 * part shows from sm up only (phones keep the plain "8G") and is amber while
 * some logged games have no plays yet (the Unwatched tab lists them).
 * `charted` null = unknown (the play counts didn't load): logged only.
 * `className` is the list's own color for the games count.
 */
export function ChartedGamesCount({ logged, charted, className = "" }: { logged: number; charted: number | null; className?: string }) {
  if (logged <= 0) return null;
  const c = charted == null ? null : Math.min(charted, logged);
  const title = c == null
    ? `${logged} logged game${logged === 1 ? "" : "s"}`
    : `${c} of ${logged} logged game${logged === 1 ? "" : "s"} charted${c < logged ? ` (${logged - c} unwatched)` : ""}`;
  return (
    <span className={`text-xs whitespace-nowrap ${className}`} title={title}>
      {c != null && <span className={`hidden sm:inline ${c < logged ? "text-amber-400" : ""}`}>{c}/</span>}
      {logged}G
    </span>
  );
}

/**
 * A ready prospect's PFF grade (lib/scouting/readyToChart.ts: unranked, games
 * logged, none charted), where a ranked prospect's "#12" goes. The Rank sort
 * orders the ready prospects by it. `ready` null / absent = not ready: renders
 * nothing, as it does before a grade is imported.
 */
export function ReadyPffGrade({ id, position, ready }: {
  id: string; position: string; ready: ReadonlyMap<string, number | null> | null;
}) {
  const grade = ready?.get(id);
  const g = PFF_GRADE[position as CompositePos];
  if (grade == null || !g) return null;
  return (
    <span
      className="text-xs text-sky-400 whitespace-nowrap"
      title={`${g.label} over his logged games (none charted yet). Unranked prospects with no charted games sort by it, after the ranked ones.`}
    >
      PFF {grade.toFixed(1)}
    </span>
  );
}
