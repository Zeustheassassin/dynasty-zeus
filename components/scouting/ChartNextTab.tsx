"use client";
// Scouting → Chart Next: who to chart next against the goal (OVR top 60 at a
// full sample, 61–150 at half), in four lists (lib/scouting/chartNext.ts). The
// header shows progress and the weeks left at the user's pace in sample plays
// (chartNextPace.ts). Slow-tape conferences (Big Ten, Big 12, Independents,
// FCS) are hidden until the Conference filter shows them: the user charts the
// "good" Catapult tape first (2026-11-26). A name opens his board; his tape in
// hand opens the newest unwatched game on Chart Game. Not charting on a row
// sets his charting status to Not Charting: he leaves every list (and the
// goal's count) until he is drafted, and sits in the closed Not charting list
// at the bottom, where Put back returns him (2027-01-01).

import { useEffect, useMemo, useState } from "react";
import ClassPicker from "./shared/ClassPicker";
import Segmented from "../ui/Segmented";
import { buttonClass } from "../ui/Button";
import { BLURB, CARD, CARD_PART, FIELD, HEAD_ROW, LABEL, NOTICE_BAD, ROW, TABLE, TABLE_BOX, TD, TH, TITLE, TOOLBAR } from "./shared/look";
import type { Prospect, ProspectWithStats, ScoutingGame } from "../../lib/types";
import type { PffTotals } from "../../lib/pff/totals";
import type { SamplePlays } from "../../lib/scouting/aggregateMerge";
import type { GameSnapCount } from "../../lib/scouting/unwatchedGames";
import { POS_COLOR } from "../../lib/uiTheme";
import { SAMPLE_TIERS, halfSamplePlays } from "../../lib/scouting/sampleTiers";
import { PFF_GRADE } from "../../lib/scouting/readyToChart";
import { ALL_STAR_LABEL, statusCycle } from "../../lib/scouting/collegeStatus";
import { IN_DRAFT_WHY, type InDraftWhy } from "../../lib/scouting/declarationLists";
import {
  CHART_NEXT_POSITIONS,
  GOAL_FULL_THROUGH,
  GOAL_HALF_THROUGH,
  PACE_DAYS,
  buildChartNext,
  chartNextDefaultClass,
  pacePerWeek,
  weeksAtPace,
  weeksToGoal,
  type ChartNextPos,
  type ChartNextRow,
  type GoalBand,
  type PaceCounts,
} from "../../lib/scouting/chartNext";
import { fetchChartingPace } from "./chartNextPace";

/** What each position's sample counts. */
const UNIT: Record<ChartNextPos, string> = { QB: "throws", RB: "runs", WR: "routes", TE: "routes" };

const SLOW_LABEL = "Big Ten, Big 12, Independents, FCS";
const GOOD = "__good";
const ALL = "__all";
const SLOW = "__slow";
const NO_CONF = "__none";

type PaceState = { kind: "loading" } | { kind: "failed" } | { kind: "ok"; counts: PaceCounts };

interface Props {
  prospects: ProspectWithStats[];
  games: ScoutingGame[];
  /** prospect_game_snap_stats; null when it didn't load (tape in hand unknown). */
  snapCounts: GameSnapCount[] | null;
  samplePlays: ReadonlyMap<string, SamplePlays>;
  pffTotals: ReadonlyMap<string, PffTotals>;
  routeCounts: readonly { game_id: string; routes: number }[];
  /** Every class on the board, ascending. */
  years: number[];
  loading: boolean;
  draftYearFilter: number | null;
  setDraftYearFilter: (y: number | null) => void;
  onOpenProspect: (p: Prospect) => void;
  onOpenGame: (p: Prospect, gameId: string) => void;
  /** The pace read; tests pass their own. */
  loadPace?: () => Promise<PaceCounts | null>;
  /** The Catapult call is made for this class (Due now): show the slow-tape conferences by default. */
  slowTapeShown?: (year: number) => boolean;
  /** Mark him Not Charting (true) or put him back as Undecided (false); resolves false when the save failed. No button without it. */
  onSetNotCharting?: (p: Prospect, notCharting: boolean) => Promise<boolean>;
}

