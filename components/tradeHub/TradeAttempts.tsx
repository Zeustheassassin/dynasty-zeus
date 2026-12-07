"use client";
import { useConfirm } from "../../lib/ConfirmContext";
// ============================================================
// The offer log, every league (site revamp R9: the Trade screen's History
// tab; it was one league's Attempted Trades). Since stage 28a of the
// 2026-11-30 Trade Finder rework plan a counter is no longer rebuilt by hand
// here: "Countered" marks the offer and opens it in the Calculator as "An
// offer I got", where the pieces are changed to what he sent back, the
// received-offer checker reads it, and "They sent this" logs it with the
// verdict. Any row opens in the Calculator the same way.
//
// Offers still waiting are listed first (OpenOffers): those sent to the user,
// then the user's own with when each turns into No Response.
//
// Which leagues show is the History tab's call (2026-12-06: its two pills,
// every league or the selected one); the log's own league list is gone.
// ============================================================
import React, { useMemo, useState } from "react";
import type { TradeAttempt, TradeAttemptStatus } from "../../lib/types";
import { isReceivedVerdict, VERDICT_LABEL } from "../../lib/helpers/generator/offerLoop";
import { noResponseAt } from "../../lib/helpers/acceptance/offerLog";
import { Card } from "../ui/Card";
import DeclineReasonTaps from "./DeclineReasonTaps";

/** How a logged offer is opened in the Calculator: `counter` = his answer to an offer of the user's (the pieces are a
 *  starting point to change), `check` = the offer as it is. */
export type OpenAttemptAs = "counter" | "check";

const STATUS: Record<TradeAttemptStatus, { label: string; tone: string }> = {
  PENDING: { label: "Waiting", tone: "text-gold" },
  ACCEPTED: { label: "Accepted", tone: "text-good" },
  DECLINED: { label: "Declined", tone: "text-bad" },
  COUNTERED: { label: "Countered", tone: "text-ink-2" },
  NO_RESPONSE: { label: "No response", tone: "text-ink-3" },
  SEEN_NO_ANSWER: { label: "Saw it, no answer", tone: "text-bad" },
};
const ANSWERS: readonly TradeAttemptStatus[] = ["ACCEPTED", "DECLINED", "COUNTERED", "SEEN_NO_ANSWER", "NO_RESPONSE"];
/** Answers only an offer the user sent can get: an offer sent to the user doesn't run out, and "he saw it" is about him. */
const hiddenFor = (theirs: boolean, status: TradeAttemptStatus, open: boolean): boolean =>
  theirs && (status === "SEEN_NO_ANSWER" || (open && status === "NO_RESPONSE"));
const PAGE = 25;

const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : null);
const pieces = (players: readonly { name: string }[], picks: readonly { label: string }[]) => [...players.map((p) => p.name), ...picks.map((p) => p.label)].join(" + ") || "nothing";
const ago = (iso: string, now: number) => {
  const days = Math.floor((now - Date.parse(iso)) / 86_400_000);
  if (days <= 0) { const h = Math.max(1, Math.round((now - Date.parse(iso)) / 3_600_000)); return `${h} hour${h === 1 ? "" : "s"} ago`; }
  return days === 1 ? "yesterday" : `${days} days ago`;
};
const until = (at: number, now: number) => {
  const h = Math.max(0, Math.round((at - now) / 3_600_000));
  return h < 36 ? `in ${h} hour${h === 1 ? "" : "s"}` : `in ${Math.round(h / 24)} days`;
};

interface Common {
  leagueName: (leagueId: string) => string;
  onUpdateAttemptStatus: (id: string, status: TradeAttemptStatus, counterDetails?: string) => Promise<void>;
  /** Opens the offer in the Calculator, its league made the selected one (absent in a read-only view). */
  onOpenInCalculator?: (attempt: TradeAttempt, as: OpenAttemptAs) => void;
}

