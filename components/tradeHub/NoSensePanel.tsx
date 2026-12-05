"use client";
// ============================================================
// The "Makes no sense" menu on a Finder offer (2026-12-04): why the offer
// is wrong, for the user, for the other owner, or overall, in the user's
// own reasons (lib/helpers/generator/noSense.ts). More than one can be
// picked; a reason about a position or a player names it. Saving hides the
// offer.
// ============================================================
import { useState } from "react";
import {
  answerReady, cleanAnswers, reasonId, NO_SENSE_POSITIONS, NO_SENSE_REASONS, NO_SENSE_SIDES, NO_SENSE_SIDE_LABEL,
  type NoSenseAnswer, type NoSensePlayer, type NoSensePos, type NoSenseReason,
} from "../../lib/helpers/generator/noSense";

interface NoSensePanelProps {
  /** The players the user would give, and the ones they would get. */
  give: readonly NoSensePlayer[];
  get: readonly NoSensePlayer[];
  /** The other owner, for the heading. */
  partnerName?: string;
  onSave: (answers: NoSenseAnswer[]) => void;
  onCancel: () => void;
}

type Picked = Record<string, { pos: NoSensePos[]; players: string[] }>;

const chip = (on: boolean): string =>
  `h-7 rounded-full border px-2.5 text-[12px] font-semibold transition ${on ? "border-gold bg-gold text-ground" : "border-line-strong text-ink-2 hover:border-ink-3 hover:text-ink"}`;

function NoSensePanel({ give, get, partnerName, onSave, onCancel }: NoSensePanelProps) {
  const [picked, setPicked] = useState<Picked>({});
  const playersFor = (reason: NoSenseReason): readonly NoSensePlayer[] =>
    reason.pick?.kind !== "player" ? [] : reason.pick.from === "get" ? get : reason.pick.from === "give" ? give : [...get, ...give];
  // A reason about a player isn't offered when the offer has no such player.
  const offered = (reason: NoSenseReason): boolean => reason.pick?.kind !== "player" || playersFor(reason).length > 0;

  const toggle = (reason: NoSenseReason) => setPicked((prev) => {
    const id = reasonId(reason);
    if (prev[id]) { const next = { ...prev }; delete next[id]; return next; }
    // One player to name: he is named.
    const only = playersFor(reason);
    return { ...prev, [id]: { pos: [], players: only.length === 1 ? [only[0].id] : [] } };
  });
  const flip = <T,>(list: readonly T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const togglePos = (id: string, pos: NoSensePos) => setPicked((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], pos: flip(prev[id].pos, pos) } } : prev));
  const togglePlayer = (id: string, player: string) => setPicked((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], players: flip(prev[id].players, player) } } : prev));

  const answers: NoSenseAnswer[] = NO_SENSE_REASONS.filter((r) => picked[reasonId(r)]).map((r) => {
    const p = picked[reasonId(r)];
    return { side: r.side, code: r.code, ...(r.pick?.kind === "pos" ? { pos: p.pos } : {}), ...(r.pick?.kind === "player" ? { players: p.players } : {}) };
  });
  const unfinished = answers.filter((a) => !answerReady(a)).length;
  const ready = answers.length > 0 && unfinished === 0;

  return (
    <div className="mt-3 rounded-[12px] border border-line-strong bg-ground p-3 sm:p-4" role="group" aria-label="Why this offer makes no sense">
      <div className="text-[13px] font-semibold text-ink">Why does this offer make no sense?</div>
      <p className="mt-0.5 text-[12px] text-ink-3">Pick every reason that applies. The offer leaves the board and your answer is saved so the Finder’s mistakes can be found and fixed.</p>
      <div className="mt-3 grid gap-4 lg:grid-cols-3">
        {NO_SENSE_SIDES.map((side) => (
          <fieldset key={side} className="min-w-0">
            <legend className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">
              {side === "them" && partnerName ? `Makes no sense for ${partnerName}` : NO_SENSE_SIDE_LABEL[side]}
            </legend>
            <ul className="mt-1.5 space-y-0.5">
              {NO_SENSE_REASONS.filter((r) => r.side === side && offered(r)).map((r) => {
                const id = reasonId(r);
                const on = !!picked[id];
                return (
                  <li key={id}>
                    <label className={`flex min-h-[32px] cursor-pointer items-start gap-2 rounded-lg px-1.5 py-1 text-[13px] transition hover:bg-raised ${on ? "text-ink" : "text-ink-2"}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(r)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-gold)]" />
                      <span>{r.label}</span>
                    </label>
                    {on && r.pick?.kind === "pos" && (
                      <div className="mb-1 ml-7 flex flex-wrap gap-1.5" role="group" aria-label={`${r.label} which position`}>
                        {NO_SENSE_POSITIONS.map((pos) => (
                          <button key={pos} type="button" aria-pressed={picked[id].pos.includes(pos)} onClick={() => togglePos(id, pos)} className={chip(picked[id].pos.includes(pos))}>{pos}</button>
                        ))}
                      </div>
                    )}
                    {on && r.pick?.kind === "player" && (
                      <div className="mb-1 ml-7 flex flex-wrap gap-1.5" role="group" aria-label={`${r.label} which player`}>
                        {playersFor(r).map((p) => (
                          <button key={p.id} type="button" aria-pressed={picked[id].players.includes(p.id)} onClick={() => togglePlayer(id, p.id)} className={chip(picked[id].players.includes(p.id))}>
                            {p.name}{p.pos ? ` · ${p.pos}` : ""}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!ready}
          onClick={() => onSave(cleanAnswers(answers))}
          className={`h-[34px] rounded-[9px] border px-3.5 text-[13px] font-semibold transition ${ready ? "border-gold bg-gold text-ground hover:brightness-110" : "cursor-not-allowed border-line-strong text-ink-3"}`}
        >
          Save and hide this offer
        </button>
        <button type="button" onClick={onCancel} className="h-[34px] px-2 text-[13px] font-semibold text-ink-3 transition hover:text-ink">Cancel</button>
        {unfinished > 0 && <span className="text-[12px] text-gold" role="status">Name the position or the player for {unfinished === 1 ? "the reason" : `${unfinished} reasons`} you picked.</span>}
      </div>
    </div>
  );
}

export default NoSensePanel;
