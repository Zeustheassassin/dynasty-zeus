"use client";
// Settings & Upkeep → Report cards (site revamp R17; the plan's "report cards on one page", P-4 left to me): the app's
// four report cards side by side, what each grades and when it is worth a look, each opening in full where it lives.
// The Finder's is shown here in full (its offers are already loaded); the others read their own data, so they open
// in place (the Projections Accuracy tab is left as it is).
import { Card } from "../ui/Card";
import Button from "../ui/Button";
import type { SleeperNFLState, TradeAttempt } from "../../lib/types";
import FinderReportCardPanel from "../tradeHub/FinderReportCardPanel";
import { isDraftBoardDormant } from "../../lib/helpers/season";

export type ReportCardTarget = "projections" | "nfl" | "finder" | "pick-slots";

interface CardDef {
  id: ReportCardTarget;
  title: string;
  where: string;
  grades: string;
  when: string;
}

const CARDS: readonly CardDef[] = [
  {
    id: "projections",
    title: "Weekly projections",
    where: "Players → Projections → Accuracy",
    grades: "The model's weekly lines (and the model with your calls) against the other projection sources, every player who played, PPR with TE +0.5: how far off, tiers, rookies against veterans, the ranges and the spike / dud calls.",
    when: "Each week once its games are final.",
  },
  {
    id: "nfl",
    title: "NFL report card",
    where: "Scouting → Analysis → NFL report card",
    grades: "A drafted class's board (your grades, the model's scores, the draft order) against its players' first three NFL seasons: order against points, who beat his pick.",
    when: "Through the season as games are played; a class is final after its third year.",
  },
  {
    id: "finder",
    title: "Trade Finder",
    where: "Trade → History",
    grades: "The chance each offer you sent was shown with, against what came back; and how often your answer to an offer you got went the app's way.",
    when: "Counts until enough offers are answered for a grade (chances saved from December 1, 2026).",
  },
  {
    id: "pick-slots",
    title: "Pick Slot Grades",
    where: "Draft → History → Pick Slot Grades",
    grades: "What each rookie draft slot has turned into, by your own tier grades on the Consensus Board, every year at once.",
    when: "After each rookie draft class has played a season or two.",
  },
];

export default function ReportCardsPanel({
  tradeAttempts, nflState, onOpen,
}: {
  tradeAttempts: readonly TradeAttempt[];
  nflState: SleeperNFLState | null;
  onOpen: (target: ReportCardTarget) => void;
}) {
  const draftDormant = isDraftBoardDormant(nflState);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {CARDS.map((c) => {
        const blocked = c.id === "pick-slots" && draftDormant;
        return (
          <Card key={c.id} padding="lg" className="flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-[20px] font-bold uppercase tracking-[0.03em] text-ink">{c.title}</h2>
                <div className="text-[12px] text-ink-3">{c.where}</div>
              </div>
              <Button variant="secondary" size="sm" className="shrink-0" disabled={blocked} onClick={() => onOpen(c.id)}>
                Open
              </Button>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{c.grades}</p>
            <p className="mt-1 text-[12px] text-ink-3">
              {c.when}
              {blocked && " Draft → History is put away in Weeks 1–17; it opens after Week 17."}
            </p>
            {c.id === "finder" && (
              <div className="mt-3">
                {tradeAttempts.length > 0
                  ? <FinderReportCardPanel attempts={tradeAttempts} />
                  : <p className="text-[12px] text-ink-3">No offers logged yet.</p>}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
