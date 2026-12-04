"use client";
// ============================================================
// Projections Hub — Face-off (follow-up F2, 2026-12-04). Each finished week,
// in each of the user's leagues: the model's best lineup against the
// consensus's best lineup from the same roster, both scored with the real
// points (lib/projections/faceoff.ts has the rules; hooks/useFaceoff.ts the
// reads; migration 132). The user: "I want the model to be able to learn
// from its mistakes as quickly as possible … have them face off."
//
//   top      the model's record over the league-weeks, the points between
//            the two lineups, its record on the calls they split, and what
//            the user's own lineups scored next to the model's
//   calls    every call the two sides split, once however many leagues it
//            came up in, the model's worst misses first: who each started,
//            their real points, what each side said when the call was made,
//            and why the model went the other way
//   reasons  the model's record by why it split and by slot
//   leagues  the record a league; weeks  the record a week
//
// Live weeks (the model saved before every kickoff) are the record. The
// weeks before the model went live are shown apart: its lines there were
// made afterwards, knowing who played.
// ============================================================
import { useMemo, useState } from "react";
import DataTable, { type Column } from "../ui/DataTable";
import Segmented from "../ui/Segmented";
import Note from "../ui/Note";
import { Label } from "../LeagueHub/page/Bars";
import {
  faceoffCalls, faceoffRecord, tallyCalls,
  type FaceoffCall, type FaceoffKind, type FaceoffRecord, type FaceoffWeekRow, type FaceoffWhy,
} from "../../lib/projections/faceoff";
import type { FaceoffData } from "../../hooks/useFaceoff";

interface Props {
  data: FaceoffData;
  /** The league picked in the sidebar (null: All leagues): the league filter starts on it. */
  selectedLeagueId: string | null;
  /** Opens a player's Projections page. */
  onOpenPlayer: (id: string) => void;
}

const PICKER = "h-11 max-w-[16rem] rounded-[9px] border border-line-strong bg-ground px-2.5 text-[13px] text-ink focus:border-ink-3 focus:outline-none sm:h-8";
const WHY_LABEL: Record<FaceoffWhy, string> = {
  chance: "Chance to play", no_line: "No model line", line: "Its line", empty: "Slot left open",
};
const WHY_NOTE: Record<FaceoffWhy, string> = {
  chance: "The model had the consensus's player at the higher line, but marked him down for his chance to play.",
  no_line: "The model had no line for the consensus's player (it had him out, or didn't list him).",
  line: "The model simply projected its own player for more.",
  empty: "One side had nobody to start there.",
};

