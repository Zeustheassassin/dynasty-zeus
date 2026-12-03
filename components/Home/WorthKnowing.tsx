"use client";
// Home's "Worth knowing" (site revamp R13): starter injuries with who moves up, free agents still
// free in the user's leagues, and roster standing changes (lib/helpers/home/worthKnowing.ts). Every
// other alert is on the bell's feed ("All alerts").
import { WORTH_LABEL, type WorthItem } from "../../lib/helpers/home/worthKnowing";
import { relTime } from "../AlertsPage/alertsPageHelpers";
import { CloseIcon } from "../shell/icons";

/** Lines shown on Home; the rest are on the bell's feed. */
export const WORTH_ROWS = 6;

export default function WorthKnowing({
  items, onDismiss, onOpenAlerts, onOpenPlayer,
}: {
  items: readonly WorthItem[];
  onDismiss: (alertIds: string[]) => void;
  onOpenAlerts: () => void;
  onOpenPlayer: (playerId: string) => void;
}) {
  return (
    <section aria-label="Worth knowing" className="rounded-[14px] border border-line bg-card">
      <div className="flex h-14 items-center gap-2.5 px-5">
        <h2 className="text-[16px] font-semibold">Worth knowing</h2>
        <span className="flex-1" />
        <button type="button" onClick={onOpenAlerts} className="text-[12px] text-ink-3 hover:text-white">All alerts</button>
      </div>
      {items.length === 0 ? (
        <p className="border-t border-line px-5 py-6 text-[14px] text-ink-3">
          No starter injuries, free agents or depth chart moves this week.
        </p>
      ) : (
        <ul>
          {items.slice(0, WORTH_ROWS).map((item) => (
            <li key={item.id} className="flex items-start gap-2 border-t border-line px-5 py-3.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{WORTH_LABEL[item.kind]}</span>
                {item.playerId ? (
                  <button type="button" onClick={() => onOpenPlayer(item.playerId!)} className="text-left text-[14px] font-semibold hover:underline">
                    {item.title}
                  </button>
                ) : (
                  <span className="text-[14px] font-semibold">{item.title}</span>
                )}
                <span className="text-[12px] text-ink-3">{item.detail} · {relTime(item.at)}</span>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(item.alertIds)}
                aria-label={`Dismiss: ${item.title}`}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-raised hover:text-white"
              >
                <CloseIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