/** One answer button. */
function AnswerButton({ attempt, status, active, onUpdate, onOpen }: {
  attempt: TradeAttempt; status: TradeAttemptStatus; active: boolean;
  onUpdate: Common["onUpdateAttemptStatus"]; onOpen?: Common["onOpenInCalculator"];
}) {
  const theirs = attempt.initiated_by === "THEM";
  const label = theirs
    ? ({ ACCEPTED: "I accepted", DECLINED: "I declined", COUNTERED: "I countered →", NO_RESPONSE: "I didn’t answer", SEEN_NO_ANSWER: "I didn’t answer", PENDING: "Waiting" } as const)[status]
    : `${STATUS[status].label}${status === "COUNTERED" && onOpen ? " →" : ""}`;
  return (
    <button
      type="button"
      title={status === "COUNTERED" && onOpen ? (theirs ? "Marks it countered and opens it in the Calculator to build your counter" : "Marks it countered and opens his counter in the Calculator") : status === "SEEN_NO_ANSWER" ? "He saw the offer and never answered: counted as a no" : undefined}
      onClick={async () => {
        await onUpdate(attempt.id, status);
        // A counter is read where offers are read: his in the Calculator as an offer the user got, the user's own
        // built there from the offer he is answering.
        if (status === "COUNTERED") onOpen?.(attempt, theirs ? "check" : "counter");
      }}
      className={`h-8 rounded-full border px-3 text-[12px] font-semibold transition ${active ? `border-current ${STATUS[status].tone}` : "border-line-strong text-ink-3 hover:border-ink-3 hover:text-ink"}`}
    >
      {label}
    </button>
  );
}

/** Offers still waiting, every league: the ones sent to the user first, then the user's own. `oneLeague`: the list
 *  handed in is one league's (the History tab's league pill), and the card says so. */
export function OpenOffers({ attempts, noResponseDays, now, oneLeague = false, ...common }: Common & { attempts: readonly TradeAttempt[]; noResponseDays: number; now: number; oneLeague?: boolean }) {
  const open = attempts.filter((a) => a.status === "PENDING" && a.source !== "PREDICTED_DECLINE" && a.source !== "TRADE_LOG");
  const theirs = open.filter((a) => a.initiated_by === "THEM").sort((a, b) => Date.parse(b.attempted_at) - Date.parse(a.attempted_at));
  const mine = open.filter((a) => a.initiated_by === "ME").sort((a, b) => Date.parse(a.attempted_at) - Date.parse(b.attempted_at));
  const row = (a: TradeAttempt) => {
    const theirsRow = a.initiated_by === "THEM";
    const lapse = noResponseAt(a, noResponseDays);
    return (
      <li key={a.id} className="border-t border-line px-5 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className="text-sm font-semibold text-ink">
            {theirsRow ? <>You get {pieces(a.receive_players, a.receive_picks)} for {pieces(a.give_players, a.give_picks)}</> : <>You offered {pieces(a.give_players, a.give_picks)} for {pieces(a.receive_players, a.receive_picks)}</>}
          </span>
          <span className="text-[12px] text-ink-3">{ago(a.attempted_at, now)}</span>
        </div>
        <div className="mt-0.5 text-[12px] text-ink-3">
          {a.partner_name} · {common.leagueName(a.league_id)}
          {lapse != null && <> · marked No response {until(lapse, now)} if not answered</>}
          {isReceivedVerdict(a.prediction ?? null) && <> · the app said {VERDICT_LABEL[(a.prediction as { kind: keyof typeof VERDICT_LABEL }).kind].toLowerCase()}</>}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {ANSWERS.filter((s) => !hiddenFor(theirsRow, s, true)).map((s) => (
            <AnswerButton key={s} attempt={a} status={s} active={false} onUpdate={common.onUpdateAttemptStatus} onOpen={common.onOpenInCalculator} />
          ))}
          {common.onOpenInCalculator && (
            <button type="button" onClick={() => common.onOpenInCalculator!(a, "check")} className="h-8 rounded-full border border-line-strong px-3 text-[12px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink">
              {theirsRow ? "Check it in the Calculator" : "Calculator"}
            </button>
          )}
        </div>
      </li>
    );
  };
  return (
    <Card padding="sm" className="!px-0 !py-0">
      <div className="flex h-14 items-center gap-2.5 px-5">
        <h2 className="text-base font-semibold text-ink">Open offers</h2>
        {theirs.length > 0 && <span className="min-w-[22px] rounded-full bg-gold px-2 text-center font-display text-sm font-bold leading-[22px] text-ground">{theirs.length}</span>}
        <span className="ml-auto text-[12px] text-ink-3">{oneLeague ? "This league" : "Every league"} · yours turn to No response after {noResponseDays} days</span>
      </div>
      {open.length === 0 && <p className="border-t border-line px-5 py-4 text-sm text-ink-3">Nothing is waiting{oneLeague ? " in this league" : ""}. Offers you mark as sent, and offers you log as sent to you, show here until they are answered.</p>}
      {theirs.length > 0 && <div className="border-t border-line px-5 pt-3 text-[12px] font-semibold uppercase tracking-[0.08em] text-gold">Waiting on you</div>}
      <ul>{theirs.map(row)}</ul>
      {mine.length > 0 && <div className="border-t border-line px-5 pt-3 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">Waiting on them</div>}
      <ul>{mine.map(row)}</ul>
    </Card>
  );
}

