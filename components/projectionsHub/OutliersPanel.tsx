"use client";
// ============================================================
// Projections Hub — Outliers (2026-12-09). The players the model and the
// app's consensus are furthest apart on, graded once the week is final, and
// the season's tally of it for the February refit. The user: "The model is
// still learning and it needs to pay attention to the differences when
// outliers occur so it can fix them". The rules are in
// lib/projections/outliers.ts.
//
//   Week        the week picked at the top. Ahead: the latest saves, the
//               widest gaps first. Final: the same list with each player's
//               real points and whose line was closer.
//   Weeks left  the model's rest-of-season save against Sleeper's weekly
//               projections over the same weeks (hooks/useSleeperWeeks.ts).
//   Season      every graded week together: by which way the model leaned,
//               for the top players and by position, then week by week, and
//               what the tally says so far. Live weeks are the record; the
//               weeks before the model went live are read on its retro line.
//
// Everything is in the report card's scoring (PPR, TE +0.5), so the list
// seen before the games is the list graded after them. No table of its own:
// it reads what the hub already has (projection_week_grades, the week's
// saves, the rest-of-season save).
// ============================================================
import { useMemo, useState } from "react";
import DataTable, { type Column } from "../ui/DataTable";
import Segmented from "../ui/Segmented";
import Note from "../ui/Note";
import { Chip, Label } from "../LeagueHub/page/Bars";
import {
  aheadOutliers, gradedOutliers, outlierGroups, seasonOutliers, tallyOutliers, weeksLeftOutliers, MIN_TO_READ, OUTLIER_GAP, TOP_PLAYERS,
  type Outlier, type OutlierGroup, type OutlierLean, type OutlierTally, type OutlierWeek, type WeeksLeftOutlier,
} from "../../lib/projections/outliers";
import { REPORT_POSITIONS, type ReportPosition } from "../../lib/projections/reportCard";
import type { WeekGrade } from "../../lib/projections/hubRows";
import type { RosRow } from "../../lib/projections/outlook";
import type { WeekData } from "../../hooks/useProjectionsHub";
import type { OutlookData } from "../../hooks/useOutlook";
import { useSleeperWeeks } from "../../hooks/useSleeperWeeks";

interface Props {
  season: number;
  /** The week picked at the top of the hub, and what the hub read for it. */
  week: number | null;
  weekData: WeekData | null;
  /** Every finished week's graded rows. */
  grades: readonly WeekGrade[];
  /** The rest-of-season save (read by the hub once this tab opens). */
  restOfSeason: OutlookData<RosRow>;
  /** Sleeper id → name, for a graded row saved without one. */
  names: ReadonlyMap<string, string>;
  myPlayers: ReadonlySet<string>;
  onOpenPlayer: (id: string) => void;
  /** Picks a week at the top of the hub (a week of the season's tally opens its list). */
  onPickWeek: (week: number) => void;
}

type View = "week" | "left" | "season";
type LeanPick = "all" | OutlierLean;
type PosPick = "ALL" | ReportPosition;
type Scope = "live" | "season";

const pts = (x: number) => x.toFixed(1);
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)}`;
const pct = (x: number) => `${Math.round(100 * x)}%`;
const tone = (x: number) => (x > 0 ? "text-good" : x < 0 ? "text-bad" : "text-ink-2");
const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric" });
const weekSpan = (weeks: readonly number[]) => (weeks.length === 0 ? "" : weeks.length === 1 ? `Week ${weeks[0]}` : `Weeks ${weeks[0]}–${weeks[weeks.length - 1]}`);
const landedText = (t: OutlierTally) => (t.toward == null ? "–" : `${pct(t.toward)}${t.towardSe == null ? "" : ` ±${Math.round(100 * t.towardSe)}`}`);
const closerText = (t: OutlierTally) => `${t.modelCloser}–${t.consensusCloser}${t.ties ? `–${t.ties}` : ""}`;
const READ_TEXT = { model: "The model", consensus: "The consensus", open: "Too few to say" } as const;
const TOP_NOTE = `One of his position's top players that week by the average of the two lines (QB ${TOP_PLAYERS.QB}, RB ${TOP_PLAYERS.RB}, WR ${TOP_PLAYERS.WR}, TE ${TOP_PLAYERS.TE}), so neither side picks the group.`;
const LANDED_NOTE = "Where the real points fell between the two lines, over the outliers who played. 0% = on the model's line, 100% = on the consensus's, 50% = halfway: neither level was nearer. "
  + "It can pass either end (the real points beyond both lines). After ±: its standard error, in points of a percent.";

