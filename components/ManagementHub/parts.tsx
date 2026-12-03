"use client";
// The small parts the Management screen's two tabs share (site revamp R11): a season's paid chip, a labelled
// switch, a dollar field, the payout rules editor, the bylaws box and a league's LeagueSafe links.
import { useEffect, useRef, useState, type ReactNode } from "react";
import Button from "../ui/Button";
import { Label } from "../LeagueHub/page/Bars";
import { LeagueSafeCell } from "./LeagueSafeTable";
import {
  MAX_PAYOUT_PLACE, MAX_PAYOUT_RULES, money, parseMoney, payoutLabel, payoutTotal, potLine, type PayoutKind, type PayoutRule,
} from "../../lib/helpers/money/payouts";
import type { LeaguePayoutRules, UseManagementStateReturn } from "../../hooks/useManagementState";

/** What both tabs need from hooks/useManagementState.ts, plus whether the R11 tables can be written. */
export interface MoneyApi extends Pick<UseManagementStateReturn,
  "paidBook" | "payoutRules" | "seasonMoney" | "leagueBylaws" | "leagueSafeLinks"
  | "saveLeagueSettings" | "setPaid" | "savePayoutRules" | "saveWinnings" | "savePayoutMark" | "saveLeagueBylaws" | "saveLeagueSafeLink"> {
  /** Payments, payout rules and winnings can be saved (league_payments exists and loaded). */
  canEdit: boolean;
  /** Why they can't, for a control's note. */
  lockedNote: string;
  /** The four seasons tracked (getPaymentYears). */
  window: readonly number[];
  /** Show a save that failed. */
  onError: (message: string) => void;
}

export const FIELD_CLASS =
  "h-11 rounded-[9px] border border-line-strong bg-ground px-2.5 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none disabled:opacity-60 sm:h-8";

/** One season's dues: tap to mark paid or not. Green "paid", red "owed" when it is due and unpaid, plain otherwise. */
export function PaidChip({
  season, paid, due, why, disabled, lockedNote, label, onToggle,
}: {
  season: number;
  paid: boolean;
  due: boolean;
  /** Why the season is due ("paid a year ahead here"). */
  why?: string;
  disabled?: boolean;
  lockedNote?: string;
  /** Whose and where, for screen readers ("Your 2027 dues in Dynasty Degenerates"). */
  label: string;
  onToggle: () => void;
}) {
  const tone = paid ? "border-good/40 text-good" : due ? "border-bad/50 text-bad" : "border-line-strong text-ink-3";
  const state = paid ? "paid" : due ? "owed" : "not paid";
  return (
    <button
      type="button"
      aria-pressed={paid}
      aria-label={`${label}: ${state}`}
      title={disabled ? lockedNote : paid ? "Tap to mark not paid" : `${due && why ? `Owed: ${why}. ` : ""}Tap to mark paid`}
      disabled={disabled}
      onClick={onToggle}
      className={`inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-[12px] font-semibold tabular-nums transition-colors enabled:hover:bg-raised disabled:cursor-not-allowed sm:h-7 ${tone}`}
    >
      {season}
      {(paid || due) && <span className="font-medium">{paid ? "paid" : "owed"}</span>}
    </button>
  );
}