interface TradeAttemptsProps extends Common {
  /** The whole offer log, every league. */
  attempts: readonly TradeAttempt[];
  /** The one league to show (the History tab's league pill); null: every league. */
  leagueId: string | null;
  onDeleteAttempt: (id: string) => Promise<void>;
}

/** Every answered offer, every league or one, newest first, with filters. */
function TradeAttempts({ attempts, leagueId, leagueName, onUpdateAttemptStatus, onDeleteAttempt, onOpenInCalculator }: TradeAttemptsProps) {
  const confirm = useConfirm();
  const [owner, setOwner] = useState("");
  const [status, setStatus] = useState<TradeAttemptStatus | "">("");
  // How many rows show: back to one page whenever the league shown changes.
  const [page, setPage] = useState({ leagueId, shown: PAGE });
  const shown = page.leagueId === leagueId ? page.shown : PAGE;
  const setShown = (n: number) => setPage({ leagueId, shown: n });

  const list = useMemo(() => attempts
    .filter((a) => a.status !== "PENDING")
    .filter((a) => !leagueId || String(a.league_id) === leagueId)
    .filter((a) => !owner.trim() || a.partner_name.toLowerCase().includes(owner.trim().toLowerCase()))
    .filter((a) => !status || a.status === status)
    .sort((a, b) => Date.parse(b.resolved_at ?? b.attempted_at) - Date.parse(a.resolved_at ?? a.attempted_at)), [attempts, leagueId, owner, status]);

  const select = "h-[34px] rounded-[9px] border border-line-strong bg-card px-2 text-[13px] text-ink";
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <h2 className="mr-auto text-base font-semibold text-ink">Your offer log <span className="text-sm font-normal text-ink-3">· {list.length} answered</span></h2>
        <select value={status} onChange={(e) => { setStatus(e.target.value as TradeAttemptStatus | ""); setShown(PAGE); }} aria-label="Answer" className={select}>
          <option value="">Any answer</option>
          {ANSWERS.map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </select>
        <input value={owner} onChange={(e) => { setOwner(e.target.value); setShown(PAGE); }} placeholder="Owner" aria-label="Owner" className={`${select} w-36 placeholder:text-ink-3`} />
      </div>
      {list.length === 0 && <Card><p className="text-sm text-ink-3">No answered offer{leagueId ? " in this league" : ""} matches.</p></Card>}
      {list.slice(0, shown).map((attempt) => {
        const theirs = attempt.initiated_by === "THEM";
        const saved = attempt.prediction ?? null;
        const side = (label: string, players: TradeAttempt["give_players"], picks: TradeAttempt["give_picks"]) => (
          <div className="min-w-0">
            <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">{label}</div>
            <ul className="mt-1 space-y-1">
              {players.map((p) => (
                <li key={p.player_id} className="flex items-center justify-between gap-2 rounded-lg bg-raised px-2.5 py-1.5 text-[13px]">
                  <span className="truncate text-ink">{p.name} <span className="text-ink-3">{p.position}</span></span>
                  {p.value > 0 && <span className="shrink-0 tabular-nums text-ink-3">{p.value.toLocaleString()}</span>}
                </li>
              ))}
              {picks.map((pk) => (
                <li key={pk.key} className="flex items-center justify-between gap-2 rounded-lg bg-raised px-2.5 py-1.5 text-[13px]">
                  <span className="truncate text-ink">{pk.label}</span>
                  {pk.value > 0 && <span className="shrink-0 tabular-nums text-ink-3">{pk.value.toLocaleString()}</span>}
                </li>
              ))}
              {players.length + picks.length === 0 && <li className="text-[13px] text-ink-3">—</li>}
            </ul>
          </div>
        );
        return (
          <Card key={attempt.id}>
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm font-semibold text-ink">{attempt.partner_name}</span>
              <span className="text-[12px] text-ink-3">{leagueName(attempt.league_id)} · {theirs ? "sent to you" : "you sent"} {formatDate(attempt.attempted_at)}{attempt.source === "TRADE_LOG" ? " · a completed trade" : ""}</span>
              <span className={`ml-auto text-[12px] font-semibold ${STATUS[attempt.status].tone}`}>{STATUS[attempt.status].label}{attempt.resolved_at ? ` ${formatDate(attempt.resolved_at)}` : ""}</span>
            </div>
            {(saved && !isReceivedVerdict(saved) && typeof saved.p === "number") || isReceivedVerdict(saved) ? (
              <div className="mt-1 text-[12px] text-ink-3">
                {isReceivedVerdict(saved)
                  ? <>The app said {VERDICT_LABEL[saved.kind].toLowerCase()} (worth {saved.gain >= 0 ? "+" : "−"}{Math.abs(saved.gain).toLocaleString("en-US")} to you)</>
                  : <>The model gave it {saved!.p! < 0.095 ? (saved!.p! * 100).toFixed(1) : Math.round(saved!.p! * 100)}% to be accepted</>}
              </div>
            ) : null}
            {/* Why he said no: a tap per piece, read by the Finder's next board */}
            {attempt.status === "DECLINED" && !theirs && attempt.source !== "PREDICTED_DECLINE" && (
              <div className="mt-2"><DeclineReasonTaps attempt={attempt} onSave={(encoded) => onUpdateAttemptStatus(attempt.id, "DECLINED", encoded)} /></div>
            )}
            <div className="mt-3 grid grid-cols-2 gap-3">
              {side("You give", attempt.give_players, attempt.give_picks)}
              {side("You get", attempt.receive_players, attempt.receive_picks)}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {ANSWERS.filter((s) => !hiddenFor(theirs, s, false)).map((s) => <AnswerButton key={s} attempt={attempt} status={s} active={attempt.status === s} onUpdate={onUpdateAttemptStatus} onOpen={onOpenInCalculator} />)}
              {onOpenInCalculator && (
                <button type="button" onClick={() => onOpenInCalculator(attempt, attempt.status === "COUNTERED" && !theirs ? "counter" : "check")} className="h-8 rounded-full border border-line-strong px-3 text-[12px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink">
                  {attempt.status === "COUNTERED" && !theirs ? "His counter in the Calculator" : "Calculator"}
                </button>
              )}
              <button
                type="button"
                onClick={async () => { if (await confirm({ title: "Delete this offer from the log?", body: "This cannot be undone.", confirmLabel: "Delete", danger: true })) onDeleteAttempt(attempt.id); }}
                className="ml-auto text-[12px] text-ink-3 transition hover:text-bad"
              >
                Delete
              </button>
            </div>
          </Card>
        );
      })}
      {list.length > shown && (
        <button type="button" onClick={() => setShown(shown + PAGE)} className="h-[34px] w-full rounded-[9px] border border-line-strong text-[13px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink">
          Show {Math.min(PAGE, list.length - shown)} more of {list.length - shown}
        </button>
      )}
    </section>
  );
}

export default React.memo(TradeAttempts);
