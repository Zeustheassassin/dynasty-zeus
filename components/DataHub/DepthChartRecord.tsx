"use client";
// Players → Depth Charts, "Your record" (offseason depth chart plan D6): each
// season's chart graded against what happened (places at Week 1, draft adds
// against the draft, where players went), by the part of the year he made the
// call in, and the weight that record earns his chart in the next-season
// model. The rules: lib/depthChartGrade.ts; the reads: hooks/useChartRecord.ts.


import type { ChartRecordState } from "../../hooks/useChartRecord";
import {
  CHART_TRUST_TABLE, chartTrustFrom, pct, PHASE_LABEL, PRIOR_PLACES,
  type PhaseRecord, type Tally, type Tier, type TrustRead,
} from "../../lib/depthChartGrade";
import type { SeasonRecord } from "../../lib/depthChartRecord";
import { DRAFT_ROUND_LABEL, teamAbbr, type DraftRound, type PickRef } from "../../lib/depthChartBuilder";
import { usedLabel } from "../../lib/depthChartPicks";
import { nflDraftDay } from "../../lib/helpers/draftClass";
import type { RoomPos } from "../../lib/nflRooms";
import type { SleeperPlayer } from "../../lib/types";

const POS: readonly RoomPos[] = ["QB", "RB", "WR", "TE"];
const TIER_WORD: Record<Tier, string> = { 1: "starter", 2: "backup", 3: "deep" };
const share = (x: number) => `${Math.round(100 * x)}%`;
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

interface Props {
  season: number;
  record: ChartRecordState;
  players: Readonly<Record<string, Pick<SleeperPlayer, "full_name">>>;
  onOpen: (id: string) => void;
}

function DepthChartRecord({ season, record, players, onOpen }: Props) {
  const trust: TrustRead[] = record.trust ?? (["QB", "RB"] as const).map((p) => chartTrustFrom(CHART_TRUST_TABLE, p, null));
  const earned = record.trust != null;
  const name = (id: string) => players[id]?.full_name ?? `#${id}`;
  const summary = trust.map((t) => `${t.pos} ${share(t.trust)}`).join(", ");

  return (
    <details className="rounded-[12px] border border-line bg-surface/40 px-3 py-2">
      <summary className="cursor-pointer text-[13px] text-ink-2">
        <span className="font-semibold text-ink">Your record</span>
        {" · "}your order counts {summary} of a real Week-1 chart{earned ? " (earned by your record)" : " (the measured start)"}
      </summary>
      <div className="mt-2 space-y-3 text-[12px] text-ink-2">
        <p className="text-ink-3">
          Each season&apos;s chart is graded against what happened: every player in a room you ordered, your place for him
          (starter / backup / deep) against his team&apos;s Week-1 chart; your draft adds against the draft (an add tied to a
          pick on that pick first, then its round; Day 3 = rounds 4–7; a round off is &quot;near&quot;); a pick you called
          &quot;not a skill player&quot; on what it went on; where you said players go. Graded on the last chart you saved in each part of
          the year, so a February call is judged as a February call. That season&apos;s rookies aren&apos;t in places.
        </p>
        <ul className="space-y-1">
          {trust.map((t) => (
            <li key={t.pos}>
              <span className="font-semibold text-ink">{t.pos} order: {share(t.trust)}</span>
              {" · "}
              {t.n
                ? <>you were wrong about {share(t.own ?? 0)} of {t.n} places at this point of the year (read as {share(t.rate)}, next to {PRIOR_PLACES} places at the start&apos;s rate)</>
                : <>no places graded yet at this point of the year: read as a chart wrong about {share(t.priorRate)} of places, what the start stands on</>}
              . A chart copied from last season&apos;s last week is wrong about {share(t.lastSeasonRate)}.
            </li>
          ))}
        </ul>
        <p className="text-ink-3">
          The weight is the one that did best on {CHART_TRUST_TABLE.tested[0]}–{CHART_TRUST_TABLE.tested[1]} for a chart wrong as
          often as yours (its gain past chance, season totals of the top 200); none past chance = 0. WR and TE order isn&apos;t
          read (it measured as adding nothing). Never tuned to agree with you: only how often you&apos;re right moves it.
        </p>

        {record.error && <p className="text-gold">Couldn&apos;t read your record: {record.error}</p>}
        {!record.loaded && <p className="text-ink-3">Reading your record…</p>}
        {record.loaded && record.records.length === 0 && (
          <p>
            Nothing graded yet. Your {record.waiting[0] ?? season} chart is graded after the draft
            ({nflDraftDay(record.waiting[0] ?? season).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}: draft adds, and moves so far) and at
            Week 1 (places, moves). The weight moves from the first season graded at Week 1.
          </p>
        )}
        {record.records.map((r) => <SeasonBlock key={r.season} r={r} name={name} onOpen={onOpen} />)}
      </div>
    </details>
  );
}

