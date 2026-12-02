"use client";
// The one refresh spot in the top bar (site revamp R2): "Updated 2 min ago" and a refresh
// button for whatever the screen on show reads (lib/RefreshSpotContext.tsx). On a phone only
// the button shows; its label still says when the data was read.
import { useEffect, useState } from "react";
import { agoText, useCurrentRefreshSpot } from "../../lib/RefreshSpotContext";
import { RefreshIcon } from "./icons";

export default function RefreshSpot({ showText = true }: { showText?: boolean }) {
  const spot = useCurrentRefreshSpot();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!spot) return null;

  const ago = spot.updatedAt ? `Updated ${agoText(spot.updatedAt, Math.max(now, spot.updatedAt))}` : null;
  const status = spot.busy ? "Refreshing…" : ago;
  const why = spot.disabled && spot.disabledNote ? spot.disabledNote : spot.label;
  return (
    <span className="flex items-center gap-1">
      {showText && status && (
        <span className="whitespace-nowrap text-[12px] text-ink-3" aria-live="polite">{status}</span>
      )}
      <button
        type="button"
        onClick={spot.onRefresh}
        disabled={spot.busy || spot.disabled}
        aria-label={`Refresh: ${why}${ago ? ` (${ago.toLowerCase()})` : ""}`}
        title={why}
        className="grid size-11 place-items-center rounded-[9px] text-ink-2 transition-colors hover:bg-raised hover:text-white disabled:cursor-not-allowed disabled:opacity-50 lg:size-9"
      >
        <RefreshIcon size={16} className={spot.busy ? "animate-spin" : ""} />
      </button>
    </span>
  );
}