const fmt = (n: number) => Math.round(n).toLocaleString();
const weeksText = (w: number | null) => (w == null ? "—" : w === 0 ? "done" : `~${w < 10 ? w.toFixed(1) : Math.round(w)} wk`);

export default function ChartNextTab({
  prospects, games, snapCounts, samplePlays, pffTotals, routeCounts, years, loading,
  draftYearFilter, setDraftYearFilter, onOpenProspect, onOpenGame, loadPace = fetchChartingPace, slowTapeShown, onSetNotCharting,
}: Props) {
  const [position, setPosition] = useState<ChartNextPos | null>(null);
  // Null until picked: good tape only, or every conference once the Catapult
  // call is made for the class.
  const [confPick, setConfPick] = useState<string | null>(null);
  const [pace, setPace] = useState<PaceState>({ kind: "loading" });
  // The Declared / Returning cycle: the In the draft list shows on its class only.
  const [statusCycleNow] = useState(() => statusCycle(new Date()));
  // The name of the prospect whose Not charting / Put back save failed last.
  const [skipFailed, setSkipFailed] = useState<string | null>(null);
  const setNotCharting = onSetNotCharting
    ? (p: Prospect, notCharting: boolean) => {
      setSkipFailed(null);
      void onSetNotCharting(p, notCharting).then((ok) => { if (!ok) setSkipFailed(p.name); }, () => setSkipFailed(p.name));
    }
    : undefined;
  const onSkip = setNotCharting ? (p: Prospect) => setNotCharting(p, true) : undefined;

  useEffect(() => {
    let cancelled = false;
    void loadPace().then(
      (counts) => { if (!cancelled) setPace(counts ? { kind: "ok", counts } : { kind: "failed" }); },
      () => { if (!cancelled) setPace({ kind: "failed" }); },
    );
    return () => { cancelled = true; };
  }, [loadPace]);

  const year = draftYearFilter != null && years.includes(draftYearFilter) ? draftYearFilter : chartNextDefaultClass(years);
  const catapultMade = year != null && (slowTapeShown?.(year) ?? false);
  const conf = confPick ?? (catapultMade ? ALL : GOOD);

  const board = useMemo(
    () => (year == null ? null : buildChartNext(year, { prospects, games, snapCounts, samplePlays, pffTotals, routeCounts, statusCycle: statusCycleNow })),
    [year, prospects, games, snapCounts, samplePlays, pffTotals, routeCounts, statusCycleNow],
  );

  const conferences = useMemo(() => {
    if (!board) return [];
    const all = [...board.inDraft, ...board.top, ...board.half, ...board.firstLooks, ...board.rechart];
    return [...new Set(all.map((r) => r.conference ?? NO_CONF))].sort((a, b) =>
      a === NO_CONF ? 1 : b === NO_CONF ? -1 : a.localeCompare(b));
  }, [board]);

  const confOk = (r: ChartNextRow) =>
    conf === ALL ? true
      : conf === GOOD ? !r.slowTape
        : conf === SLOW ? r.slowTape
          : (r.conference ?? NO_CONF) === conf;
  const keep = (r: ChartNextRow) => (position == null || r.pos === position) && confOk(r);

  if (loading && prospects.length === 0) return <p className={`${CARD} px-4 py-12 text-center text-[14px] text-ink-3`}>Loading…</p>;
  if (!board || year == null) return <p className={`${CARD} px-4 py-12 text-center text-[14px] text-ink-3`}>No prospects on the board yet.</p>;

  const perWeek = pace.kind === "ok" ? pacePerWeek(pace.counts) : null;

  return (
    <div className="space-y-4">
      {/* One card: the filters, then the class's goal and the pace. */}
      <section aria-label={`${year} goal`} className={CARD}>
        <div className={TOOLBAR}>
          <ClassPicker requireOne years={years} value={year} onChange={setDraftYearFilter} />
          <Segmented
            label="Position"
            value={position ?? ALL}
            onChange={(id) => setPosition(id === ALL ? null : (id as ChartNextPos))}
            options={[{ id: ALL, label: "All" }, ...CHART_NEXT_POSITIONS.map((pos) => ({ id: pos as string, label: pos }))]}
          />
          <label className="flex min-w-0 max-w-full items-center gap-2">
            <span className={LABEL}>Conference</span>
            <select value={conf} onChange={(e) => setConfPick(e.target.value)} className={`${FIELD} min-w-0 max-w-full`}>
              <option value={GOOD}>Good tape (hides {SLOW_LABEL})</option>
              <option value={ALL}>All conferences</option>
              <option value={SLOW}>Slow tape only ({SLOW_LABEL})</option>
              {conferences.map((c) => <option key={c} value={c}>{c === NO_CONF ? "No conference" : c}</option>)}
            </select>
          </label>
          {catapultMade && confPick == null && (
            <span className="text-[13px] text-ink-3">
              Every conference shows: the Catapult call for {year} is made (Due now).
            </span>
          )}
        </div>
        <GoalHeader year={year} full={board.goals.full} half={board.goals.half} pace={pace} perWeek={perWeek} />
      </section>

      {!board.chartedKnown && (
        <div role="alert" className={NOTICE_BAD}>
          Couldn&apos;t load the play counts per game, so tape in hand and first looks are unknown. Reload the page to try again.
        </div>
      )}

      {skipFailed && (
        <div role="alert" className={NOTICE_BAD}>
          Couldn&apos;t save the change for {skipFailed}: he is as he was. Try again.
        </div>
      )}

      {year === statusCycleNow && (
        <ListSection
          title="In the draft, not looked at yet"
          blurb={`Chart these first: declared for the ${year} draft, an all-star invite, or a senior whose eligibility ends with it, and no game charted yet. In OVR order, then PFF grade; to go = his goal (a full sample in the top ${GOAL_FULL_THROUGH}, else half). Returning or transferred players are never here. Scouting → College status keeps who declared up to date.`}
          rows={board.inDraft} keep={keep} kind="draft" known={board.chartedKnown}
          empty={`Everyone in the ${year} draft has a game charted.`}
          onOpenProspect={onOpenProspect} onOpenGame={onOpenGame} onSkip={onSkip}
        />
      )}
      <ListSection
        title={`Finish the top ${GOAL_FULL_THROUGH}`}
        blurb={`OVR 1–${GOAL_FULL_THROUGH} still short of a full sample, in OVR order.`}
        rows={board.top} keep={keep} kind="full" known={board.chartedKnown}
        empty={board.goals.full.ranked > 0 ? `Every ranked prospect in the top ${GOAL_FULL_THROUGH} has a full sample.` : "No one is ranked in the top 60 yet."}
        onOpenProspect={onOpenProspect} onOpenGame={onOpenGame} onSkip={onSkip}
      />
      <ListSection
        title={`${GOAL_FULL_THROUGH + 1}–${GOAL_HALF_THROUGH} to half`}
        blurb={`OVR ${GOAL_FULL_THROUGH + 1}–${GOAL_HALF_THROUGH} still short of half a sample, in OVR order.`}
        rows={board.half} keep={keep} kind="half" known={board.chartedKnown}
        empty={board.goals.half.ranked > 0 ? `Every ranked prospect in ${GOAL_FULL_THROUGH + 1}–${GOAL_HALF_THROUGH} has half a sample.` : `No one is ranked ${GOAL_FULL_THROUGH + 1}–${GOAL_HALF_THROUGH} yet.`}
        onOpenProspect={onOpenProspect} onOpenGame={onOpenGame} onSkip={onSkip}
      />
      <ListSection
        title="First looks"
        blurb={`No OVR rank, games logged, none charted yet: best PFF grade first (the Prospects lists' ready-to-chart order). To go = half a sample.${board.unrankedNoGames > 0 ? ` ${board.unrankedNoGames} more unranked in ${year} have no game logged.` : ""}`}
        rows={board.firstLooks} keep={keep} kind="first" known={board.chartedKnown}
        empty="No unranked prospect has logged games waiting for a first look."
        onOpenProspect={onOpenProspect} onOpenGame={onOpenGame} onSkip={onSkip}
      />
      <ListSection
        title="Re-chart imported"
        blurb={`Ranked WRs with routes from imported games (before May 1, 2026), still short of a full sample charted in the app, in OVR order. To go = routes in the app to a full sample. From half a sample in the app (${halfSamplePlays("WR")} routes) his board's Chart Game list can set the imported games aside ("switch open").${board.rechartFullInApp > 0 ? ` ${board.rechartFullInApp} more already have a full sample in the app.` : ""}`}
        rows={board.rechart} keep={keep} kind="rechart" known={board.chartedKnown}
        empty="No ranked WR leans on imported games."
        onOpenProspect={onOpenProspect} onOpenGame={onOpenGame} onSkip={onSkip}
      />
      {board.notCharting.length > 0 && (
        <NotChartingSection
          rows={board.notCharting} onOpenProspect={onOpenProspect}
          onPutBack={setNotCharting ? (p) => setNotCharting(p, false) : undefined}
        />
      )}
    </div>
  );
}

