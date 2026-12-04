"use client";
// On-the-clock alerts for this device (site revamp R14b), at the top of All My Drafts: turn them on or off, send a
// test, or (an iPhone in Safari) how to add the app to the home screen first. hooks/usePushAlerts.ts does the work.
import { usePushAlerts } from "../../hooks/usePushAlerts";

export default function PushAlertsCard() {
  const push = usePushAlerts();
  if (push.support === "unknown") return null;

  return (
    <section aria-labelledby="push-alerts-title" className="mb-4 rounded-[14px] border border-line bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h3 id="push-alerts-title" className="text-[16px] font-semibold text-ink">
            Phone alerts: on the clock
            {push.on && <span className="ml-2 rounded-full border border-good/40 bg-good/[.13] px-2 py-0.5 align-middle text-[12px] font-semibold text-good">On</span>}
          </h3>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {push.support === "ios-browser"
              ? "An iPhone shows alerts only in the home-screen app: in Safari tap Share, then Add to Home Screen, and open DynastyZeus from there (if it's already on your home screen, remove it and add it again so it opens as an app)."
              : push.support === "unsupported"
                ? "This browser can't take push alerts. Open the app from your iPhone's home screen to turn them on there."
                : push.on
                  ? "This device gets an alert when you're on the clock in a rookie draft, and a reminder when under an hour is left on a long clock. Checked every 5 minutes."
                  : "Get an alert on this device when you're on the clock in any of your rookie drafts."}
          </p>
        </div>
        {push.support === "supported" && (
          <div className="flex shrink-0 items-center gap-2">
            {push.on ? (
              <>
                <button
                  type="button"
                  onClick={push.sendTest}
                  disabled={push.busy}
                  className="h-[34px] rounded-lg border border-line-strong px-3 text-[13px] font-semibold text-ink hover:bg-raised disabled:opacity-50 max-sm:h-11"
                >
                  Send a test
                </button>
                <button
                  type="button"
                  onClick={push.disable}
                  disabled={push.busy}
                  className="h-[34px] rounded-lg px-3 text-[13px] font-medium text-ink-3 hover:text-white disabled:opacity-50 max-sm:h-11"
                >
                  Turn off
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={push.enable}
                disabled={push.busy}
                className="h-[34px] rounded-lg bg-gold px-4 text-[13px] font-semibold text-ground hover:bg-amber-300 disabled:opacity-50 max-sm:h-11"
              >
                {push.busy ? "Turning on…" : "Turn on alerts"}
              </button>
            )}
          </div>
        )}
      </div>
      {(push.error || push.notice) && (
        <p role="status" className={`mt-2 text-[13px] ${push.error ? "text-bad" : "text-ink-2"}`}>{push.error ?? push.notice}</p>
      )}
    </section>
  );
}