const pts = (x: number) => x.toFixed(1);
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)}`;
const tone = (x: number) => (x > 0 ? "text-good" : x < 0 ? "text-bad" : "text-ink-2");
const recordText = (r: { w: number; l: number; t?: number }) => `${r.w}–${r.l}${r.t ? `–${r.t}` : ""}`;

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

interface GroupRow {
  id: string;
  name: string;
  record: FaceoffRecord;
  splits: number;
}

function groupRows(rows: readonly FaceoffWeekRow[], key: (r: FaceoffWeekRow) => string, name: (r: FaceoffWeekRow) => string): GroupRow[] {
  const groups = new Map<string, { name: string; rows: FaceoffWeekRow[] }>();
  for (const r of rows) {
    const k = key(r);
    const hit = groups.get(k);
    if (hit) hit.rows.push(r);
    else groups.set(k, { name: name(r), rows: [r] });
  }
  return [...groups].map(([id, g]) => ({ id, name: g.name, record: faceoffRecord(g.rows), splits: g.rows.reduce((s, r) => s + r.result.d.length, 0) }));
}

const recordColumns = (first: Column<GroupRow>, withYours: boolean): Column<GroupRow>[] => [
  first,
  {
    id: "record", label: "Record", sortValue: (r) => r.record.w - r.record.l,
    note: "League-weeks the model's lineup outscored the consensus's, was outscored, and (third number) scored the same.",
    render: (r) => <span className={`tabular-nums ${tone(r.record.w - r.record.l)}`}>{recordText(r.record)}</span>,
  },
  { id: "model", label: "Model", sortValue: (r) => r.record.model, render: (r) => <span className="tabular-nums text-ink">{pts(r.record.model)}</span> },
  { id: "consensus", label: "Consensus", sortValue: (r) => r.record.consensus, render: (r) => <span className="tabular-nums text-ink">{pts(r.record.consensus)}</span> },
  {
    id: "gap", label: "Gap", sortValue: (r) => r.record.gap, note: "The model's lineups minus the consensus's, real points.",
    render: (r) => <span className={`tabular-nums font-semibold ${tone(r.record.gap)}`}>{signed(r.record.gap)}</span>,
  },
  ...(withYours ? [{
    id: "yours", label: "Yours", sortValue: (r: GroupRow) => r.record.yours, note: "What you started in the same slots.",
    render: (r: GroupRow) => <span className="tabular-nums text-ink-2">{pts(r.record.yours)}</span>,
  } satisfies Column<GroupRow>] : []),
  {
    id: "best", label: "Best", core: false, sortValue: (r) => r.record.best, note: "The most the roster could have scored in those slots, in hindsight.",
    render: (r) => <span className="tabular-nums text-ink-3">{pts(r.record.best)}</span>,
  },
  { id: "splits", label: "Splits", sortValue: (r) => r.splits, note: "Slots the two sides filled with different players.", render: (r) => <span className="tabular-nums text-ink-2">{r.splits}</span> },
];

type Outcome = "all" | "lost" | "won";

/** A side's player in a call: his name (opens his Projections page), position and real points. */
function PlayerCell({ p, onOpen }: { p: FaceoffCall["m"]; onOpen: (id: string) => void }) {
  if (!p) return <span className="text-ink-3">nobody</span>;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <button type="button" onClick={() => onOpen(p.id)} className="max-w-[11rem] truncate text-left font-medium text-ink hover:text-white hover:underline">{p.name}</button>
      <span className="text-[12px] text-ink-3">{p.pos}</span>
      <span className="tabular-nums text-ink-2">{pts(p.pts)}</span>
    </span>
  );
}

export default function FaceoffPanel({ data, selectedLeagueId, onOpenPlayer }: Props) {
  const liveCount = useMemo(() => data.rows.filter((r) => r.kind === "live").length, [data.rows]);
  const retroCount = data.rows.length - liveCount;
  // Live weeks are the record; until one has finished, the earlier weeks are what there is to show.
  const [kindPick, setKindPick] = useState<FaceoffKind | null>(null);
  const kind: FaceoffKind = kindPick ?? (liveCount > 0 ? "live" : "retro");
  // The league filter follows the sidebar's league until one is picked here.
  const [leaguePick, setLeaguePick] = useState<{ under: string | null; id: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome>("all");

  const ofKind = useMemo(() => data.rows.filter((r) => r.kind === kind), [data.rows, kind]);
  const leagues = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of ofKind) if (!seen.has(r.leagueId)) seen.set(r.leagueId, r.leagueName);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [ofKind]);
  const wanted = leaguePick && leaguePick.under === selectedLeagueId ? leaguePick.id : selectedLeagueId ?? "all";
  const leagueId = wanted !== "all" && leagues.some((l) => l.id === wanted) ? wanted : "all";
  const rows = useMemo(() => (leagueId === "all" ? ofKind : ofKind.filter((r) => r.leagueId === leagueId)), [ofKind, leagueId]);

  const record = useMemo(() => faceoffRecord(rows), [rows]);
  const calls = useMemo(() => faceoffCalls(rows), [rows]);
  const callTally = useMemo(() => tallyCalls(calls), [calls]);
  const shownCalls = useMemo(() => (outcome === "all" ? calls : calls.filter((c) => (outcome === "won" ? c.gap > 0 : c.gap < 0))), [calls, outcome]);
  const byLeague = useMemo(() => groupRows(rows, (r) => r.leagueId, (r) => r.leagueName), [rows]);
  const byWeek = useMemo(() => groupRows(rows, (r) => String(r.week), (r) => `Week ${r.week}`), [rows]);
  const reasons = useMemo(() => {
    const groups: Array<{ id: string; name: string; note?: string; calls: FaceoffCall[] }> = [
      ...(Object.keys(WHY_LABEL) as FaceoffWhy[]).map((why) => ({ id: `why:${why}`, name: WHY_LABEL[why], note: WHY_NOTE[why], calls: calls.filter((c) => c.why === why) })),
      ...[...new Set(calls.map((c) => c.slot))].sort().map((slot) => ({ id: `slot:${slot}`, name: `${slot} calls`, calls: calls.filter((c) => c.slot === slot) })),
    ];
    return groups.filter((g) => g.calls.length > 0).map((g) => ({ ...g, tally: tallyCalls(g.calls) }));
  }, [calls]);

  const callColumns = useMemo((): Column<FaceoffCall>[] => [
    { id: "week", label: "Week", align: "left", sortValue: (c) => c.week, firstDir: "desc", render: (c) => <span className="tabular-nums text-ink-2">W{c.week}</span> },
    { id: "slot", label: "Slot", align: "left", sortValue: (c) => c.slot, render: (c) => <span className="text-ink-2">{c.slot}</span> },
    { id: "model", label: "Model started", align: "left", sortValue: (c) => c.m?.name ?? null, note: "The model's player and his real points.", render: (c) => <PlayerCell p={c.m} onOpen={onOpenPlayer} /> },
    { id: "consensus", label: "Consensus started", align: "left", sortValue: (c) => c.c?.name ?? null, note: "The consensus's player and his real points.", render: (c) => <PlayerCell p={c.c} onOpen={onOpenPlayer} /> },
    {
      id: "gap", label: "Gap", sortValue: (c) => c.gap, firstDir: "asc",
      note: "The model's player minus the consensus's, real points (averaged when the call came up in several leagues). Minus = the model got it wrong.",
      render: (c) => <span className={`tabular-nums font-semibold ${tone(c.gap)}`}>{signed(c.gap)}</span>,
    },
    {
      id: "why", label: "Why", align: "left", sortValue: (c) => WHY_LABEL[c.why],
      note: "Why the model went the other way.\nChance to play: it had the consensus's player at the higher line but marked him down for his chance to play.\nNo model line: it had him out or didn't list him.\nIts line: it simply projected its own player for more.",
      render: (c) => <span className="text-ink-2">{WHY_LABEL[c.why]}</span>,
    },
    {
      id: "modelSaid", label: "Model said", align: "left", core: false,
      note: "The model's expected points for its player and for the consensus's when the call was made (the earlier of their two kickoffs). In brackets: a line it marked down, and the chance to play it used.",
      render: (c) => {
        const one = (p: FaceoffCall["m"]) => (!p ? "–" : p.ml == null ? "no line" : p.mp != null && p.mp < 1 ? `${pts(p.me)} (${pts(p.ml)} × ${Math.round(p.mp * 100)}%)` : pts(p.me));
        return <span className="tabular-nums text-ink-2">{one(c.m)} vs {one(c.c)}</span>;
      },
    },
    {
      id: "consensusSaid", label: "Consensus said", align: "left", core: false,
      note: "The consensus's points for the model's player and for its own, at the same moment.",
      render: (c) => <span className="tabular-nums text-ink-2">{c.m ? pts(c.m.ce) : "–"} vs {c.c ? pts(c.c.ce) : "–"}</span>,
    },
    {
      id: "you", label: "You started", align: "left", core: false, sortValue: (c) => c.youModel - c.youConsensus,
      render: (c) => {
        const n = c.leagues.length;
        const text = c.youModel === n ? "The model's" : c.youConsensus === n ? "The consensus's"
          : c.youModel + c.youConsensus === 0 ? "Neither" : `Model's in ${c.youModel}, consensus's in ${c.youConsensus}`;
        return <span className="text-ink-2">{text}</span>;
      },
    },
    {
      id: "leagues", label: "Leagues", sortValue: (c) => c.leagues.length, note: "How many of your leagues the call came up in.",
      render: (c) => <span className="tabular-nums text-ink-2" title={c.leagues.join(", ")}>{c.leagues.length}</span>,
    },
  ], [onOpenPlayer]);

  const leagueColumns = useMemo(() => recordColumns(
    { id: "league", label: "League", align: "left", sortValue: (r) => r.name, firstDir: "asc", render: (r) => <span className="font-medium text-ink">{r.name}</span> }, true), []);
  const weekColumns = useMemo(() => recordColumns(
    { id: "week", label: "Week", align: "left", sortValue: (r) => Number(r.id), firstDir: "desc", render: (r) => <span className="font-medium text-ink">{r.name}</span> }, true), []);

  if (data.missing) {
    return (
      <div className="rounded-[14px] border border-gold/50 bg-card px-4 py-2.5 text-[13px] text-ink-2">
        Migration 132 isn&apos;t applied yet, so no face-off is saved. Run supabase/migrations/132_lineup_faceoff_weeks.sql in the Supabase SQL editor, then open this tab again.
      </div>
    );
  }
  if (data.error && data.rows.length === 0) {
    return <div className="rounded-[14px] border border-bad/50 bg-card px-4 py-2.5 text-[13px] text-ink-2" role="alert">Couldn&apos;t read the face-off: {data.error}</div>;
  }
  if (data.loading) return <div className="h-64 animate-pulse rounded-[14px] bg-card" />;

  const working = data.filling ? "Working out the weeks not read yet; they appear here as they finish." : data.pending > 0 ? `${data.pending} league-weeks are still to read: open this tab again in a minute.` : null;
  const avg = record.n ? record.gap / record.n : 0;
  const you = record.yours - record.model;

  return (
    <div className="space-y-4">
      <div className="rounded-[14px] border border-line bg-card px-4 py-3.5 text-[13px] text-ink-3">
        <p>
          Every finished week, in each of your leagues: the lineup the model would have set from your roster against the lineup the consensus would have set,
          both scored with the real points. Each side locks a player at his kickoff, on what it said just before it.{" "}
          <Note label="How the face-off works" heading="How the face-off works">
            {"Only QB, RB, WR, TE and flex slots are faced off (the model has no line for kickers, defenses or IDP).\n"
              + "The model: his line from the newest save before that kickoff × his chance to play. The consensus: the app's blend of the outside sources saved before that kickoff.\n"
              + "A player the app's injury tags had ruled out at that moment counts 0 for both. Taxi-squad players are left out.\n"
              + "Real points are Sleeper's own for the league."}
          </Note>
        </p>
        {working && <p className="mt-1.5 text-ink-2" role="status">{working}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented<FaceoffKind>
          label="Weeks"
          value={kind}
          onChange={setKindPick}
          options={[{ id: "live", label: `Live weeks${liveCount ? "" : " (none yet)"}` }, { id: "retro", label: "Earlier weeks" }]}
        />
        {leagues.length > 1 && (
          <select value={leagueId} onChange={(e) => setLeaguePick({ under: selectedLeagueId, id: e.target.value })} aria-label="League" className={PICKER}>
            <option value="all">All leagues</option>
            {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
      </div>

      {kind === "retro" && retroCount > 0 && (
        <p className="rounded-[14px] border border-line bg-card px-4 py-2.5 text-[13px] text-ink-3">
          A practice round, not the record: these weeks were played before the model was saved ahead of the games. Its lines here were made afterwards from the games before each week, knowing who played,
          so both sides pick only from players who played. The consensus is each source&apos;s final number for the week.
        </p>
      )}

      {rows.length === 0 ? (
        <p className="rounded-[14px] border border-line bg-card px-4 py-6 text-center text-[13px] text-ink-3">
          {data.filling ? "Reading your leagues' weeks…"
            : kind === "live" ? "No live week has finished yet. The first week the model was saved before every kickoff shows up here the Tuesday after it is played."
              : "No earlier week could be faced off."}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              label="Model's record" value={recordText(record)} valueClass={tone(record.w - record.l)}
              sub={`${record.n} league-week${record.n === 1 ? "" : "s"}${record.same ? ` · same lineup in ${record.same}` : ""}`}
              note="League-weeks the model's lineup outscored the consensus's, and was outscored. A third number counts the weeks they scored the same (usually the same lineup)."
            />
            <Tile
              label="Points" value={signed(record.gap)} valueClass={tone(record.gap)}
              sub={`${signed(avg)} a league-week · model ${pts(record.model)}, consensus ${pts(record.consensus)}`}
              note="The model's lineups minus the consensus's, real points, over every league-week shown."
            />
            <Tile
              label="Split calls" value={`${callTally.won}–${callTally.lost}`} valueClass={tone(callTally.won - callTally.lost)}
              sub={`${callTally.n} call${callTally.n === 1 ? "" : "s"} where they started different players · ${signed(callTally.gap)} pts`}
              note="Each call the two sides split, counted once however many leagues it came up in. Won = the model's player outscored the consensus's."
            />
            <Tile
              label="Your lineups" value={signed(you)} valueClass={tone(you)}
              sub={`against the model's · yours ${pts(record.yours)}, best possible ${pts(record.best)}`}
              note="What you started in the same slots, minus the model's lineups. Plus = you beat the model."
            />
          </div>

          <DataTable
            id="faceoff-calls"
            label="The calls the model and the consensus split"
            columns={callColumns}
            rows={shownCalls}
            rowKey={(c) => c.key}
            defaultSort={{ col: "gap", dir: "asc" }}
            sortedNote="The model's worst misses first"
            pageSize={20}
            emptyText={calls.length === 0 ? "The two sides set the same lineup every time." : "No calls like that."}
            toolbar={(
              <>
                <span className="text-[13px] font-semibold text-ink">The calls they split</span>
                <Segmented<Outcome>
                  label="Which calls"
                  value={outcome}
                  onChange={setOutcome}
                  options={[{ id: "all", label: `All ${calls.length}` }, { id: "lost", label: `Model lost ${callTally.lost}` }, { id: "won", label: `Model won ${callTally.won}` }]}
                />
              </>
            )}
          />

          {reasons.length > 0 && (
            <div className="rounded-[14px] border border-line bg-card">
              <div className="px-4 pt-3.5 pb-3 text-[13px] font-semibold text-ink">Where the split calls come from</div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[13px]" aria-label="The model's record on split calls by reason and by slot">
                  <thead>
                    <tr className="text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">
                      <th scope="col" className="border-y border-line px-3 py-2.5 text-left">Calls</th>
                      <th scope="col" className="border-y border-line px-3 py-2.5 text-right">Count</th>
                      <th scope="col" className="border-y border-line px-3 py-2.5 text-right">Model won</th>
                      <th scope="col" className="border-y border-line px-3 py-2.5 text-right">Model lost</th>
                      <th scope="col" className="border-y border-line px-3 py-2.5 text-right">Points</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reasons.map((g) => (
                      <tr key={g.id} className="border-b border-line last:border-b-0">
                        <td className="whitespace-nowrap px-3 py-2 text-ink">
                          <span className="inline-flex items-center gap-1.5">{g.name}{g.note && <Note label={`What is ${g.name}`} heading={g.name}>{g.note}</Note>}</span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink-2">{g.tally.n}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink-2">{g.tally.won}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink-2">{g.tally.lost}</td>
                        <td className={`px-3 py-2 text-right tabular-nums font-semibold ${tone(g.tally.gap)}`}>{signed(g.tally.gap)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {leagueId === "all" && byLeague.length > 1 && (
            <DataTable
              id="faceoff-leagues" label="The face-off by league" columns={leagueColumns} rows={byLeague} rowKey={(r) => r.id}
              defaultSort={{ col: "gap", dir: "desc" }} toolbar={<span className="text-[13px] font-semibold text-ink">By league</span>}
            />
          )}
          {byWeek.length > 1 && (
            <DataTable
              id="faceoff-weeks" label="The face-off by week" columns={weekColumns} rows={byWeek} rowKey={(r) => r.id}
              defaultSort={{ col: "week", dir: "desc" }} toolbar={<span className="text-[13px] font-semibold text-ink">By week</span>}
            />
          )}
        </>
      )}
    </div>
  );
}
