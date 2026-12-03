"use client";
// One To-Do row as Home's Needs doing and Gameday's "Before the late games" show it (site revamp R13, shared in
// R15b): a Done box, the move and its league, the deadline (gold inside a day) and one button: Open in Sleeper for a
// move made there, Open / Review for a chore done in the app.
import { ACTION_KIND_LABEL, sleeperLeagueUrl, type ActionItem } from "../../lib/helpers/actionQueue";
import { formatDayTime } from "../../lib/helpers/formatting";
import { buttonClass } from "../ui/Button";
import { CrownIcon } from "../shell/icons";

const SOON_MS = 24 * 3_600_000;

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export default function TodoRow({
  item, isDone, stillShowing, now, commissioner, onToggle, onOpen,
}: {
  item: ActionItem;
  /** Ticked on this visit: struck through, the box filled, so a slip can be unticked. */
  isDone: boolean;
  /** Marked done, but Sleeper still has it. */
  stillShowing: boolean;
  now: number;
  /** The user runs this league (a crown). */
  commissioner: boolean;
  onToggle: () => void;
  /** The button for a chore done in the app (an offer, dues, a player to shop). */
  onOpen: () => void;
}) {
  const soon = item.deadline != null && item.deadline - now < SOON_MS;
  const inSleeper = !item.screen && item.kind !== "sellWindow";
  return (
    <li className="flex min-h-16 items-center gap-3.5 border-t border-line px-5 py-2.5">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={isDone}
        aria-label={isDone ? `Not done: ${item.title}` : `Done: ${item.title}`}
        className={`grid size-6 shrink-0 place-items-center rounded-lg border-[1.5px] ${isDone ? "border-gold bg-gold text-ground" : "border-line-strong text-transparent hover:border-ink-3"}`}
      >
        <CheckIcon />
      </button>
      <div className="min-w-0 flex-1">
        <div className={`text-[14px] font-medium ${isDone ? "text-ink-3 line-through" : ""}`}>{item.title}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-3">
          <span>{ACTION_KIND_LABEL[item.kind]} · {item.leagueName}</span>
          {commissioner && (
            <span className="text-gold" role="img" aria-label="You are commissioner" title="You are commissioner"><CrownIcon size={13} /></span>
          )}
        </div>
        {item.detail && <div className="text-[12px] text-ink-3">{item.detail}</div>}
        {stillShowing && (
          <div className="mt-0.5 text-[12px] font-semibold text-gold">Still showing in Sleeper: tick it again to hide it this week.</div>
        )}
      </div>
      {item.deadline != null && (
        <span className={`hidden min-w-[104px] whitespace-nowrap text-right text-[12px] sm:block ${soon ? "font-semibold text-gold" : "text-ink-2"}`}>
          {item.deadlineLabel ? `${item.deadlineLabel} ` : ""}{formatDayTime(item.deadline)}
        </span>
      )}
      {inSleeper ? (
        <a href={sleeperLeagueUrl(item.leagueId)} target="_blank" rel="noopener noreferrer" className={`${buttonClass("secondary", "sm")} shrink-0`}>
          Open in Sleeper<span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        <button type="button" onClick={onOpen} className={`${buttonClass("secondary", "sm")} shrink-0`}>
          {item.screen === "TRADE_HISTORY" ? "Review" : "Open"}
        </button>
      )}
    </li>
  );
}