function GoalHeader({ year, full, half, pace, perWeek }: {
  year: number; full: GoalBand; half: GoalBand; pace: PaceState; perWeek: number | null;
}) {
  const goal = weeksToGoal(year);
  const both = full.toGo + half.toGo;
  const good = both - full.toGoSlow - half.toGoSlow;
  const open = (b: GoalBand) => Math.max(0, b.slots - b.ranked - b.skipped);
  const unrankedSlots = open(half) + open(full);
  return (
    <div className={CARD_PART}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className={TITLE}>{year} goal</h2>
        {goal && (
          <span className="text-[13px] text-ink-3">
            Top {GOAL_FULL_THROUGH} done by mid-Feb to early March:{" "}
            <span className="font-semibold text-ink">{goal.from === goal.to ? goal.to : `${goal.from}–${goal.to}`} weeks</span> away
          </span>
        )}
      </div>
      <div className="mt-3 grid gap-x-8 gap-y-4 [grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr))]">
        <GoalLine
          label={`Top ${GOAL_FULL_THROUGH} at a full sample`} band={full}
          note={open(full) > 0 ? `${open(full)} of the top ${GOAL_FULL_THROUGH} slots unranked` : null}
        />
        <GoalLine
          label={`${GOAL_FULL_THROUGH + 1}–${GOAL_HALF_THROUGH} at half a sample`} band={half}
          note={open(half) > 0 ? `${open(half)} of ${half.slots} slots unranked (first looks fill them)` : null}
        />
      </div>
      <p className="mt-4 text-[13px] text-ink-2" aria-live="polite">
        {pace.kind === "loading" && "Pace: loading…"}
        {pace.kind === "failed" && "Pace: couldn't load the recent plays."}
        {pace.kind === "ok" && perWeek != null && (<>
          Pace <span className="font-semibold text-ink">{fmt(perWeek)}</span> sample plays a week
          <span className="text-ink-3"> (last {PACE_DAYS / 7} weeks, every class)</span>
          {" · "}top {GOAL_FULL_THROUGH}: <span className="font-semibold text-ink">{weeksText(weeksAtPace(full.toGo, perWeek))}</span>
          {" · "}both goals: <span className="font-semibold text-ink">{weeksText(weeksAtPace(both, perWeek))}</span>
          {" · "}both without slow tape: <span className="font-semibold text-ink">{weeksText(weeksAtPace(good, perWeek))}</span>
          {unrankedSlots > 0 && <span className="text-ink-3"> (ranked players only)</span>}
        </>)}
      </p>
    </div>
  );
}

