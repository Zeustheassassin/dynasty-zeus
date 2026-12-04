// The charting boards' own parts in the site's look (follow-up F5, 2026-12-04): the logger's choice buttons, the
// labelled rows they sit in, the logger's sub-panels, the Breakdown's stat tiles and the tables' small pieces.
// Built on look.tsx (F4). The choice colours are f02a8c9's (2026-12-03, the user: "anything selected should be
// green"; keep the boards' colouring): a choice made is green, a negative red (Fail, Drop, Incomplete, a No to Open
// or Targeted, Interception, an inaccurate throw, Sack, Backpedal, a stuff, an unblocked defender), a choice that is
// neither yellow (Decoy, No Route Run, Throw Away, Scramble, Bail, Tipped Ball, pressure, a loaded box). A choice not
// made is an outline on the ground colour, like the site's other secondary buttons.
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { CARD, FIELD, LABEL } from "./look";
import { buttonClass } from "../../ui/Button";

export type ChoiceTone = "good" | "bad" | "mid";

const CHOICE_ON: Record<ChoiceTone, string> = {
  good: "border-green-700 bg-green-700 text-white",
  bad: "border-red-600 bg-red-600 text-white",
  mid: "border-amber-500 bg-amber-500 text-slate-950",
};
const CHOICE_OFF = "border-line-strong bg-ground text-ink-2 hover:border-ink-3 hover:bg-raised hover:text-ink";

/** A logger button: 40px (36px on a dense row), one colour class at a time (two never resolve by their order). */
export function choiceClass(on: boolean, tone: ChoiceTone = "good", dense = false): string {
  return `flex-1 whitespace-nowrap rounded-[9px] border px-3 text-[13px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold disabled:cursor-default ${dense ? "h-9" : "h-10"} ${on ? CHOICE_ON[tone] : CHOICE_OFF}`;
}

/** The amber ring on every choice of a row that must be answered before Log Play. */
export const CHOICE_NEEDED = "ring-1 ring-amber-500/70";

/** One logger choice: says whether it's on (aria-pressed), coloured by what it means once on. */
export function Choice({ on, tone = "good", dense = false, needed = false, className = "", children, ...rest }:
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
    on: boolean;
    tone?: ChoiceTone;
    dense?: boolean;
    /** Unanswered and required: the amber ring. */
    needed?: boolean;
  }) {
  return (
    <button type="button" aria-pressed={on} {...rest}
      className={`${choiceClass(on, tone, dense)} ${needed ? CHOICE_NEEDED : ""} ${className}`}>
      {children}
    </button>
  );
}

/** A labelled row of choices. `hint` follows the label in plain grey. */
export function ChoiceRow({ label, hint, children, className = "", wrap = true, needed = false }: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
  /** false: the buttons share one line (Yes / No pairs). */
  wrap?: boolean;
  /** The label in gold: the row still needs an answer. */
  needed?: boolean;
}) {
  return (
    <div className={className}>
      <div className={`mb-2 ${LABEL} ${needed ? "!text-gold" : ""}`}>
        {label}
        {hint && <span className="ml-2 text-[12px] font-normal normal-case tracking-normal text-ink-3">{hint}</span>}
      </div>
      <div className={`flex gap-1.5 ${wrap ? "flex-wrap" : ""}`}>{children}</div>
    </div>
  );
}