/** A labelled on / off switch (a checkbox), with an optional line under it. */
export function Toggle({ checked, onChange, children, hint, disabled }: {
  checked: boolean;
  onChange: (next: boolean) => void;
  children: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`flex min-h-11 items-start gap-2.5 py-1.5 sm:min-h-0 ${disabled ? "opacity-60" : "cursor-pointer"}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-gold" />
      <span className="min-w-0 text-[13px] text-ink-2">
        {children}
        {hint && <span className="block text-[12px] text-ink-3">{hint}</span>}
      </span>
    </label>
  );
}

/** A dollar amount: typed freely, saved when the field is left or Enter is pressed. Empty clears it. */
export function MoneyField({ value, onCommit, label, disabled, title, placeholder = "0", className = "w-24" }: {
  /** The saved amount as text ("25"), or "" for none. */
  value: string;
  onCommit: (raw: string) => void;
  label: string;
  disabled?: boolean;
  title?: string;
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft == null) return;
    const next = draft.trim();
    setDraft(null);
    if (next !== value) onCommit(next);
  };
  return (
    <span className={`relative inline-flex items-center ${className}`}>
      <span aria-hidden="true" className="pointer-events-none absolute left-2.5 text-[13px] text-ink-3">$</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        title={title}
        disabled={disabled}
        value={draft ?? value}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setDraft(null);
        }}
        className={`${FIELD_CLASS} w-full pl-5 text-right tabular-nums`}
      />
    </span>
  );
}

// ── Payout rules ─────────────────────────────────────────────

const KIND_OPTIONS: { value: string; kind: PayoutKind; place?: number; label: string }[] = [
  ...Array.from({ length: MAX_PAYOUT_PLACE }, (_, i) => ({ value: `place-${i + 1}`, kind: "place" as const, place: i + 1, label: payoutLabel({ id: "", kind: "place", place: i + 1, amount: 0 }) })),
  { value: "points", kind: "points", label: "Most points" },
  { value: "record", kind: "record", label: "Best record" },
  { value: "other", kind: "other", label: "Other (name it)" },
];
const optionOf = (rule: PayoutRule) => (rule.kind === "place" ? `place-${rule.place}` : rule.kind);
const newRuleId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * A league's payout rules: a line a payout (what it is for, how much), then free notes for anything the lines
 * can't say. Each change is saved as it is made. The line under the list checks the rules against what a season's
 * dues bring in.
 */
export function PayoutRulesEditor({ leagueId, leagueName, value, teams, dues, api }: {
  leagueId: string;
  leagueName: string;
  value: LeaguePayoutRules | undefined;
  teams: number;
  /** The league's dues in dollars, when entered. */
  dues: number | null;
  api: MoneyApi;
}) {
  const rules = value?.rules ?? [];
  const notes = value?.notes ?? "";
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const save = async (next: LeaguePayoutRules) => {
    const ok = await api.savePayoutRules(leagueId, next);
    if (!ok) api.onError("The payout rules didn't save. Check your connection and try again.");
  };
  const setRule = (id: string, change: Partial<PayoutRule>) => save({ rules: rules.map((r) => (r.id === id ? { ...r, ...change } : r)), notes });
  // The first payouts not yet listed: champion, then runner-up, and so on.
  const add = () => {
    const taken = new Set(rules.filter((r) => r.kind === "place").map((r) => r.place));
    let place = 1;
    while (taken.has(place) && place < MAX_PAYOUT_PLACE) place++;
    const rule: PayoutRule = taken.has(place) ? { id: newRuleId(), kind: "other", label: "", amount: 0 } : { id: newRuleId(), kind: "place", place, amount: 0 };
    void save({ rules: [...rules, rule], notes });
  };
  const pot = potLine(rules, teams, dues);
  const locked = !api.canEdit;
  return (
    <div>
      <Label>Payout rules</Label>
      {rules.length === 0 && <p className="mt-1.5 text-[13px] text-ink-3">None entered. Add what each finish pays and the app can work out who gets what, and suggest your winnings.</p>}
      <ul className="mt-2 space-y-2">
        {rules.map((rule) => (
          <li key={rule.id} className="flex flex-wrap items-center gap-2">
            <select
              aria-label={`What this ${leagueName} payout is for`}
              value={optionOf(rule)}
              disabled={locked}
              onChange={(e) => {
                const option = KIND_OPTIONS.find((o) => o.value === e.target.value);
                if (!option) return;
                void setRule(rule.id, { kind: option.kind, place: option.place, label: option.kind === "other" ? rule.label ?? "" : undefined });
              }}
              className={`${FIELD_CLASS} w-40`}
            >
              {KIND_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {rule.kind === "other" && (
              <OtherLabel value={rule.label ?? ""} disabled={locked} onCommit={(label) => void setRule(rule.id, { label })} />
            )}
            <MoneyField
              value={rule.amount ? String(rule.amount) : ""}
              label={`${payoutLabel(rule)} payout in ${leagueName}`}
              disabled={locked}
              title={locked ? api.lockedNote : undefined}
              onCommit={(raw) => void setRule(rule.id, { amount: parseMoney(raw) ?? 0 })}
            />
            <Button variant="ghost" size="sm" disabled={locked} aria-label={`Remove the ${payoutLabel(rule)} payout`} onClick={() => void save({ rules: rules.filter((r) => r.id !== rule.id), notes })}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="secondary" size="sm" disabled={locked || rules.length >= MAX_PAYOUT_RULES} title={locked ? api.lockedNote : undefined} onClick={add}>+ Add a payout</Button>
        {rules.length > 0 && <span className="text-[12px] text-ink-3">Pays out {money(payoutTotal(rules))} in all.</span>}
      </div>
      {pot && <p className="mt-1.5 text-[12px] text-ink-3">{pot}</p>}
      <textarea
        aria-label={`Payout notes for ${leagueName}`}
        value={notesDraft ?? notes}
        disabled={locked}
        placeholder="Anything else about payouts: weekly high score, how ties split, when they're sent…"
        onChange={(e) => setNotesDraft(e.target.value)}
        onBlur={() => {
          if (notesDraft == null) return;
          const next = notesDraft;
          setNotesDraft(null);
          if (next !== notes) void save({ rules, notes: next });
        }}
        className="mt-2 h-20 w-full resize-y rounded-[9px] border border-line-strong bg-ground p-2.5 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none disabled:opacity-60"
      />
    </div>
  );
}

function OtherLabel({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (label: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="text"
      aria-label="What this payout is for"
      placeholder="Weekly high score"
      maxLength={60}
      disabled={disabled}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft == null) return;
        const next = draft.trim();
        setDraft(null);
        if (next !== value) onCommit(next);
      }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className={`${FIELD_CLASS} w-44`}
    />
  );
}

// ── Bylaws and LeagueSafe ────────────────────────────────────

/** A league's bylaws: typed straight in, saved a moment after the typing stops. */
export function BylawsEditor({ leagueId, leagueName, text, onChange }: {
  leagueId: string;
  leagueName: string;
  text: string;
  onChange: (leagueId: string, text: string) => void;
}) {
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <div>
      <Label>Bylaws</Label>
      <textarea
        aria-label={`Bylaws for ${leagueName}`}
        className="mt-2 h-48 w-full resize-y rounded-[9px] border border-line-strong bg-ground p-3 text-[13px] text-ink placeholder:text-ink-3 focus:border-ink-3 focus:outline-none"
        placeholder={`${leagueName}'s constitution: dues, scoring, rookie draft rules, tiebreakers…`}
        value={text}
        onChange={(e) => {
          onChange(leagueId, e.target.value);
          if (timer.current) clearTimeout(timer.current);
          setSavedAt(null);
          timer.current = setTimeout(() => setSavedAt(Date.now()), 900);
        }}
      />
      <p className="mt-1 text-[12px] text-ink-3" aria-live="polite">{savedAt ? "Saved." : "Saves as you type, and stays with the league when Sleeper renews it."}</p>
    </div>
  );
}

/** A league's LeagueSafe link for each tracked season. In a league the user runs, a season with none reads "Not created". */
export function LeagueSafeRow({ leagueId, leagueName, runs, api }: { leagueId: string; leagueName: string; runs: boolean; api: MoneyApi }) {
  const links = api.leagueSafeLinks[leagueId];
  return (
    <div>
      <Label>LeagueSafe</Label>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {api.window.map((year) => (
          <div key={year} className="flex items-center gap-2">
            <span className="text-[12px] font-semibold tabular-nums text-ink-3">{year}</span>
            <LeagueSafeCell
              url={links?.[year] ?? ""}
              label={`${leagueName} ${year} LeagueSafe link`}
              flagMissing={runs}
              canEdit
              onSave={async (url) => {
                const ok = await api.saveLeagueSafeLink(leagueId, year, url);
                if (!ok) api.onError("The LeagueSafe link didn't save. Check your connection and try again.");
                return ok;
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