function Tile({ label, value, sub, valueClass = "text-ink", note }: { label: string; value: string; sub?: string; valueClass?: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border border-line bg-card px-4 py-3.5">
      <span className="flex items-center gap-1.5">
        <Label>{label}</Label>
        {note && <Note label={`What is ${label}`} heading={label}>{note}</Note>}
      </span>
      <span className={`truncate font-display text-[26px] font-semibold leading-none tabular-nums sm:text-[30px] ${valueClass}`}>{value}</span>
      {sub && <span className="text-[12px] text-ink-3">{sub}</span>}
    </div>
  );
}

/** The four numbers over a set of graded outliers. */
function TallyTiles({ rows }: { rows: readonly Outlier[] }) {
  const t = tallyOutliers(rows);
  const lower = rows.filter((o) => o.lean === "lower").length;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile
        label="Outliers" value={String(rows.length)}
        sub={`model lower on ${lower}, higher on ${rows.length - lower}${t.sat ? ` · ${t.sat} didn't play` : ""}`}
        note={`Players both project, with the two lines ${OUTLIER_GAP} points or more apart (PPR, TE +0.5). One who didn't play isn't graded: both lines are points given he plays.`}
      />
      <Tile
        label="Closer" value={closerText(t)} valueClass={tone(t.modelCloser - t.consensusCloser)}
        sub={`the model's line – the consensus's${t.ties ? " – even" : ""} · ${t.n} graded`}
        note="On each outlier who played: whose line was nearer his real points."
      />
      <Tile
        label="Average miss" value={t.n ? `${pts(t.modelMiss)} v ${pts(t.consensusMiss)}` : "–"} valueClass={tone(t.consensusMiss - t.modelMiss)}
        sub="the model against the consensus, points a player"
      />
      <Tile
        label="Real points landed" value={t.toward == null ? "–" : pct(t.toward)}
        sub={t.toward == null ? "nothing graded yet" : `of the way from the model's line to the consensus's${t.towardSe == null ? "" : ` (±${Math.round(100 * t.towardSe)})`}`}
        note={LANDED_NOTE}
      />
    </div>
  );
}

function PlayerCell({ id, name, sub, top, onOpen }: { id: string; name: string; sub: string; top: boolean; onOpen: (id: string) => void }) {
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={() => onOpen(id)} className="max-w-[12rem] truncate text-left font-medium text-ink hover:text-white hover:underline">{name}</button>
      <span className="whitespace-nowrap text-[12px] text-ink-3">{sub}</span>
      {top && <Chip tone="gold" className="h-5 px-2 text-[11px]">Top</Chip>}
    </span>
  );
}

const CLOSER_TEXT = { model: "Model", consensus: "Consensus", tie: "Even" } as const;

function Filters({ lean, setLean, pos, setPos, counts }: {
  lean: LeanPick; setLean: (l: LeanPick) => void; pos: PosPick; setPos: (p: PosPick) => void; counts: { all: number; lower: number; higher: number };
}) {
  return (
    <>
      <Segmented<LeanPick>
        label="Which way the model leaned"
        value={lean}
        onChange={setLean}
        options={[{ id: "all", label: `All ${counts.all}` }, { id: "lower", label: `Model lower ${counts.lower}` }, { id: "higher", label: `Model higher ${counts.higher}` }]}
      />
      <Segmented<PosPick> label="Position" value={pos} onChange={setPos} options={[{ id: "ALL", label: "All" }, ...REPORT_POSITIONS.map((p) => ({ id: p, label: p }))]} />
    </>
  );
}