function GoalLine({ label, band, note }: { label: string; band: GoalBand; note: string | null }) {
  const share = band.ranked > 0 ? band.done / band.ranked : 0;
  const byPos = CHART_NEXT_POSITIONS.filter((p) => band.byPos[p] > 0).map((p) => `${p} ${fmt(band.byPos[p])}`).join(" · ");
  return (
    <div>
      <p className={LABEL}>{label}</p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[13px] text-ink-2">
        <span>
          <span className="font-display text-[28px] font-bold leading-none tabular-nums text-ink">{band.done}</span>
          <span className="font-display text-[18px] font-semibold tabular-nums text-ink-3"> / {band.ranked}</span> done
        </span>
        <span>
          <span className="font-display text-[28px] font-bold leading-none tabular-nums text-gold">{fmt(band.toGo)}</span> plays to go
        </span>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-selected"
        role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={band.ranked} aria-valuenow={band.done}
      >
        <div className="h-full bg-good" style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
      {(byPos || band.toGoSlow > 0 || band.skipped > 0 || note) && (
        <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-ink-3">
          {byPos && <span>{byPos}</span>}
          {band.toGoSlow > 0 && <span className="font-medium text-bad">{fmt(band.toGoSlow)} slow tape</span>}
          {band.skipped > 0 && <span title="Ranked here, short of the goal and marked Not Charting: not counted">{band.skipped} not charting</span>}
          {note && <span>{note}</span>}
        </p>
      )}
    </div>
  );
}