/** Two or three short rows side by side (Got Open? beside Targeted?), stacked on a phone. */
export function ChoicePair({ children, three = false }: { children: ReactNode; three?: boolean }) {
  return <div className={`grid grid-cols-1 gap-4 ${three ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>{children}</div>;
}

/** A part of the logger that opens with a choice (Route Details, Block Details, the throw): its title, then rows. */
export function LoggerPanel({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-3 rounded-[12px] border border-line bg-ground/60 p-3.5">
      {title && <div className="text-[13px] font-semibold text-ink">{title}</div>}
      {children}
    </div>
  );
}

/** A quiet line in the logger (Decoy: nothing more to pick; a note under a choice). */
export function LoggerNote({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-relaxed text-ink-3">{children}</p>;
}

type Tone = "good" | "bad" | "gold" | null | undefined;
const TONE_TEXT = (tone: Tone) => (tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : tone === "gold" ? "text-gold" : "text-ink");

export interface Stat {
  label: string;
  value: ReactNode;
  /** A line under the number (what it is out of). */
  note?: ReactNode;
  /** Green / red only for a number with a sign or a mark against a line; everything else stays neutral. */
  tone?: Tone;
  title?: string;
}

/** The Breakdown's headline numbers: one card (or, `inCard`, a band inside one under a hairline), the numbers in
 *  Barlow, hairlines between them. */
export function StatTiles({ stats, label, inCard = false }: { stats: Stat[]; label: string; inCard?: boolean }) {
  const box = inCard ? "border-t border-line" : `${CARD}`;
  return (
    <div role="group" aria-label={label} className={`${box} grid grid-cols-2 overflow-hidden sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(130px,1fr))]`}>
      {stats.map((s) => (
        <div key={s.label} title={s.title} className="-ml-px -mt-px border-l border-t border-line px-4 py-3.5">
          <p className={LABEL}>{s.label}</p>
          <p className={`mt-1.5 font-display text-[28px] font-bold leading-none tabular-nums ${TONE_TEXT(s.tone)}`}>{s.value}</p>
          {s.note && <div className="mt-1 text-[12px] text-ink-3">{s.note}</div>}
        </div>
      ))}
    </div>
  );
}

/** "+2.4" / "-1.0" / "—" for an above-expected number, and its colour. */
export function signed(v: number | null | undefined, digits = 1): { text: string; tone: Tone } {
  if (v == null) return { text: "—", tone: null };
  return { text: `${v >= 0 ? "+" : ""}${v.toFixed(digits)}`, tone: v >= 0 ? "good" : "bad" };
}

/** A sub-row's name under its parent row (a sub-route under its route, Movement under Run Block). */
export function SubRowName({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <span className="whitespace-nowrap pl-4 text-ink-3">
      <span aria-hidden="true" className="mr-1">↳</span>{children}
      {extra && <span className="ml-1.5 text-[12px]">{extra}</span>}
    </span>
  );
}

/** The play list under the logger: newest first, hairlines between plays, its own scroll box. */
export const PLAY_LIST = "max-h-56 overflow-y-auto rounded-[12px] border border-line";
/** One play in it; the play being edited is tinted gold (it's the one that needs you). */
export function playRowClass(editing: boolean): string {
  return `flex min-h-[36px] items-center gap-2 border-b border-line px-3 py-1.5 text-[13px] text-ink-2 last:border-b-0 ${editing ? "bg-gold/[.12]" : ""}`;
}
/** The edit / delete pair at the end of a play row. */
export function PlayRowActions({ n, editing, onEdit, onDelete }: { n: number; editing: boolean; onEdit: () => void; onDelete: () => void }) {
  return (
    <span className="ml-auto flex flex-shrink-0 items-center gap-1">
      <button type="button" onClick={onEdit} aria-label={editing ? `Stop editing play ${n}` : `Edit play ${n}`} title={editing ? "Stop editing" : "Edit play"}
        className={`grid h-7 w-7 place-items-center rounded-[7px] transition hover:bg-raised ${editing ? "text-gold" : "text-ink-3 hover:text-ink"}`}>✎</button>
      <button type="button" onClick={onDelete} aria-label={`Delete play ${n}`} title="Delete play"
        className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-3 transition hover:bg-raised hover:text-bad">✕</button>
    </span>
  );
}

/** Loading / nothing yet, inside a tab. */
export function BoardEmpty({ children }: { children: ReactNode }) {
  return <div className={`${CARD} px-4 py-10 text-center text-[13px] text-ink-3`}>{children}</div>;
}

/** Chart Game's logger: a card headed with the game being charted and its count. */
export function LoggerCard({ game, meta, children }: {
  game: { season_year: number; opponent: string };
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label="Play logger" className={CARD}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <h3 className="text-[16px] font-semibold text-ink-3">Logging: <span className="text-ink">{game.season_year} vs {game.opponent}</span></h3>
        {meta && <span className="text-[13px] tabular-nums text-ink-3">{meta}</span>}
      </div>
      <div className="space-y-4 px-4 py-4">{children}</div>
    </section>
  );
}

/** The bottom of the logger: the editing line, the note box, Log Play (or Save Edit) and an error. */
export function LogRow({ editing, onCancelEdit, note, onNote, saving, disabled, onLog, onSaveEdit, error }: {
  editing: boolean;
  onCancelEdit: () => void;
  note: string;
  onNote: (v: string) => void;
  saving: boolean;
  disabled: boolean;
  onLog: () => void;
  onSaveEdit: () => void;
  error: string | null;
}) {
  return (
    <div className="space-y-2 border-t border-line pt-4">
      {editing && (
        <div className={NOTICE_WARN_ROW}>
          <span aria-hidden="true">✎</span><span>Editing play — make changes above then save</span>
          <button type="button" onClick={onCancelEdit} className="ml-auto font-semibold text-gold hover:text-white">Cancel</button>
        </div>
      )}
      <div className="flex gap-2">
        <input aria-label="Play note" className={`${FIELD} min-w-0 flex-1 sm:!h-10`}
          placeholder="Play note (optional)" value={note} onChange={(e) => onNote(e.target.value)} />
        <button type="button" onClick={editing ? onSaveEdit : onLog} disabled={disabled}
          className={`${buttonClass("primary")} sm:!h-10 whitespace-nowrap px-5`}>
          {saving ? "…" : editing ? "Save Edit" : "Log Play"}
        </button>
      </div>
      {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
    </div>
  );
}
const NOTICE_WARN_ROW = "flex items-center gap-2 rounded-[9px] border border-gold/40 bg-gold/[.08] px-3 py-2 text-[13px] text-gold";

/** The plays logged in this game, newest first. `extra` follows the count (WR: PFF's line for the game). */
export function PlayList({ count, extra, children }: { count: number; extra?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <span className={LABEL}>Plays This Game ({count})</span>
        {extra && <span className="text-[12px] text-ink-3">{extra}</span>}
      </div>
      <div className={PLAY_LIST}>{children}</div>
    </div>
  );
}