/** The tally by group: which way the model leaned, the top players, each position. */
function GroupTable({ groups }: { groups: readonly OutlierGroup[] }) {
  const th = "border-y border-line px-3 py-2.5 text-right";
  const td = "px-3 py-2 text-right tabular-nums text-ink-2";
  return (
    <div className="rounded-[14px] border border-line bg-card">
      <div className="flex items-center gap-1.5 px-4 pt-3.5 pb-3 text-[13px] font-semibold text-ink">
        By which way the model leaned
        <Note label="How to read the tally" heading="How to read the tally">
          {`${LANDED_NOTE}\nTop players: ${TOP_NOTE}\nNearer: whose level was nearer for the group, said only with ${MIN_TO_READ} graded and the landing two standard errors clear of halfway.`}
        </Note>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]" aria-label="The outliers' tally by which way the model leaned, for the top players and by position">
          <thead>
            <tr className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
              <th scope="col" className="border-y border-line px-3 py-2.5 text-left">Outliers</th>
              <th scope="col" className={th}>Graded</th>
              <th scope="col" className={th}>Closer</th>
              <th scope="col" className={th}>Model miss</th>
              <th scope="col" className={th}>Consensus miss</th>
              <th scope="col" className={th}>Model line</th>
              <th scope="col" className={th}>Consensus line</th>
              <th scope="col" className={th}>Real</th>
              <th scope="col" className={th}>Landed</th>
              <th scope="col" className={th}>Nearer</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id} className="border-b border-line last:border-b-0">
                <td className="whitespace-nowrap px-3 py-2 text-ink">{g.label}</td>
                <td className={td}>{g.tally.n}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${tone(g.tally.modelCloser - g.tally.consensusCloser)}`}>{closerText(g.tally)}</td>
                <td className={td}>{g.tally.n ? pts(g.tally.modelMiss) : "–"}</td>
                <td className={td}>{g.tally.n ? pts(g.tally.consensusMiss) : "–"}</td>
                <td className={td}>{g.tally.n ? pts(g.tally.model) : "–"}</td>
                <td className={td}>{g.tally.n ? pts(g.tally.consensus) : "–"}</td>
                <td className={td}>{g.tally.n ? pts(g.tally.actual) : "–"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-ink">{landedText(g.tally)}</td>
                <td className={`whitespace-nowrap px-3 py-2 text-right ${g.tally.read === "model" ? "text-good" : g.tally.read === "consensus" ? "text-bad" : "text-ink-3"}`}>{READ_TEXT[g.tally.read]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** One line a group the tally is clear on: what a refit would take from it. */
function readLine(g: OutlierGroup): string {
  const t = g.tally;
  const level = t.model > 0 ? (t.actual / t.model).toFixed(2) : "–";
  const where = `${g.label}: over ${t.n} graded, the real points landed ${pct(t.toward ?? 0)} of the way from the model's line to the consensus's`;
  return t.read === "consensus"
    ? `${where}. The consensus's level was nearer: the model's line averaged ${pts(t.model)}, the consensus's ${pts(t.consensus)}, the real points ${pts(t.actual)} (real ÷ model ${level}).`
    : `${where}. The model's level was nearer: its line averaged ${pts(t.model)}, the consensus's ${pts(t.consensus)}, the real points ${pts(t.actual)}.`;
}

