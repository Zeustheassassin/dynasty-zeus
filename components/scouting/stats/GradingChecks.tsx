"use client";
// Analysis → Grading: where every Stage 4 grading piece that waits on data
// stands (lib/scouting/gradingChecks.ts). Read it after a few weeks of tagged
// charting: a difficulty tag is switched on (tagCorrection.ts
// ENABLED_TAG_CORRECTIONS) only once it clears the bar (better held out, in
// most folds, and past the chance check this page runs in the background,
// useChanceChecks.ts), garbage-time plays are down-weighted only if their test
// says so, and a tagged era that drifts from the in-app one is re-centered
// (RECENTER_TAGGED).
import { useMemo, type ReactNode } from "react";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../../../lib/types";
import { buildGradingReport, chanceId, chanceJobs, type ChanceKind, type ComponentCheck, type ModelCheck } from "../../../lib/scouting/gradingChecks";
import type { GradingData } from "../../../lib/scouting/aeComponents";
import { COMPONENT_SPREAD_FLOOR, componentWeight } from "../../../lib/scouting/aeComponents";
import { formatRate } from "../../../lib/scouting/countComponents";
import {
  GT_MIN_PROSPECTS, GT_MIN_GARBAGE_PLAYS, ERA_CHECK_MIN_TAGGED, CHANCE_P_MAX, CHANCE_SHUFFLES,
  SUB_ROUTE_FULL_REPS, SUB_ROUTE_FULL_PROSPECTS, SUB_ROUTE_TEST_MIN_REPS, SUB_ROUTE_TEST_MIN_PROSPECTS,
  clearsFolds, type TagTestResult,
} from "../../../lib/scouting/tagCorrection";
import { FIELD_TIME_MODIFIERS, MIN_POOL, type CompositePos } from "../../../lib/scouting/aeComposite";
import type { ProspectGameRouteCellsRow } from "../../../lib/scouting/aggregateMerge";
import GameContextChecks from "./GameContextChecks";
import DueNowList, { type DueMarksState } from "./DueNowList";
import { chanceP, dataItems, type ChanceResults, type DueItem, type DueMarks } from "../../../lib/scouting/dueNow";
import { useChanceChecks } from "./useChanceChecks";

interface Props {
  prospects: Prospect[];
  games: ScoutingGame[];
  qbPlays: QBPlay[];
  rbPlays: RBPlay[];
  tePlays: TEPlay[];
  gameRouteCells: ProspectGameRouteCellsRow[] | null;
  gradingData: GradingData;
  loading?: boolean;
  /** Due now (lib/scouting/dueNow.ts): the dated checks, built by ScoutingHub. */
  dueCalendar?: readonly DueItem[];
  dueMarks?: DueMarks | null;
  dueMarksState?: DueMarksState;
  /** The RB / QB / TE plays have all loaded, so the data checks can be read. */
  playsReady?: boolean;
  onMarkDue?: (key: string, cycle: string, value: string | null) => Promise<string | null>;
  onUnmarkDue?: (key: string, cycle: string) => Promise<string | null>;
}

const NO_MARKS: DueMarks = new Map();
const noMark = async () => "Can't mark from here";