type ListKind = "draft" | "full" | "half" | "first" | "rechart";

const TO_GO_HEAD: Record<ListKind, string> = { draft: "To goal", full: "To full", half: "To half", first: "To half", rechart: "To full in app" };
const DRAFT_WHY_TEXT: Record<InDraftWhy, string> = { declared: "Declared", allstar: "All-star invite", senior: "Senior" };

function ListSection({ title, blurb, rows, keep, kind, known, empty, onOpenProspect, onOpenGame, onSkip }: {
  title: string; blurb: string; rows: ChartNextRow[]; keep: (r: ChartNextRow) => boolean; kind: ListKind;
  known: boolean; empty: string; onOpenProspect: (p: Prospect) => void; onOpenGame: (p: Prospect, gameId: string) => void;
  onSkip?: (p: Prospect) => void;
}) {
  const shown = rows.filter(keep);
  const hidden = rows.length - shown.length;
  const toGo = shown.reduce((s, r) => s + r.toGo, 0);
  return (
    <section aria-label={title} className={CARD}>
      <div className="px-4 py-3.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className={TITLE}>{title}</h3>
          <span className="text-[13px] text-ink-2">
            {shown.length} {shown.length === 1 ? "prospect" : "prospects"}
            {kind !== "first" && shown.length > 0 && <> · {fmt(toGo)} plays to go</>}
            {hidden > 0 && <span className="text-ink-3"> · {hidden} hidden by the filters</span>}
          </span>
        </div>
        <p className={`mt-1 max-w-4xl ${BLURB}`}>{blurb}</p>
      </div>
      {shown.length === 0 ? (
        <p className="border-t border-line px-4 py-6 text-[13px] text-ink-3">{rows.length > 0 ? "None with these filters." : empty}</p>
      ) : (
        <div className={TABLE_BOX}>
          <table className={TABLE}>
            <thead>
              <tr className={HEAD_ROW}>
                {/* A phone shows the rank, the player, the plays to go and the tape in hand; the rest from a tablet up. */}
                <th scope="col" className={`${TH} w-[64px] text-center max-sm:w-[44px] max-sm:px-2`}>{kind === "first" ? "PFF" : "OVR"}</th>
                <th scope="col" className={`${TH} max-sm:px-2`}>Player</th>
                <th scope="col" className={`${TH} hidden text-right sm:table-cell`}>{kind === "rechart" ? "In app" : "Sample"}</th>
                {kind === "rechart" && <th scope="col" className={`${TH} hidden text-right sm:table-cell`}>Imported</th>}
                <th scope="col" className={`${TH} text-right max-sm:px-2`}>{TO_GO_HEAD[kind]}</th>
                <th scope="col" className={`${TH} max-sm:px-2`}>Tape in hand</th>
                <th scope="col" className={`${TH} hidden text-right sm:table-cell`} title="About how many more games of charting the plays to go take">≈ Games</th>
                {onSkip && <th scope="col" className={`${TH} max-sm:px-1`}><span className="sr-only">Not charting</span></th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <Row key={r.prospect.id} r={r} kind={kind} known={known} onOpenProspect={onOpenProspect} onOpenGame={onOpenGame} onSkip={onSkip} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Row({ r, kind, known, onOpenProspect, onOpenGame, onSkip }: {
  r: ChartNextRow; kind: ListKind; known: boolean;
  onOpenProspect: (p: Prospect) => void; onOpenGame: (p: Prospect, gameId: string) => void;
  onSkip?: (p: Prospect) => void;
}) {
  const p = r.prospect;
  const tier = SAMPLE_TIERS.find((t) => t.tier === r.tier)!;
  const unit = UNIT[r.pos];
  const sampleTitle = `${r.n} of ${r.full} ${unit} for a full sample (${r.pct}%)`;
  return (
    <tr className={ROW}>
      <td className={`${TD} w-[64px] text-center tabular-nums max-sm:w-[44px] max-sm:px-2`}>
        {kind === "first"
          ? (r.pffGrade != null
            ? <span className="font-semibold text-ink" title={`${PFF_GRADE[r.pos].label} over his logged games`}>{r.pffGrade.toFixed(1)}</span>
            : <span className="text-ink-3" title="No PFF grade on his logged games yet">—</span>)
          : p.overall_rank != null
            ? <span className="font-display text-[18px] font-semibold leading-none text-ink">{p.overall_rank}</span>
            : <span className="text-ink-3">—</span>}
      </td>
      <td className={`${TD} max-w-[46vw] max-sm:px-2 sm:min-w-[200px] sm:max-w-none`}>
        <span className="flex items-center gap-2.5">
          <span role="img" aria-label={`Sample: ${tier.label}`} title={sampleTitle} className={`h-2.5 w-2.5 shrink-0 rounded-full ${tier.dot}`} />
          <span className="min-w-0">
            <span className="flex min-w-0 items-baseline gap-1.5">
              <button type="button" onClick={() => onOpenProspect(p)} title="Open his board"
                className="truncate text-left text-[14px] font-semibold text-ink underline-offset-2 hover:underline focus-visible:underline">
                {p.name}
              </button>
              <span className={`text-[12px] font-semibold ${POS_COLOR[r.pos] ?? "text-ink-3"}`}>{r.pos}</span>
            </span>
            <span className="block truncate text-[12px] text-ink-3">
              {r.draft && <span className="font-medium text-good" title={IN_DRAFT_WHY[r.draft.why]}>{r.draft.allStar ? ALL_STAR_LABEL[r.draft.allStar] : DRAFT_WHY_TEXT[r.draft.why]} · </span>}
              {p.school || "No school"}
              {r.conference && <> · <span className={r.slowTape ? "font-medium text-bad" : ""}>{r.conference}</span></>}
            </span>
          </span>
        </span>
      </td>
      <td className={`${TD} hidden whitespace-nowrap text-right tabular-nums sm:table-cell`}>
        {kind === "rechart" && r.imported
          ? <span title={`${r.imported.inApp} of ${r.full} routes charted in the app`}>{r.imported.inApp}<span className="text-ink-3"> / {r.full}</span></span>
          : <span title={sampleTitle}>{r.n}<span className="text-ink-3"> / {r.full}</span> <span className="text-ink-3">{r.pct}%</span></span>}
      </td>
      {kind === "rechart" && (
        <td className={`${TD} hidden whitespace-nowrap text-right tabular-nums sm:table-cell`} title="Routes from games imported before May 1, 2026">
          {r.imported ? <>{r.imported.routes} <span className="text-ink-3">in {r.imported.games} G</span></> : "—"}
          {r.imported && r.imported.setAside > 0 && (
            <span className="ml-1.5 text-gold" title="Imported games set aside: not in his sample">{r.imported.setAside} set aside</span>
          )}
          {r.imported && r.imported.setAside === 0 && r.imported.switchOpen && (
            <span className="ml-1.5 text-good" title="Half a sample in the app: his imported games can be set aside (Chart Game)">switch open</span>
          )}
        </td>
      )}
      <td className={`${TD} text-right font-display text-[18px] font-semibold tabular-nums text-gold max-sm:px-2`} title={`${r.toGo} ${unit} to go`}>{r.toGo}</td>
      <td className={`${TD} whitespace-nowrap max-sm:px-2`}><TapeInHand r={r} known={known} onOpenGame={onOpenGame} /></td>
      <td className={`${TD} hidden whitespace-nowrap text-right sm:table-cell`}><GamesNeeded r={r} known={known} /></td>
      {onSkip && (
        <td className={`${TD} whitespace-nowrap text-right max-sm:px-1`}>
          <button
            type="button" onClick={() => onSkip(p)} aria-label={`Not charting: ${p.name}`}
            title={`Mark ${p.name} Not Charting: he leaves Chart Next, and comes back only if he is drafted`}
            className={`${buttonClass("ghost", "sm")} hover:text-bad max-sm:px-2`}
          >
            <span aria-hidden="true" className="sm:hidden">✕</span>
            <span className="hidden sm:inline">Not charting</span>
          </button>
        </td>
      )}
    </tr>
  );
}

/** The class's prospects marked Not Charting, closed until opened: the way back for one marked by mistake. */
function NotChartingSection({ rows, onOpenProspect, onPutBack }: {
  rows: ChartNextRow[]; onOpenProspect: (p: Prospect) => void; onPutBack?: (p: Prospect) => void;
}) {
  return (
    <section aria-label="Not charting" className={CARD}>
      <details>
        <summary className="cursor-pointer px-4 py-3.5 text-[13px] text-ink-2">
          <span className={TITLE}>Not charting</span>
          <span className="ml-3">{rows.length} {rows.length === 1 ? "prospect" : "prospects"}</span>
        </summary>
        <p className={`max-w-4xl px-4 pb-3.5 ${BLURB}`}>
          Marked Not Charting: on none of the lists above, and out of the goal&apos;s count while short of it. One comes back by
          itself once he is drafted (rounds 1–7). Put back returns him now, as Undecided.
        </p>
        <ul className="border-t border-line">
          {rows.map((r) => (
            <li key={r.prospect.id} className="flex items-center justify-between gap-3 border-b border-line px-4 py-2 last:border-b-0">
              <span className="min-w-0">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <button type="button" onClick={() => onOpenProspect(r.prospect)} title="Open his board"
                    className="truncate text-left text-[14px] font-semibold text-ink underline-offset-2 hover:underline focus-visible:underline">
                    {r.prospect.name}
                  </button>
                  <span className={`text-[12px] font-semibold ${POS_COLOR[r.pos] ?? "text-ink-3"}`}>{r.pos}</span>
                  {r.prospect.overall_rank != null && <span className="text-[12px] text-ink-3">OVR {r.prospect.overall_rank}</span>}
                </span>
                <span className="block truncate text-[12px] text-ink-3">
                  {r.prospect.school || "No school"}{r.conference && <> · {r.conference}</>}
                </span>
              </span>
              {onPutBack && (
                <button type="button" onClick={() => onPutBack(r.prospect)} aria-label={`Put back: ${r.prospect.name}`}
                  title={`Put ${r.prospect.name} back on Chart Next (Undecided)`} className={buttonClass("secondary", "sm")}>
                  Put back
                </button>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function gameLabel(g: ScoutingGame): string {
  return `${g.season_year} ${g.opponent || "Unknown opponent"}`;
}

function TapeInHand({ r, known, onOpenGame }: { r: ChartNextRow; known: boolean; onOpenGame: (p: Prospect, gameId: string) => void }) {
  if (!known) return <span className="text-ink-3">—</span>;
  const n = r.unwatched.length;
  if (n === 0) {
    return (
      <span className="text-bad" title={r.logged > 0 ? "Every logged game has charted plays: log more of his games to keep going" : "No games logged"}>
        none
      </span>
    );
  }
  const newest = r.unwatched[0];
  return (
    <button
      type="button"
      onClick={() => onOpenGame(r.prospect, newest.id)}
      title={`Logged, not charted: ${r.unwatched.map(gameLabel).join(", ")}. Opens ${gameLabel(newest)} on Chart Game.`}
      className={buttonClass("secondary", "sm")}
    >
      {n} {n === 1 ? "game" : "games"}
      <span className="text-gold">Chart →</span>
    </button>
  );
}

function GamesNeeded({ r, known }: { r: ChartNextRow; known: boolean }) {
  if (r.gamesNeeded == null || r.perGame == null) return <span className="text-ink-3">—</span>;
  const own = r.charted != null && r.charted > 0 && r.n > 0;
  const rate = `${r.perGame.toFixed(0)} ${UNIT[r.pos]} a game (${own ? "his charted games" : `the ${r.pos} average`})`;
  const short = known ? Math.max(0, r.gamesNeeded - r.unwatched.length) : 0;
  return (
    <span title={`About ${r.gamesNeeded} more ${r.gamesNeeded === 1 ? "game" : "games"} at ${rate}`}>
      <span className="tabular-nums text-ink-2">≈{r.gamesNeeded}</span>
      {short > 0 && (
        <span className="ml-1.5 text-[12px] text-bad" title={`Tape in hand covers ${r.unwatched.length}: about ${short} more ${short === 1 ? "game" : "games"} to find and log`}>
          find {short}
        </span>
      )}
    </span>
  );
}