export default function OutliersPanel({ season, week, weekData, grades, restOfSeason, names, myPlayers, onOpenPlayer, onPickWeek }: Props) {
  const [view, setView] = useState<View>("week");
  const [lean, setLean] = useState<LeanPick>("all");
  const [pos, setPos] = useState<PosPick>("ALL");
  const [scopePick, setScopePick] = useState<Scope | null>(null);
  const keep = <R extends { lean: OutlierLean; pos: ReportPosition }>(rows: readonly R[]) =>
    rows.filter((o) => (lean === "all" || o.lean === lean) && (pos === "ALL" || o.pos === pos));
  const countsOf = (rows: readonly { lean: OutlierLean }[]) => ({ all: rows.length, lower: rows.filter((o) => o.lean === "lower").length, higher: rows.filter((o) => o.lean === "higher").length });
  const isMine = (o: { id: string }) => myPlayers.has(o.id);

  // ── The week ──
  const weekRead = weekData && weekData.week === week ? weekData : null;
  const gradedWeek = useMemo((): OutlierWeek | null => {
    if (!weekRead || weekRead.mode !== "finished") return null;
    const grade = grades.find((g) => g.week === weekRead.week);
    return grade ? gradedOutliers(grade, names) : null;
  }, [weekRead, grades, names]);
  const ahead = useMemo(() => (weekRead && weekRead.mode === "ahead" ? aheadOutliers(weekRead.week, weekRead.players) : null), [weekRead]);
  const weekRows = gradedWeek?.outliers ?? ahead ?? [];
  const isGraded = gradedWeek != null;

  const weekColumns = useMemo((): Column<Outlier>[] => [
    {
      id: "player", label: "Player", align: "left", sortValue: (o) => o.name, firstDir: "asc",
      render: (o) => <PlayerCell id={o.id} name={o.name} sub={[o.pos, o.team, o.opponent ? `v ${o.opponent}` : null].filter(Boolean).join(" ")} top={o.top} onOpen={onOpenPlayer} />,
    },
    { id: "model", label: "Model", sortValue: (o) => o.model, note: "The model's own line (not the line with your calls), given he plays.", render: (o) => <span className="tabular-nums text-ink">{pts(o.model)}</span> },
    { id: "consensus", label: "Consensus", sortValue: (o) => o.consensus, note: "The app's consensus: its blend of the outside sources.", render: (o) => <span className="tabular-nums text-ink">{pts(o.consensus)}</span> },
    {
      id: "gap", label: "Gap", sortValue: (o) => Math.abs(o.gap), note: "The model's line minus the consensus's. Sorted by its size, either way.",
      render: (o) => <span className="tabular-nums font-semibold text-ink">{signed(o.gap)}</span>,
    },
    ...(isGraded ? [
      {
        id: "real", label: "Real", sortValue: (o: Outlier) => (o.grade?.played ? o.grade.actual : null),
        render: (o: Outlier) => (o.grade?.played ? <span className="tabular-nums text-ink">{pts(o.grade.actual)}</span> : <span className="text-ink-3">Didn&apos;t play</span>),
      },
      {
        id: "closer", label: "Closer", align: "left" as const, sortValue: (o: Outlier) => o.grade?.closer ?? null, note: "Whose line was nearer his real points.",
        render: (o: Outlier) => {
          const c = o.grade?.closer;
          return c ? <span className={c === "model" ? "text-good" : c === "consensus" ? "text-bad" : "text-ink-2"}>{CLOSER_TEXT[c]}</span> : <span className="text-ink-3">–</span>;
        },
      },
      {
        id: "by", label: "Model closer by", core: false,
        sortValue: (o: Outlier) => (o.grade?.played ? Math.abs(o.consensus - o.grade.actual) - Math.abs(o.model - o.grade.actual) : null),
        note: "The consensus's miss minus the model's, in points. Minus = the consensus was closer.",
        render: (o: Outlier) => {
          if (!o.grade?.played) return <span className="text-ink-3">–</span>;
          const by = Math.abs(o.consensus - o.grade.actual) - Math.abs(o.model - o.grade.actual);
          return <span className={`tabular-nums ${tone(by)}`}>{signed(by)}</span>;
        },
      },
    ] satisfies Column<Outlier>[] : [
      {
        id: "plays", label: "Plays", sortValue: (o: Outlier) => o.pPlay,
        note: "The model's chance he plays. Its line is given he plays, so a doubtful player's line isn't marked down here.",
        render: (o: Outlier) => (o.pPlay == null ? <span className="text-ink-3">–</span> : <span className={`tabular-nums ${o.pPlay < 0.9 ? "text-gold" : "text-ink-2"}`}>{pct(o.pPlay)}</span>),
      },
    ] satisfies Column<Outlier>[]),
  ], [isGraded, onOpenPlayer]);

  // ── The weeks left ──
  const rosWeeks = useMemo(() => [...new Set(restOfSeason.rows.flatMap((r) => r.weeks.map((w) => w.w)))].sort((a, b) => a - b), [restOfSeason.rows]);
  const sleeper = useSleeperWeeks(season, rosWeeks, view === "left");
  const left = useMemo(() => (sleeper.weeks ? weeksLeftOutliers(restOfSeason.rows, sleeper.weeks) : null), [restOfSeason.rows, sleeper.weeks]);
  const leftMissing = left ? rosWeeks.filter((w) => !left.weeks.includes(w)) : [];
  const leftColumns = useMemo((): Column<WeeksLeftOutlier>[] => [
    {
      id: "player", label: "Player", align: "left", sortValue: (o) => o.name, firstDir: "asc",
      render: (o) => <PlayerCell id={o.id} name={o.name} sub={[o.pos, o.team].filter(Boolean).join(" ")} top={o.top} onOpen={onOpenPlayer} />,
    },
    { id: "model", label: "Model", sortValue: (o) => o.model, note: "The model's points a game he plays over these weeks (each game's line weighted by its chance he plays it).", render: (o) => <span className="tabular-nums text-ink">{pts(o.model)}</span> },
    { id: "consensus", label: "Consensus", sortValue: (o) => o.consensus, note: "Sleeper's weekly projections, averaged over the weeks it projects him.", render: (o) => <span className="tabular-nums text-ink">{pts(o.consensus)}</span> },
    {
      id: "gap", label: "Gap", sortValue: (o) => Math.abs(o.gap), note: "The model's points a game minus the consensus's. Sorted by its size, either way.",
      render: (o) => <span className="tabular-nums font-semibold text-ink">{signed(o.gap)}</span>,
    },
    {
      id: "games", label: "Games", sortValue: (o) => o.games,
      note: "The games the model expects him to play over these weeks (its chance to play each, added up), then the weeks Sleeper projects him in. The model marks every game down for the chance he misses it; Sleeper doesn't.",
      render: (o) => <span className="tabular-nums text-ink-2">{pts(o.games)} v {o.consensusGames}</span>,
    },
  ], [onOpenPlayer]);

  // ── The season ──
  const allWeeks = useMemo(() => seasonOutliers(grades, names), [grades, names]);
  const liveWeeks = useMemo(() => allWeeks.filter((w) => w.kind === "live"), [allWeeks]);
  // Live weeks are the record; until one is graded the earlier weeks are what there is.
  const scope: Scope = scopePick ?? (liveWeeks.length > 0 ? "live" : "season");
  const scopeWeeks = scope === "live" ? liveWeeks : allWeeks;
  const seasonRows = useMemo(() => scopeWeeks.flatMap((w) => w.outliers), [scopeWeeks]);
  const groups = useMemo(() => outlierGroups(seasonRows), [seasonRows]);
  const clear = groups.filter((g) => g.tally.read !== "open");
  const byWeek = useMemo(() => scopeWeeks.map((w) => ({ week: w.week, kind: w.kind, count: w.outliers.length, tally: tallyOutliers(w.outliers) })), [scopeWeeks]);
  type WeekRow = (typeof byWeek)[number];
  const byWeekColumns = useMemo((): Column<WeekRow>[] => [
    {
      id: "week", label: "Week", align: "left", sortValue: (r) => r.week, firstDir: "desc",
      render: (r) => (
        <button type="button" onClick={() => { onPickWeek(r.week); setView("week"); }} className="font-medium text-ink hover:text-white hover:underline">
          Week {r.week}{r.kind === "retro" ? <span className="ml-1.5 text-[12px] font-normal text-ink-3">retro</span> : null}
        </button>
      ),
    },
    { id: "count", label: "Outliers", sortValue: (r) => r.count, render: (r) => <span className="tabular-nums text-ink-2">{r.count}</span> },
    { id: "closer", label: "Closer", sortValue: (r) => r.tally.modelCloser - r.tally.consensusCloser, note: "Outliers the model's line was closer on – the consensus's.", render: (r) => <span className={`tabular-nums ${tone(r.tally.modelCloser - r.tally.consensusCloser)}`}>{closerText(r.tally)}</span> },
    { id: "modelMiss", label: "Model miss", sortValue: (r) => r.tally.modelMiss, render: (r) => <span className="tabular-nums text-ink-2">{r.tally.n ? pts(r.tally.modelMiss) : "–"}</span> },
    { id: "consensusMiss", label: "Consensus miss", sortValue: (r) => r.tally.consensusMiss, render: (r) => <span className="tabular-nums text-ink-2">{r.tally.n ? pts(r.tally.consensusMiss) : "–"}</span> },
    { id: "landed", label: "Landed", sortValue: (r) => r.tally.toward, note: LANDED_NOTE, render: (r) => <span className="tabular-nums text-ink">{landedText(r.tally)}</span> },
  ], [onPickWeek]);

  return (
    <div className="space-y-4">
      <div className="rounded-[14px] border border-line bg-card px-4 py-3.5 text-[13px] text-ink-3">
        <p>
          The players the model and the consensus are furthest apart on: {OUTLIER_GAP} points or more between the two lines. Once a week is final each one is graded
          (whose line was closer), and the season&apos;s tally shows where the model&apos;s level is off, for the February refit.{" "}
          <Note label="How the outliers work" heading="How the outliers work">
            {"Scoring: PPR with the TE bonus, like the report card, whatever league is picked, so the list before the games is the list graded after them.\n"
              + "The model's line is its own (not the line with your calls) and is given he plays. The consensus is the app's blend of the outside sources.\n"
              + "A player only one of them projects isn't listed: that is a call on who plays, and the Face-off counts those.\n"
              + `Top: ${TOP_NOTE}`}
          </Note>
        </p>
      </div>

      <Segmented<View>
        label="View"
        value={view}
        onChange={setView}
        options={[{ id: "week", label: week == null ? "Week" : `Week ${week}` }, { id: "left", label: "Weeks left" }, { id: "season", label: "Season tally" }]}
      />

      {view === "week" && (!weekRead ? <div className="h-64 animate-pulse rounded-[14px] bg-card" /> : (
        <>
          {isGraded ? (
            <>
              {gradedWeek.kind === "retro" && (
                <p className="rounded-[14px] border border-line bg-card px-4 py-2.5 text-[13px] text-ink-3">
                  A practice round: week {gradedWeek.week} was played before the model was saved ahead of the games. Its line here was made afterwards from the games before it, knowing who played.
                </p>
              )}
              <TallyTiles rows={gradedWeek.outliers} />
            </>
          ) : (
            <p className="text-[13px] text-ink-3" role="status">
              {weekRead.mode === "finished" ? `Week ${weekRead.week} has no model line to grade.`
                : weekRows.length === 0 ? `No two lines are ${OUTLIER_GAP} points apart for week ${weekRead.week} yet.`
                : `Week ${weekRead.week}: ${weekRows.length} player${weekRows.length === 1 ? "" : "s"} ${OUTLIER_GAP}+ points apart on the latest saves. They are graded once the week's real points are in (the Tuesday after).`}
            </p>
          )}
          <DataTable
            id="outliers-week"
            label={`The model's and the consensus's widest gaps, week ${weekRead.week}`}
            columns={weekColumns}
            rows={keep(weekRows)}
            rowKey={(o) => o.id}
            isMine={isMine}
            defaultSort={{ col: "gap", dir: "desc" }}
            sortedNote="The widest gaps first"
            pageSize={25}
            emptyText={weekRows.length === 0 ? "No outliers this week." : "No outliers like that."}
            toolbar={<Filters lean={lean} setLean={setLean} pos={pos} setPos={setPos} counts={countsOf(weekRows)} />}
          />
        </>
      ))}

      {view === "left" && (
        restOfSeason.missing ? (
          <div className="rounded-[14px] border border-gold/50 bg-card px-4 py-2.5 text-[13px] text-ink-2">Migration 120 isn&apos;t applied yet, so the model has no rest-of-season save to compare.</div>
        ) : restOfSeason.error ? (
          <div className="rounded-[14px] border border-bad/50 bg-card px-4 py-2.5 text-[13px] text-ink-2" role="alert">Couldn&apos;t read the rest-of-season save: {restOfSeason.error}</div>
        ) : restOfSeason.loading || sleeper.loading ? (
          <div className="h-64 animate-pulse rounded-[14px] bg-card" />
        ) : !restOfSeason.run || rosWeeks.length === 0 ? (
          <p className="rounded-[14px] border border-line bg-card px-4 py-6 text-center text-[13px] text-ink-3">No week is left to compare: the model&apos;s rest-of-season save has no game ahead.</p>
        ) : !left || left.weeks.length === 0 ? (
          <div className="rounded-[14px] border border-bad/50 bg-card px-4 py-2.5 text-[13px] text-ink-2" role="alert">Couldn&apos;t read Sleeper&apos;s weekly projections. Open this view again in a minute.</div>
        ) : (
          <>
            <p className="text-[13px] text-ink-3">
              {weekSpan(left.weeks)}: the model&apos;s rest-of-season save of {when(restOfSeason.run.taken_at)} against Sleeper&apos;s weekly projections, the lines the consensus Simulator reads.
              Points a game he plays, both ways; {OUTLIER_GAP}+ points apart makes the list. Each week is graded in its own list when it is played.
              {leftMissing.length > 0 ? ` Week${leftMissing.length === 1 ? "" : "s"} ${leftMissing.join(", ")} didn't load from Sleeper and ${leftMissing.length === 1 ? "is" : "are"} left out.` : ""}
            </p>
            <DataTable
              id="outliers-left"
              label={`The model's and the consensus's widest gaps over ${weekSpan(left.weeks).toLowerCase()}`}
              columns={leftColumns}
              rows={keep(left.rows)}
              rowKey={(o) => o.id}
              isMine={isMine}
              defaultSort={{ col: "gap", dir: "desc" }}
              sortedNote="The widest gaps a game first"
              pageSize={25}
              emptyText={left.rows.length === 0 ? "No outliers over the weeks left." : "No outliers like that."}
              toolbar={<Filters lean={lean} setLean={setLean} pos={pos} setPos={setPos} counts={countsOf(left.rows)} />}
            />
          </>
        )
      )}

      {view === "season" && (
        <>
          <div>
            <Segmented<Scope>
              label="Weeks"
              value={scope}
              onChange={setScopePick}
              options={[{ id: "live", label: `Live weeks${liveWeeks.length ? ` (${liveWeeks.length})` : " (none yet)"}` }, { id: "season", label: `Whole season (${allWeeks.length})` }]}
            />
          </div>
          {scope === "season" && allWeeks.some((w) => w.kind === "retro") && (
            <p className="rounded-[14px] border border-line bg-card px-4 py-2.5 text-[13px] text-ink-3">
              The weeks before the model went live are read on its retro line: made afterwards from the games before each week, knowing who played. More weeks to read a level from, but not the record.
            </p>
          )}
          {seasonRows.length === 0 ? (
            <p className="rounded-[14px] border border-line bg-card px-4 py-6 text-center text-[13px] text-ink-3">
              {scope === "live" ? "No live week has been graded yet. The first one shows up the Tuesday after it is played." : "No graded week has an outlier yet."}
            </p>
          ) : (
            <>
              <TallyTiles rows={seasonRows} />
              <div className="rounded-[14px] border border-line bg-card px-4 py-3.5 text-[13px]">
                <div className="font-semibold text-ink">What the tally says so far</div>
                {clear.length === 0 ? (
                  <p className="mt-1.5 text-ink-3">Nothing is clear yet. A group needs {MIN_TO_READ} graded outliers and a landing two standard errors clear of halfway before the tally names a side.</p>
                ) : (
                  <ul className="mt-1.5 space-y-1.5 text-ink-2">
                    {clear.map((g) => <li key={g.id}>{readLine(g)}</li>)}
                  </ul>
                )}
              </div>
              <GroupTable groups={groups} />
              <DataTable
                id="outliers-weeks" label="The outliers week by week" columns={byWeekColumns} rows={byWeek} rowKey={(r) => String(r.week)}
                defaultSort={{ col: "week", dir: "desc" }} toolbar={<span className="text-[13px] font-semibold text-ink">By week</span>}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
