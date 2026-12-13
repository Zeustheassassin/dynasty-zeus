"use client";
// The bell's feed (site revamp R13): every alert, newest first, each line labelled with what it is. The three kinds
// Home's Worth knowing lists (starter injury, free agent, roster standing) can be shown on their own.
// A practice draft's alerts (practice draft plan P4) sit above the feed, read from the app's draft watch as it stands:
// never kept, never dismissed, gone when the practice moves on.
import { memo, useMemo, useState } from "react";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { draftNightAlerts } from "../../lib/helpers/draftNight/draftNight";
import { useNow } from "../../hooks/useNow";
import type { DashboardAlert } from "./alertsPageHelpers";
import { relTime } from "./alertsPageHelpers";
import { alertKindLabel, isWorthAlert } from "../../lib/helpers/home/worthKnowing";
import Segmented from "../ui/Segmented";
import EmptyState from "../ui/EmptyState";
import { CloseIcon } from "../shell/icons";

type FeedTabProps = {
  alerts: DashboardAlert[];
  onDismissAlert: (alertId: string) => void;
};

/** Lines shown; the feed keeps the newest 80. */
const FEED_ROWS = 50;

/** A practice draft's alerts as they stand now (P4): shown, never kept. */
function PracticeAlerts() {
  const { practices } = useDraftNightState();
  const now = useNow();
  const alerts = useMemo(() => draftNightAlerts(practices, now), [practices, now]);
  if (alerts.length === 0) return null;
  return (
    <section aria-label="Practice draft alerts" className="mb-3 rounded-[12px] border border-gold/40 px-3 py-2">
      <div className="text-[12px] font-semibold uppercase tracking-[.08em] text-gold">Practice draft · shown here only, never kept</div>
      <ul>
        {alerts.map((a) => (
          <li key={a.id} className="flex flex-col gap-0.5 py-1.5">
            <span className="text-[14px] font-semibold">{a.title}</span>
            <span className="text-[12px] text-ink-3">{a.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FeedTab({ alerts, onDismissAlert }: FeedTabProps) {
  const [only, setOnly] = useState<"all" | "worth">("all");
  const worthCount = alerts.filter((a) => isWorthAlert(a.id)).length;
  const shown = (only === "worth" ? alerts.filter((a) => isWorthAlert(a.id)) : alerts).slice(0, FEED_ROWS);
  return (
    <div>
      <PracticeAlerts />
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <Segmented
          label="Which alerts"
          value={only}
          onChange={setOnly}
          options={[
            { id: "all", label: `Everything (${alerts.length})` },
            { id: "worth", label: `Worth knowing (${worthCount})` },
          ]}
        />
        {shown.length > 1 && (
          // "Dismiss all" works on exactly the lines on show.
          <button type="button" onClick={() => shown.forEach((a) => onDismissAlert(a.id))} className="text-[12px] text-ink-3 hover:text-white">
            Dismiss all {shown.length}
          </button>
        )}
      </div>
      {shown.length === 0 ? (
        <EmptyState>
          {only === "worth"
            ? "No starter injuries, free agents or depth chart moves right now."
            : "Once values move, statuses change, or a top player is dropped, alerts will land here."}
        </EmptyState>
      ) : (
        <ul className="border-b border-line">
          {shown.map((alert) => (
            <li key={alert.id} className="flex items-start gap-2 border-t border-line py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{alertKindLabel(alert.id)}</span>
                <span className="text-[14px] font-semibold">{alert.title}</span>
                <span className="text-[12px] text-ink-3">
                  {alert.detail}
                  {alert.teamLabel ? ` · ${alert.teamLabel}` : ""} · {relTime(alert.timestamp)}
                </span>
                {alert.link && (
                  <a href={alert.link} target="_blank" rel="noreferrer" className="text-[12px] text-ink-2 hover:text-white">
                    Open source<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismissAlert(alert.id)}
                aria-label={`Dismiss: ${alert.title}`}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-raised hover:text-white"
              >
                <CloseIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default memo(FeedTab);
