"use client";
// Players → Depth Charts → Mock draft (2026-12-28): the whole coming NFL draft
// with the user's call at every pick, rounds 1–7, and a running grid of how
// many QB / RB / WR / TE he has going in each round. The user: "shows you what
// i have predicited at every slot. So i an confirm that i dont have to many of
// certain positions etc being drafted during any singular stage of the draft".
// The calls are the ones on each team's pick strip (the same select, the same
// save): changing one here changes that team's room. Beside each count: what
// the last ten drafts took in that round (lib/mockDraft.ts DRAFT_USUAL); a
// count above the most any of them took is marked.

import React, { useMemo, useState } from "react";
import type { ContractSituationResponse, PickSlot } from "../../lib/contractSituation";
import { DRAFT_ROUND_LABEL, TE_KIND_LABEL, teamAbbr, type DepthChartDoc, type PickRef, type TeKind } from "../../lib/depthChartBuilder";
import {
  DRAFT_USUAL, MOCK_ROUNDS, USUAL_SEASONS, mockBoard, mockCounts, overUsual,
  type LooseAdd, type MockCount, type MockPick,
} from "../../lib/mockDraft";
import { pickLabel } from "../../lib/nflDraftOrder";
import { ROOM_POSITIONS, type RoomPos } from "../../lib/nflRooms";
import { STATUS_CLASSES } from "../../lib/uiTheme";
import PickCallSelect from "./PickCallSelect";
import Segmented from "../ui/Segmented";
import EmptyState from "../ui/EmptyState";

type Show = "all" | "called" | "open" | RoomPos;
const SHOW: readonly { id: Show; label: string }[] = [
  { id: "all", label: "All" }, { id: "called", label: "Called" },
  ...ROOM_POSITIONS.map((pos) => ({ id: pos, label: pos })),
  { id: "open", label: "No call" },
];

const shows = (p: MockPick, show: Show) =>
  show === "all" || (show === "called" ? p.choice != null : show === "open" ? p.choice == null : p.choice === show);

const USUAL_SPAN = `${USUAL_SEASONS.first}–${USUAL_SEASONS.last}`;

interface Props {
  season: number;
  situation: ContractSituationResponse | null;
  doc: DepthChartDoc;
  onChoose: (p: PickRef, choice: RoomPos | "none" | null, teKind: TeKind | null) => void;
  /** Open a team's rooms. */
  onGoTo: (teamId: number) => void;
}

function DepthChartMock({ season, situation, doc, onChoose, onGoTo }: Props) {
  const [show, setShow] = useState<Show>("all");
  const board = useMemo(() => mockBoard(situation, season, doc), [situation, season, doc]);
  const counts = useMemo(() => mockCounts(board), [board]);

  if (!situation) return <EmptyState>Loading the {season} draft&apos;s picks…</EmptyState>;
  if (!board.picks.length) return <EmptyState>The {season} draft&apos;s picks aren&apos;t listed yet.</EmptyState>;

  const order = situation.draftOrder?.year === season ? situation.draftOrder : null;
  const called = counts.total.picks - counts.total.open;
  const day3Loose = board.loose.filter((a) => a.bucket === 4);

  return (
    <section aria-label={`Your ${season} mock draft`} className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-[15px] font-semibold text-ink">
          Your {season} mock draft
          <span className="ml-2 text-[13px] font-normal tabular-nums text-ink-2">{called} of {counts.total.picks} picks called</span>
        </h3>
        <p className="text-[12px] text-ink-3">
          Every pick with your call on it, the same call as on a team&apos;s pick strip: change it here and that team&apos;s room changes with it.
          {order
            ? order.basis === "final" ? " The final order." : " Today's order; it moves until the playoffs end."
            : " The order isn't known yet: picks by round only."}
          {situation.compPicks?.year === season && ` Compensatory picks are ${situation.compPicks.source} until the NFL awards them in March.`}
          {board.orphans > 0 && ` ${board.orphans} of your calls ${board.orphans === 1 ? "is" : "are"} on a pick no team holds now (not counted).`}
        </p>
      </div>

      <CountGrid counts={counts} />

      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Which picks to list" options={SHOW} value={show} onChange={setShow} />
      </div>

      {MOCK_ROUNDS.map((round) => (
        <RoundCard key={round} round={round} count={counts.rounds[round]} show={show}
          picks={board.picks.filter((p) => p.slot.round === round)}
          loose={board.loose.filter((a) => a.bucket === round)}
          onChoose={onChoose} onGoTo={onGoTo} />
      ))}

      {day3Loose.length > 0 && (show === "all" || show === "called" || day3Loose.some((a) => a.pos === show)) && (
        <div className="rounded-[14px] border border-line bg-card px-3 py-2">
          <h4 className="text-[14px] font-semibold text-ink">Day 3, round not set</h4>
          <LooseLine loose={show === "all" || show === "called" ? day3Loose : day3Loose.filter((a) => a.pos === show)} onGoTo={onGoTo} />
        </div>
      )}
    </section>
  );
}

