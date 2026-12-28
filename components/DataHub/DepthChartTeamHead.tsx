"use client";
// Players → Depth Charts, one team's header (D8b of the 2026-12-13 depth chart
// picks plan): its record, cap space for the chart's season, every pick it
// holds in the coming draft in order ("1.07 · 2.39 · 5.144 (from LAR)"), the
// picks it traded away, and each room's needs. The user, 12/13: "list every
// potential pick a team has in terms of round and number as well as team
// needs", "Cap Space might also be a decent thing to list on this page", and
// on the order: "Order during the season today. Obviouslly it will change".
// The order: lib/nflDraftOrder.ts; the picks and cap: the contract situation
// (lib/contractSituation.ts); the needs: lib/depthChartNeeds.ts. Shown only.
// Since D8c each pick it holds takes his call on who they take there: QB / RB /
// WR / TE puts a draft add tied to that pick in the room (it follows the pick as
// the order moves; the model reads it at the pick's number), "Not a skill
// player" is kept for D6 to grade and moves nothing in the model. A TE call can
// say which kind (receiving / blocking, 2026-12-28): PickCallSelect.tsx.

import React, { useMemo } from "react";
import type { ContractSituationResponse, PickSlot } from "../../lib/contractSituation";
import { pickLabel, recordLabel, type DraftOrder } from "../../lib/nflDraftOrder";
import { roomNeeds, type NeedFacts } from "../../lib/depthChartNeeds";
import { pickChoice, pickKey, pickRefOf, teamAbbr, type DepthChartDoc, type PickRef, type RoomLadder, type TeKind } from "../../lib/depthChartBuilder";
import PickCallSelect from "./PickCallSelect";
import { ROOM_POSITIONS, type RoomPos } from "../../lib/nflRooms";
import { NFL_TEAMS } from "../../lib/nflDraft";
import { STATUS_CLASSES } from "../../lib/uiTheme";

const CHIP = "text-[12px] font-semibold px-1.5 rounded border whitespace-nowrap tabular-nums";
const CHOICE = "h-6 rounded border-0 bg-transparent px-0.5 text-[12px] font-semibold focus:outline focus:outline-1 focus:outline-ink-3";
const NEUTRAL = "border-line-strong text-ink-2";

const BASIS_NOTE: Record<DraftOrder["basis"], string> = {
  record: "order if the season ended today (record, then strength of schedule); it moves every week",
  playoffs: "the 18 teams out of the playoffs by record, then playoff teams by the round they went out (teams still playing after them)",
  final: "the final order",
};

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

function pickTitle(p: PickSlot): string {
  const where = p.slot != null ? `Round ${p.round}, ${ordinal(p.slot)} in the round, #${p.overall} overall` : `Round ${p.round}, order not known yet`;
  const path = p.via.length > 1 ? `. ${p.via.map((t) => teamAbbr(t)).join(" → ")}` : "";
  const comp = p.comp
    ? `. A compensatory pick${p.departure ? ` for losing ${p.departure}` : ""}: ${p.projected ? "OverTheCap's projection; the NFL awards them in March" : "awarded"}`
    : "";
  return `${where}${path}${comp}${p.conditional ? ". Held on a condition of the trade" : ""}`;
}

interface Props {
  teamId: number;
  /** The chart's season = the draft whose picks are shown. */
  season: number;
  situation: ContractSituationResponse | null;
  rooms: Record<RoomPos, RoomLadder>;
  facts: (id: string) => NeedFacts;
  doc: DepthChartDoc;
  /** His call on a pick the team holds (null = none); `teKind` = a TE call's kind (null = not set). */
  onChoose: (p: PickRef, choice: RoomPos | "none" | null, teKind: TeKind | null) => void;
}

