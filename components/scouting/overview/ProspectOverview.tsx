"use client";
import PlayerShareControl from "../PlayerShareControl";
import { useProspectReport, type OverviewData, type UseProspectReportReturn } from "./useProspectReport";
import { OverviewView } from "./ReportViews";
import ClosestProspects from "./ClosestProspects";

export type { OverviewData } from "./useProspectReport";

interface Props {
  prospectId: string;
  data: OverviewData;
}

/** The "still loading" line every report tab shows until the hub's data is in. */
export function ReportLoading({ report }: { report: UseProspectReportReturn }) {
  const msg = !report.p ? "Loading…" : "Loading every position's plays for the scores…";
  return <div className="text-slate-500 text-sm text-center py-8">{msg}</div>;
}

/**
 * A prospect's report, page 1 (the Overview tab): the scores up top, then his
 * charting's win / loss calls and PFF's box-score numbers over the charted
 * games, each with where it ranks at his position (ReportViews.tsx). Scores
 * come from the same hook as the Big Board, so the two always agree.
 *
 * Under it, the Closest prospects card (player comps, ClosestProspects.tsx): his own prospects at the position whose
 * profile for the next level is most like his (C4, from the same role buckets as the report), or used most like him (C2).
 *
 * The header's button shares his player page (/player/{token}): a public,
 * read-only page of his charts for friends. It took the place of Print / PDF
 * (the user, 2026-12-07: "this will essentially replace that").
 */
export default function ProspectOverview({ prospectId, data }: Props) {
  const report = useProspectReport(prospectId, data);

  if (!report.p || !report.pos || !report.ready || !report.pages.has(report.p.id)) return <ReportLoading report={report} />;

  const share = data.playerSharing
    ? <PlayerShareControl prospectId={report.p.id} name={report.p.name} pos={report.pos} sharing={data.playerSharing} />
    : undefined;
  return (
    <div className="space-y-5">
      <OverviewView report={report} actions={share} />
      <ClosestProspects prospectId={report.p.id} data={data} roleFits={report.scores.roleFits} />
    </div>
  );
}