// ── The running grid ───────────────────────────────────────────────────────

function CountGrid({ counts }: { counts: ReturnType<typeof mockCounts> }) {
  const rows: { label: string; usual: number | "total" | null; c: MockCount; strong?: boolean }[] = [
    ...MOCK_ROUNDS.map((r) => ({ label: `Round ${r}`, usual: r as number, c: counts.rounds[r] })),
    ...(counts.day3Loose ? [{ label: "Day 3, round not set", usual: null, c: counts.day3Loose }] : []),
    { label: "All rounds", usual: "total" as const, c: counts.total, strong: true },
  ];
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-[13px] tabular-nums">
          <caption className="sr-only">How many of each position you have going in each round, beside what drafts usually take</caption>
          <thead className="text-[12px] uppercase tracking-[.06em] text-ink-3">
            <tr>
              <th scope="col" className="px-3 py-1.5 text-left">Round</th>
              {ROOM_POSITIONS.map((pos) => <th key={pos} scope="col" className="px-2 py-1.5 text-left">{pos}</th>)}
              <th scope="col" className="px-2 py-1.5 text-right" title="Picks you called &quot;Not a skill player&quot;">Not skill</th>
              <th scope="col" className="px-2 py-1.5 text-right" title="Picks you haven't called">No call</th>
              <th scope="col" className="px-3 py-1.5 text-right">Picks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map(({ label, usual, c, strong }) => (
              <tr key={label} className={strong ? "bg-ground" : undefined}>
                <th scope="row" className={`whitespace-nowrap px-3 py-1.5 text-left ${strong ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{label}</th>
                {ROOM_POSITIONS.map((pos) => {
                  const u = usual != null ? DRAFT_USUAL[usual][pos] : undefined;
                  const over = overUsual(c.pos[pos], u);
                  return (
                    <td key={pos} className="px-2 py-1.5 text-left align-top">
                      <span className={over ? `rounded border px-1 text-[14px] font-semibold ${STATUS_CLASSES.warning}` : `text-[14px] font-semibold ${c.pos[pos] ? "text-ink" : "text-ink-3"}`}
                        title={over && u ? `More than any ${USUAL_SPAN} draft took ${usual === "total" ? "in all" : "in this round"} (the most: ${u[2]})` : undefined}>
                        {c.pos[pos]}
                      </span>
                      {u && <span className="block whitespace-nowrap text-[11px] text-ink-3 sm:ml-1.5 sm:inline">usual {u[0].toFixed(1)} · {u[1]}–{u[2]}</span>}
                      {pos === "TE" && (c.teRec > 0 || c.teBlock > 0) && (
                        <span className="block whitespace-nowrap text-[11px] text-ink-2">{c.teRec} receiving · {c.teBlock} blocking</span>
                      )}
                    </td>
                  );
                })}
                <td className="px-2 py-1.5 text-right align-top text-ink-2">{c.picks ? c.none : ""}</td>
                <td className="px-2 py-1.5 text-right align-top text-ink-3">{c.picks ? c.open : ""}</td>
                <td className="px-3 py-1.5 text-right align-top text-ink-3">{c.picks || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-3 py-1.5 text-[12px] text-ink-3">
        Usual = what the {USUAL_SPAN} drafts took there: the average, then the fewest and the most.{" "}
        <span className="text-gold">Gold</span> = more than any of them took. A low count only means picks you haven&apos;t called yet.
        {counts.total.loose > 0 && ` ${counts.total.loose} of your calls ${counts.total.loose === 1 ? "is a round add" : "are round adds"} not tied to a pick: counted in ${counts.day3Loose ? "its round, or under Day 3" : "its round"}.`}
      </p>
    </div>
  );
}

// ── One round ──────────────────────────────────────────────────────────────

const ROW_SELECT = "h-8 w-[9.25rem] shrink-0 rounded-[8px] border border-line-strong bg-ground px-1 text-[12px] font-semibold focus:border-ink-3 focus:outline-none sm:h-7";

function slotTitle(p: PickSlot): string {
  const path = p.via.length > 1 ? `${p.via.map((t) => teamAbbr(t)).join(" → ")}. ` : "";
  const comp = p.comp ? `A compensatory pick${p.departure ? ` for losing ${p.departure}` : ""}${p.projected ? " (projected)" : ""}. ` : "";
  return `${path}${comp}${p.conditional ? "Held on a condition of the trade. " : ""}Open the team`;
}

function RoundCard({ round, count, show, picks, loose, onChoose, onGoTo }: {
  round: number; count: MockCount; show: Show; picks: readonly MockPick[]; loose: readonly LooseAdd[];
  onChoose: Props["onChoose"]; onGoTo: Props["onGoTo"];
}) {
  const listed = picks.filter((p) => shows(p, show));
  const looseListed = show === "all" || show === "called" ? loose : loose.filter((a) => a.pos === show);
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-card">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line px-3 py-2">
        <h4 className="text-[14px] font-semibold text-ink">Round {round}</h4>
        <span className="text-[12px] tabular-nums text-ink-2">
          {ROOM_POSITIONS.map((pos) => `${pos} ${count.pos[pos]}`).join(" · ")} · not skill {count.none} · no call {count.open}
        </span>
        <span className="text-[12px] tabular-nums text-ink-3">{count.picks} picks</span>
      </div>
      {listed.length === 0
        ? <p className="px-3 py-2 text-[13px] text-ink-3">{show === "all" ? "No picks listed." : "None in this round."}</p>
        : (
          <ol className="columns-1 gap-x-0 md:columns-2 xl:columns-3 2xl:columns-4">
            {listed.map((p) => {
              const label = pickLabel(p.slot.round, p.slot.overall);
              const tone = p.choice == null ? "text-ink-3" : p.choice === "none" ? "text-ink-2" : "text-gold";
              return (
                <li key={p.key} className="flex break-inside-avoid items-center gap-1.5 border-b border-line px-2 py-1">
                  <span className="w-11 shrink-0 text-[12px] font-semibold tabular-nums text-ink-2">{label}</span>
                  <button onClick={() => onGoTo(p.holder)} title={slotTitle(p.slot)}
                    className="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-ink decoration-ink-3 underline-offset-2 hover:underline">
                    {teamAbbr(p.holder)}
                    {p.slot.original !== p.holder && <span className="font-normal text-ink-3"> from {teamAbbr(p.slot.original)}</span>}
                    {p.slot.comp != null && <span className="font-normal text-ink-3"> comp</span>}
                    {p.slot.conditional && <span className="font-normal text-gold"> cond.</span>}
                    {p.elsewhere != null && <span className="font-normal text-gold" title={`Your add for this pick is in ${teamAbbr(p.elsewhere)}'s room: the pick has changed hands since. Choose again to move it.`}> in {teamAbbr(p.elsewhere)}</span>}
                  </button>
                  <PickCallSelect choice={p.choice} teKind={p.teKind} label={`${label}: who ${teamAbbr(p.holder)} take there`}
                    className={`${ROW_SELECT} ${tone}`} onChange={(choice, teKind) => onChoose(p.ref, choice, teKind)} />
                </li>
              );
            })}
          </ol>
        )}
      {looseListed.length > 0 && <div className="px-3 py-1.5"><LooseLine loose={looseListed} onGoTo={onGoTo} /></div>}
    </div>
  );
}

/** Round adds not tied to a pick: each opens its team, where it can be tied. */
function LooseLine({ loose, onGoTo }: { loose: readonly LooseAdd[]; onGoTo: (teamId: number) => void }) {
  return (
    <p className="text-[12px] text-ink-3">
      <span title="A draft add you made by round in a room: counted above. Open the team to tie it to one of its picks.">Not tied to a pick:</span>{" "}
      {loose.map((a, i) => (
        <React.Fragment key={`${a.teamId}-${a.entry}`}>
          {i > 0 && ", "}
          <button onClick={() => onGoTo(a.teamId)} className="font-semibold text-gold hover:underline"
            aria-label={`${teamAbbr(a.teamId)} ${DRAFT_ROUND_LABEL[a.bucket]} ${a.pos}: open the team`}>
            {teamAbbr(a.teamId)} {a.pos}{a.teKind ? ` (${TE_KIND_LABEL[a.teKind].toLowerCase()})` : ""}
          </button>
        </React.Fragment>
      ))}
    </p>
  );
}

export default React.memo(DepthChartMock);