function SeasonBlock({ r, name, onOpen }: { r: SeasonRecord; name: (id: string) => string; onOpen: (id: string) => void }) {
  return (
    <section aria-label={`${r.season} chart record`} className="space-y-2">
      <h4 className="text-[13px] font-semibold text-ink">
        {r.season} chart <span className="font-normal text-ink-3">· {r.days} day{r.days === 1 ? "" : "s"} saved{!r.week1 ? " · Week 1 not in yet: places wait for it" : ""}{!r.draft ? " · draft not in" : ""}</span>
      </h4>
      {r.notes.map((n) => <p key={n} className="text-ink-3">{n}</p>)}
      {r.phases.map((p) => <PhaseBlock key={p.phase} p={p} name={name} onOpen={onOpen} />)}
    </section>
  );
}

/** "Round 1" for a round add; "the round 1 pick from ATL" for one tied to a pick. */
const addName = (round: DraftRound, pick: PickRef | undefined) =>
  pick ? `the round ${pick.round} pick from ${teamAbbr(pick.original)}` : DRAFT_ROUND_LABEL[round];

const cell = (t: Tally) => `${pct(t)}${t.n ? ` of ${t.n}` : ""}`;

function PhaseBlock({ p, name, onOpen }: { p: PhaseRecord; name: (id: string) => string; onOpen: (id: string) => void }) {
  const g = p.grade;
  const wrongPlaces = (g.places ?? []).filter((c) => c.real != null && c.real !== c.mine);
  const draftMisses = (g.drafts ?? []).filter((d) => d.result === "near" || d.result === "miss");
  const notSkillMisses = (g.notSkill ?? []).filter((c) => !c.right);
  const wrongMoves = g.moves.filter((m) => m.result !== "as said" && m.result !== "left" && m.result !== "unknown");
  const misses = wrongPlaces.length + draftMisses.length + notSkillMisses.length + (g.surprises?.length ?? 0) + wrongMoves.length;
  const PlayerBtn = ({ id }: { id: string }) => (
    <button onClick={() => onOpen(id)} className="font-semibold text-ink underline decoration-ink-3 underline-offset-2 hover:decoration-ink">{name(id)}</button>
  );
  return (
    <div className="rounded-[10px] border border-line px-2.5 py-2">
      <div className="text-ink">
        <span className="font-semibold">{PHASE_LABEL[p.phase]}</span>
        <span className="text-ink-3"> · saved {day(g.day)}{g.leadDays != null ? ` · ${g.leadDays} days before Week 1` : ""}</span>
      </div>
      <dl className="mt-1 grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
        {p.places && <><dt className="text-ink-3">Places right</dt><dd>{POS.map((pos) => `${pos} ${cell(p.places![pos])}`).join(" · ")}</dd></>}
        {p.starters && <><dt className="text-ink-3">Your starters who started</dt><dd>{POS.map((pos) => `${pos} ${cell(p.starters![pos])}`).join(" · ")}</dd></>}
        {p.drafts && <><dt className="text-ink-3">Draft adds</dt><dd>{p.drafts.atPick > 0 && `${p.drafts.atPick} at your pick · `}{p.drafts.hit} in the round · {p.drafts.near} a round off · {p.drafts.miss} not taken · {p.drafts.surprises} round 1–2 picks not on your chart</dd></>}
        {p.drafts && p.drafts.notSkill.n > 0 && <><dt className="text-ink-3">&quot;Not a skill player&quot; picks</dt><dd>{cell(p.drafts.notSkill)}</dd></>}
        {g.moves.length > 0 && <><dt className="text-ink-3">Moves{g.movesFinal ? "" : " (so far)"}</dt><dd>{cell(p.moves)}</dd></>}
      </dl>
      {misses > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-ink-3">What you missed ({misses})</summary>
          <ul className="mt-1 space-y-0.5">
            {wrongPlaces.map((c) => (
              <li key={`p${c.teamId}${c.pos}${c.id}`}><PlayerBtn id={c.id} /> {teamAbbr(c.teamId)} {c.label}: you had him {TIER_WORD[c.mine]}, Week 1 had him {TIER_WORD[c.real!]}</li>
            ))}
            {draftMisses.map((d, i) => (
              <li key={`d${d.teamId}${d.pos}${i}`}>{teamAbbr(d.teamId)} {addName(d.round, d.pick)} {d.pos}: {d.took ? `took ${d.took.name} in round ${d.took.round} (a round off)` : "no " + d.pos + " in that round or next to it"}</li>
            ))}
            {notSkillMisses.map((c) => (
              <li key={`n${c.pick.round}-${c.pick.original}`}>{usedLabel(c.use)} ({addName(c.pick.round as DraftRound, c.pick)}): you said not a skill player; {teamAbbr(c.use.teamId)} took {c.use.pos} {c.use.name}</li>
            ))}
            {(g.surprises ?? []).map((s) => (
              <li key={`s${s.overall}`}>{teamAbbr(s.teamId)} took {s.pos} {s.name} at {s.overall} (round {s.round}): no draft add for him on your chart</li>
            ))}
            {wrongMoves.map((m) => (
              <li key={`m${m.id}`}><PlayerBtn id={m.id} />: you said {m.to != null ? `to ${teamAbbr(m.to)}` : "leaving"}; {m.result === "stayed" ? "he stayed" : m.result === "not signed" ? "not signed" : `he's at ${teamAbbr(m.at ?? null)}`}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export default DepthChartRecord;