function DepthChartTeamHead({ teamId, season, situation, rooms, facts, doc, onChoose }: Props) {
  const team = situation?.teams.find((t) => t.teamId === teamId) ?? null;
  const order = situation?.draftOrder?.year === season ? situation.draftOrder : null;
  const standing = order?.standings.find((s) => s.teamId === teamId) ?? null;
  const cap = team?.cap.find((c) => c.year === season) ?? null;
  const held = team?.picks.find((p) => p.year === season)?.list ?? null;

  // His picks another team holds now.
  const away = useMemo(() => {
    if (!situation) return [];
    const out: (PickSlot & { owner: number })[] = [];
    for (const t of situation.teams) {
      if (t.teamId === teamId) continue;
      for (const p of t.picks.find((x) => x.year === season)?.list ?? []) if (p.original === teamId) out.push({ ...p, owner: t.teamId });
    }
    return out.sort((a, b) => a.round - b.round);
  }, [situation, teamId, season]);

  const tie = order?.unbroken.find((g) => g.includes(teamId))?.filter((t) => t !== teamId) ?? [];
  const needs = ROOM_POSITIONS.map((pos) => [pos, roomNeeds(rooms[pos], season, facts)] as const).filter(([, n]) => n.length);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 className="text-[15px] font-semibold text-ink">{teamAbbr(teamId)} {NFL_TEAMS[teamId].nickname}</h3>
        {standing && <span className="text-[13px] tabular-nums text-ink-2">{recordLabel(standing)}</span>}
        {cap?.space != null && (
          <span className="text-[13px] text-ink-2">
            {season} cap space <span className="font-semibold tabular-nums text-ink">${cap.space.toFixed(1)}M</span>
            <span className="text-[12px] text-ink-3"> (as on Contracts: reads high by earlier releases&apos; dead money, no rollover)</span>
          </span>
        )}
      </div>

      {held && (
        <div className="text-[13px]">
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3">{season} picks</span>
            {held.length === 0 && <span className="text-ink-3">none held</span>}
            {held.map((p) => {
              const ref = pickRefOf(p);
              const choice = pickChoice(doc, ref);
              const called = choice === "none" ? "none" : choice ? choice.pos : null;
              const elsewhere = choice && choice !== "none" && choice.teamId !== teamId ? choice.teamId : null;
              const label = pickLabel(p.round, p.overall);
              return (
                <span key={`${p.round}-${p.original}-${p.comp ?? 0}`} title={pickTitle(p)}
                  className={`${CHIP} inline-flex items-center gap-0.5 ${p.conditional ? STATUS_CLASSES.warning : NEUTRAL}`}>
                  {label}
                  {p.original !== teamId && <span className="font-normal text-ink-3"> (from {teamAbbr(p.original)})</span>}
                  {p.conditional && <span className="font-normal"> cond.</span>}
                  {p.comp != null && <span className="font-normal text-ink-3"> comp{p.projected ? " (proj.)" : ""}</span>}
                  <PickCallSelect choice={called} teKind={called === "TE" ? doc.teKinds?.[pickKey(ref)] ?? null : null}
                    label={`${label}: who ${teamAbbr(teamId)} take there`}
                    className={`${CHOICE} ${called ? "text-gold" : "text-ink-3"}`}
                    onChange={(c, teKind) => onChoose(ref, c, teKind)} />
                  {elsewhere != null && (
                    <span className="font-normal text-gold" title={`Your add for this pick is in ${teamAbbr(elsewhere)}'s room: the pick has changed hands since. Choose again to move it here.`}>
                      in {teamAbbr(elsewhere)}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
          {away.length > 0 && (
            <p className="mt-0.5 text-[12px] text-ink-3">
              Traded away: {away.map((p, i) => (
                <React.Fragment key={`${p.round}-${p.owner}-${p.comp ?? 0}`}>{i ? ", " : ""}<span title={pickTitle(p)}>{pickLabel(p.round, p.overall)} → {teamAbbr(p.owner)}{p.conditional ? " (cond.)" : ""}</span></React.Fragment>
              ))}
            </p>
          )}
          <p className="mt-0.5 text-[12px] text-ink-3">
            {order
              ? `Numbered by ${BASIS_NOTE[order.basis]}; ${situation?.compPicks?.year === season
                ? `compensatory picks ("comp") are ${situation.compPicks.source} (${situation.compPicks.count} league-wide, after each round's 32 in rounds 3–7), counted in the numbers; the NFL awards them in March.`
                : "compensatory picks weren't read, so numbers are before them (the NFL awards them in March)."}`
              : `The ${season} order isn't known yet: picks by round only.`}
            {" "}Choose who they take at a pick: a position puts a draft add for that pick in the room (it follows the pick as the order moves, and the model reads it at the pick&apos;s number).
            {tie.length > 0 && ` Level on record and schedule strength with ${tie.map((t) => teamAbbr(t)).join(", ")}: point differential splits them here (the NFL's next tiebreakers aren't read).`}
          </p>
        </div>
      )}

      <div className="text-[13px]">
        <span className="mr-1 text-[12px] font-semibold uppercase tracking-[.06em] text-ink-3" title="From your chart, the contracts and ages: shown only, it decides nothing">Needs</span>
        {needs.length === 0
          ? <span className="text-ink-3">none flagged</span>
          : needs.map(([pos, list], i) => (
            <React.Fragment key={pos}>
              {i > 0 && <span className="text-ink-3"> · </span>}
              <span className="font-semibold text-ink">{pos}:</span> <span className="text-ink-2">{list.join("; ")}</span>
            </React.Fragment>
          ))}
      </div>
    </div>
  );
}

export default React.memo(DepthChartTeamHead);
