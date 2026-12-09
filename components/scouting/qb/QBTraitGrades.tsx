"use client";
// A QB's seven overall trait grades (lib/scouting/qbTraits.ts, migration 136): the panel at the top of his Chart Game
// tab, and the chip in his header that says how many are graded. Each pick saves on its own; the AE Score picks it
// up on the hub's next reload.
import { useCallback, useRef, useState } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { logger } from "../../../lib/logger";
import type { Prospect } from "../../../lib/types";
import {
  QB_TRAIT_KEYS, QB_TRAIT_LABEL, QB_TRAIT_LEVELS, QB_TRAIT_VALUES,
  qbTraitAdjustment, readQBTraits, type QBTraitGrades, type QBTraitKey,
} from "../../../lib/scouting/qbTraits";
import { signedText } from "../../../lib/scouting/scoreRules";
import { buttonClass } from "../../ui/Button";
import { CARD, FIELD, LABEL, NOTICE_BAD, TITLE } from "../shared/look";

const log = logger("scouting/qb/QBTraitGrades");

export interface QBTraitsState {
  grades: QBTraitGrades;
  setGrade: (key: QBTraitKey, grade: number | null) => void;
  error: string | null;
}

/**
 * His grades as picked on this page, saved one pick at a time. Saves run in order, each sending the whole set as it
 * stands, so the last pick always lands last. A failed save puts back what was saved before it.
 */
export function useQBTraits(prospect: Prospect, onSaved: () => void): QBTraitsState {
  const [grades, setGrades] = useState<QBTraitGrades>(() => readQBTraits(prospect.qb_traits));
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(grades);
  const saved = useRef(grades);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const setGrade = useCallback((key: QBTraitKey, grade: number | null) => {
    const next: QBTraitGrades = { ...latest.current };
    if (grade == null) delete next[key];
    else next[key] = grade;
    latest.current = next;
    setGrades(next);
    setError(null);
    queue.current = queue.current.then(async () => {
      const body = Object.keys(next).length ? next : null;
      const { error: err } = await supabase.from("prospects").update({ qb_traits: body }).eq("id", prospect.id);
      if (err) {
        log.error("prospects qb_traits update failed", { err: err.message });
        setError("Couldn't save that grade (is migration 136 applied?). Please try again.");
        latest.current = saved.current;
        setGrades(saved.current);
        return;
      }
      saved.current = next;
      onSaved();
    });
  }, [prospect.id, onSaved]);

  return { grades, setGrade, error };
}

// One colour class per element (look.tsx): the gold versions swap the grey out rather than stack on it.
const CHIP = "inline-flex h-[24px] items-center whitespace-nowrap rounded-md border px-2 text-[12px] font-semibold hover:bg-raised";
/** A look class with its grey swapped for gold. */
const toGold = (cls: string, grey: string, goldCls: string) => `${cls.replace(grey, "")} ${goldCls}`;

/** The header chip: how many of the seven he's graded on, gold until all are. Opens the Chart Game tab. */
export function QBTraitsChip({ grades, onOpen }: { grades: QBTraitGrades; onOpen: () => void }) {
  const adj = qbTraitAdjustment(grades);
  const done = adj.graded === QB_TRAIT_KEYS.length;
  return (
    <button type="button" onClick={onOpen}
      title={done ? `Trait grades: all ${adj.graded} graded, ${signedText(adj.value)} on his AE Score` : "Trait grades missing: grade him on the Chart Game tab"}
      className={`${CHIP} ${done ? "border-line-strong text-ink-2" : "border-gold/50 text-gold"}`}>
      {done ? `Traits ${signedText(adj.value)}` : `Traits ${adj.graded}/${QB_TRAIT_KEYS.length}`}
    </button>
  );
}

/** The panel: one pick per trait, each level with what it's worth. */
export function QBTraitGradesPanel({ name, state }: { name: string; state: QBTraitsState }) {
  const { grades, setGrade, error } = state;
  const adj = qbTraitAdjustment(grades);
  const missing = QB_TRAIT_KEYS.filter((k) => grades[k] == null);
  // Open while any trait is blank; a fully graded QB starts folded to its one line.
  const [open, setOpen] = useState(missing.length > 0);
  return (
    <section aria-labelledby="qb-traits-title" className={missing.length ? toGold(CARD, "border-line", "border-gold/50") : CARD}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
        <h3 id="qb-traits-title" className={TITLE}>Trait grades</h3>
        <span className={`text-[13px] font-semibold tabular-nums ${adj.value > 0 ? "text-good" : adj.value < 0 ? "text-bad" : "text-ink-2"}`}>
          {signedText(adj.value)} on his AE Score
        </span>
        {missing.length > 0
          ? <span className="text-[13px] text-gold">{missing.length} not graded: {missing.map((k) => QB_TRAIT_LABEL[k]).join(", ")}</span>
          : <span className="text-[13px] text-ink-3">all {QB_TRAIT_KEYS.length} graded</span>}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="qb-traits-grid"
          className={`ml-auto ${buttonClass("ghost", "sm")}`}>
          {open ? "Hide" : "Edit"}
        </button>
      </div>
      {open && (
        <div id="qb-traits-grid" className="grid grid-cols-2 gap-3 border-t border-line px-4 py-4 sm:grid-cols-4 xl:grid-cols-7">
          {QB_TRAIT_KEYS.map((k) => {
            const g = grades[k];
            return (
              <div key={k}>
                <label htmlFor={`qb-trait-${k}`} className={`mb-1.5 block ${g == null ? toGold(LABEL, "text-ink-3", "text-gold") : LABEL}`}>{QB_TRAIT_LABEL[k]}</label>
                <select id={`qb-trait-${k}`} aria-label={`${QB_TRAIT_LABEL[k]} grade for ${name}`}
                  className={`${g == null ? toGold(FIELD, "border-line-strong", "border-gold/60") : FIELD} w-full`}
                  value={g ?? ""}
                  onChange={(e) => setGrade(k, e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Not graded</option>
                  {QB_TRAIT_LEVELS.map((lvl, i) => (
                    <option key={lvl} value={i + 1}>{`${lvl} (${signedText(QB_TRAIT_VALUES[k][i])})`}</option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}
      {error && <div className="px-4 pb-4"><p role="alert" className={NOTICE_BAD}>{error}</p></div>}
    </section>
  );
}