const th = "px-2 py-1 text-left font-medium text-slate-500 whitespace-nowrap";
const td = "px-2 py-1 whitespace-nowrap text-slate-300";
const signed = (v: number, dp = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(dp)}`;

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="text-sm font-semibold text-slate-200 mb-1">{title}</h3>
      <p className="text-xs text-slate-500 mb-2 max-w-3xl">{note}</p>
      <div className="overflow-x-auto rounded border border-slate-800">{children}</div>
    </section>
  );
}

const CHANCE_LINE = String(CHANCE_P_MAX).replace(/^0/, "");

/** The chance checks so far, and whether more are coming: the plays are still loading, or checks are still running. */
interface ChanceView { results: ChanceResults; state: "loading" | "running" | "idle" }

/** Where a tag or sub-route stands against the bar: its words and its colour. */
function barStatus(
  kind: ChanceKind, m: ModelCheck, column: string, enabled: boolean, short: string | null,
  t: TagTestResult | undefined, chance: ChanceView,
): { text: string; tone: string } {
  if (enabled) return { text: "On", tone: "text-emerald-400" };
  if (!t) return { text: `Off: needs ${short}`, tone: "text-slate-500" };
  if (!t.improves) return { text: "Test: no gain, stays off", tone: "text-slate-500" };
  if (!clearsFolds(t)) return { text: "Test: better in too few folds, stays off", tone: "text-slate-500" };
  const r = chance.results.get(chanceId(kind, m.key, column));
  if (!r) {
    // Never read as clearing the bar without a result.
    return chance.state === "loading" ? { text: "Chance check waits for the plays", tone: "text-slate-500" }
      : chance.state === "running" ? { text: "Checking against chance…", tone: "text-slate-400" }
      : { text: "Chance check didn't run: stays off", tone: "text-slate-500" };
  }
  return r.passes
    ? { text: `Clears the bar (p ${chanceP(r)}): can be switched on`, tone: "text-amber-300" }
    : { text: `Within chance (p ${chanceP(r)}): stays off`, tone: "text-slate-500" };
}

const lossText = (t: TagTestResult | undefined) =>
  (t ? `${t.baseLoss.toFixed(4)} → ${t.withLoss.toFixed(4)} (${t.foldsBetter}/${t.foldsRun} folds)` : "—");

function TagRows({ m, chance }: { m: ModelCheck; chance: ChanceView }) {
  const tests = new Map(m.tests.map((t) => [t.column, t]));
  return (
    <>
      {m.readiness.map((r) => {
        const t = tests.get(r.column);
        const on = Object.entries(r.onPlays).map(([b, n]) => (b === "on" ? `${n}` : `${b.toUpperCase()} ${n}`)).join(" · ");
        const status = barStatus("tag", m, r.column, r.enabled, r.short, t, chance);
        return (
          <tr key={`${m.key}-${r.column}`} className="border-t border-slate-800/60">
            <td className={td}>{m.label}</td>
            <td className={td}>{r.label}</td>
            <td className={`${td} text-right`}>{r.taggedPlays}</td>
            <td className={`${td} text-right`}>{on}</td>
            <td className={`${td} text-right`}>{r.prospects}</td>
            <td className={`${td} text-right`}>{lossText(t)}</td>
            <td className={`${td} text-right`}>{t ? Object.entries(t.effects).map(([b, v]) => `${b === "on" ? "" : `${b} `}${signed(v)}`).join(" · ") : "—"}</td>
            <td className={`${td} ${status.tone}`}>{status.text}</td>
          </tr>
        );
      })}
    </>
  );
}

// One row per sub-route charted on a route model, most-charted first.
function SubRouteRows({ m, chance }: { m: ModelCheck; chance: ChanceView }) {
  const tests = new Map(m.subRouteTests.map((t) => [t.column, t]));
  const rate = (wins: number, n: number) => (n > 0 ? `${Math.round((100 * wins) / n)}%` : "—");
  return (
    <>
      {m.subRoutes.map((r) => {
        const t = tests.get(r.id);
        const status = barStatus("sub_route", m, r.id, r.enabled, r.short, t, chance);
        const toFull = `${Math.min(100, Math.round((100 * r.reps) / SUB_ROUTE_FULL_REPS))}%`;
        return (
          <tr key={`${m.key}-${r.id}`} className="border-t border-slate-800/60">
            <td className={td}>{m.label}</td>
            <td className={td}>{r.label}</td>
            <td className={`${td} text-right`}>{Math.round(r.reps)}</td>
            <td className={`${td} text-right`}>{r.prospects}</td>
            <td className={`${td} text-right`}>{rate(r.wins, r.reps)} vs {rate(r.restWins, r.restReps)} ({Math.round(r.restReps)})</td>
            <td className={`${td} text-right`}>
              <span className="inline-block w-16 h-1.5 bg-slate-800 rounded align-middle mr-1.5" aria-hidden>
                <span className="block h-1.5 bg-sky-500 rounded" style={{ width: toFull }} />
              </span>
              {toFull}
            </td>
            <td className={`${td} text-right`}>{lossText(t)}</td>
            <td className={`${td} ${status.tone}`}>{status.text}</td>
          </tr>
        );
      })}
    </>
  );
}

function eraCell(e: { n: number; mean: number; se: number | null } | undefined) {
  return e ? `${signed(e.mean, 1)} ±${e.se != null ? (2 * e.se).toFixed(1) : "—"} (${e.n})` : "—";
}

function ComponentRows({ pos, checks }: { pos: CompositePos; checks: ComponentCheck[] }) {
  return (
    <>
      {checks.map(({ result: r, spread, medianTrust }) => {
        const w = componentWeight(r.def.key);
        // Blocking counts at weight 0, through field time (fieldTime.ts).
        const fieldTime = FIELD_TIME_MODIFIERS.has(r.def.key);
        const source = r.def.source === "pff" ? "PFF" : r.def.source === "tag" ? "Tag" : "Your charting";
        const status = !(w > 0) && !fieldTime ? "Shown only (weight 0)"
          : spread?.ready ? (fieldTime ? "Counting (field time)" : "Counting")
          : `Waits: ${spread?.qualified ?? 0}/${MIN_POOL} prospects`;
        return (
          <tr key={r.def.key} className="border-t border-slate-800/60">
            <td className={td}>{pos}</td>
            <td className={td} title={r.def.description}>{r.def.label}</td>
            <td className={td}>{source}</td>
            <td className={`${td} text-right`} title={fieldTime ? "Counts through field time, not as a weighted share" : undefined}>{fieldTime ? "field time" : w}</td>
            <td className={`${td} text-right`}>{spread?.qualified ?? 0}</td>
            <td className={`${td} text-right`}>{r.poolRate != null ? formatRate(r.def, r.poolRate) : "—"}</td>
            <td className={`${td} text-right`}>{spread?.tau != null ? `±${formatRate(r.def, spread.tau)}` : "—"}</td>
            <td className={`${td} text-right`}>{medianTrust != null ? `${Math.round(medianTrust * 100)}%` : "—"}</td>
            <td className={`${td} text-right`}>{r.context?.opponent === "sp" && r.context.fit ? "Opp. defense SP+ (Game context below)" : r.measured ? `G5 ${formatRate(r.def, r.effects.G5 * r.def.scale)} (${r.tierProspects} players)` : `not yet (${r.tierProspects} players)`}</td>
            <td className={`${td} ${status.startsWith("Counting") ? "text-emerald-400" : "text-slate-500"}`}>{status}</td>
          </tr>
        );
      })}
    </>
  );
}

export default function GradingChecks({
  prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData, loading,
  dueCalendar = [], dueMarks = null, dueMarksState = "loading", playsReady = false, onMarkDue = noMark, onUnmarkDue = noMark,
}: Props) {
  const report = useMemo(
    () => buildGradingReport({ prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData }),
    [prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData],
  );
  // The chance check for every tag and sub-route that's off and better held
  // out in most folds: the slow part of the bar, run in the background.
  const jobs = useMemo(
    () => (playsReady ? chanceJobs({ prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData }, report) : []),
    [playsReady, prospects, games, qbPlays, rbPlays, tePlays, gameRouteCells, gradingData, report],
  );
  const chance = useChanceChecks(jobs);
  const chanceView = useMemo<ChanceView>(
    () => ({ results: chance.results, state: !playsReady ? "loading" : chance.pending > 0 ? "running" : "idle" }),
    [chance.results, chance.pending, playsReady],
  );
  // The data checks read the plays, so they wait for all three positions'.
  const dueItems = useMemo(
    () => [
      ...dueCalendar,
      ...(playsReady
        ? dataItems({ report, games, qbPlays, rbPlays, tePlays, routeTagCells: gradingData.routeTagCells, chance: chance.results }, dueMarks ?? NO_MARKS)
        : []),
    ],
    [dueCalendar, playsReady, report, games, qbPlays, rbPlays, tePlays, gradingData.routeTagCells, dueMarks, chance.results],
  );
  if (loading) return <p className="text-sm text-slate-500">Loading…</p>;
  const POS: CompositePos[] = ["QB", "RB", "WR", "TE"];
  return (
    <div className="text-xs">
      <DueNowList items={dueItems} dataReady={playsReady} marksState={dueMarksState} onMark={onMarkDue} onUnmark={onUnmarkDue} checking={chance.pending} />

      <Section
        title="Difficulty tags (tag correction)"
        note={`Each tag can only change how a TAGGED play is judged, on top of today's model; old plays are always judged as before. A tag stays off until there are enough tagged plays to test it held out by prospect, on top of everything already on. It's switched on only if it clears the bar: lower held-out log loss with it, in most of the folds, and a chance check (at most ${Math.round(CHANCE_P_MAX * 100)}% of ${CHANCE_SHUFFLES} runs with the tag shuffled across the tagged plays do as well, p ≤ ${CHANCE_LINE}). The chance check runs here in the background and is kept until the data changes.`}
      >
        <table className="min-w-full">
          <thead><tr>
            <th className={th}>Model</th><th className={th}>Tag</th><th className={`${th} text-right`}>Tagged plays</th>
            <th className={`${th} text-right`}>With tag</th><th className={`${th} text-right`}>Prospects</th>
            <th className={`${th} text-right`}>Held-out loss (without → with tag)</th><th className={`${th} text-right`}>Effect (log-odds)</th><th className={th}>Status</th>
          </tr></thead>
          <tbody>{report.models.map((m) => <TagRows key={m.key} m={m} chance={chanceView} />)}</tbody>
        </table>
      </Section>

      <Section
        title="Sub-routes"
        note={`Each sub-route is graded as its route until it's switched on; then it's judged against its own expected rate, and the rest of its route family's split routes are re-balanced so the family's total doesn't move (older, unsplit routes never do). One at a time, each once it clears the same bar as a tag (better held out, in most folds, and a chance check with its label shuffled across its family's split routes), or at 500 routes. The test can run from ${SUB_ROUTE_TEST_MIN_REPS} routes by ${SUB_ROUTE_TEST_MIN_PROSPECTS} prospects (with ${SUB_ROUTE_TEST_MIN_REPS} of the family's other split routes to compare): a big gap passes early, a small one (~8 pts) needs about ${SUB_ROUTE_FULL_REPS} routes from ${SUB_ROUTE_FULL_PROSPECTS} prospects, the bar shown. WR routes need migration 089.`}
      >
        <table className="min-w-full">
          <thead><tr>
            <th className={th}>Model</th><th className={th}>Sub-route</th><th className={`${th} text-right`}>Routes</th>
            <th className={`${th} text-right`}>Prospects</th><th className={`${th} text-right`}>Won vs rest of family</th>
            <th className={`${th} text-right`}>To {SUB_ROUTE_FULL_REPS}</th>
            <th className={`${th} text-right`}>Held-out loss (without → with it)</th><th className={th}>Status</th>
          </tr></thead>
          <tbody>
            {report.models.map((m) => <SubRouteRows key={m.key} m={m} chance={chanceView} />)}
            {report.models.every((m) => m.subRoutes.length === 0) && (
              <tr><td className={`${td} text-slate-500`} colSpan={8}>No sub-routes on tagged routes yet.</td></tr>
            )}
          </tbody>
        </table>
      </Section>

      <Section
        title="Garbage time"
        note={`Should garbage-time plays count less in a prospect's sample? Tested held out by game once ${GT_MIN_PROSPECTS} prospects have ${GT_MIN_GARBAGE_PLAYS}+ tagged garbage-time plays and 2+ tagged games: the weight (0 = leave out, 1 = in full) that best predicts his other games wins.`}
      >
        <table className="min-w-full">
          <thead><tr>
            <th className={th}>Model</th><th className={`${th} text-right`}>Garbage-time plays</th><th className={`${th} text-right`}>Prospects</th>
            <th className={`${th} text-right`}>Best weight</th><th className={`${th} text-right`}>In use</th>
          </tr></thead>
          <tbody>{report.models.map((m) => (
            <tr key={m.key} className="border-t border-slate-800/60">
              <td className={td}>{m.label}</td>
              <td className={`${td} text-right`}>{m.garbage.garbagePlays}</td>
              <td className={`${td} text-right`}>{m.garbage.prospects}/{GT_MIN_PROSPECTS}</td>
              <td className={`${td} text-right`}>{m.garbage.best != null ? m.garbage.best : "not testable yet"}</td>
              <td className={`${td} text-right`}>{m.garbageWeight}</td>
            </tr>
          ))}</tbody>
        </table>
      </Section>

      <Section
        title="Era scale check"
        note={`Average residual (actual − expected, pts; ±2 SE) of each era's plays under each model. If the tagged era drifts from the in-app one (beyond 2 SE, with ${ERA_CHECK_MIN_TAGGED}+ tagged plays), re-center it (RECENTER_TAGGED). Imported plays use the old press definition and whole-game WR import, so they're shown for reference.`}
      >
        <table className="min-w-full">
          <thead><tr>
            <th className={th}>Model</th><th className={`${th} text-right`}>Imported</th><th className={`${th} text-right`}>In-app</th>
            <th className={`${th} text-right`}>Tagged</th><th className={`${th} text-right`}>Tagged − in-app</th><th className={th}>Status</th>
          </tr></thead>
          <tbody>{report.models.map((m) => (
            <tr key={m.key} className="border-t border-slate-800/60">
              <td className={td}>{m.label}</td>
              <td className={`${td} text-right`}>{eraCell(m.eras.imported)}</td>
              <td className={`${td} text-right`}>{eraCell(m.eras.in_app)}</td>
              <td className={`${td} text-right`}>{eraCell(m.eras.tagged)}</td>
              <td className={`${td} text-right`}>{m.drift.drift != null ? `${signed(m.drift.drift, 1)} ±${(2 * (m.drift.se ?? 0)).toFixed(1)}` : "—"}</td>
              <td className={`${td} ${m.drift.flagged ? "text-amber-300" : "text-slate-500"}`}>
                {m.recentered ? "Re-centered" : m.drift.flagged ? "Drifted: re-center" : m.drift.enough ? "Level" : `Waits: ${m.eras.tagged?.n ?? 0}/${ERA_CHECK_MIN_TAGGED} tagged plays`}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </Section>

      <Section
        title="AE Score components"
        note={`Each counts only for prospects who have it, weighted by weight × his trust, so a player without one keeps his score as it was. A component joins once ${MIN_POOL} prospects clear its floor. Spread = the true spread across the pool (at least ${COMPONENT_SPREAD_FLOOR} × the observed spread, your call); trust = the median prospect's share of his number taken as real. Opponent = the lift a G5 opponent gives, measured within players and taken out.`}
      >
        <table className="min-w-full">
          <thead><tr>
            <th className={th}>Pos</th><th className={th}>Component</th><th className={th}>Source</th><th className={`${th} text-right`}>Weight</th>
            <th className={`${th} text-right`}>Prospects</th><th className={`${th} text-right`}>Pool</th><th className={`${th} text-right`}>Spread</th>
            <th className={`${th} text-right`}>Trust</th><th className={`${th} text-right`}>Opponent</th><th className={th}>Status</th>
          </tr></thead>
          <tbody>{POS.map((pos) => <ComponentRows key={pos} pos={pos} checks={report.components[pos]} />)}</tbody>
        </table>
      </Section>

      <GameContextChecks
        prospects={prospects} games={games} qbPlays={qbPlays} rbPlays={rbPlays} tePlays={tePlays}
        gameRouteCells={gameRouteCells} gradingData={gradingData}
      />
    </div>
  );
}
