"use client";
// ============================================================
// How many offers the user has sent this owner lately, every league the two
// share (lib/helpers/generator/sendPace.ts), on a Finder card and an All
// leagues row: "Sent him 2 this week · 4 in 14 days · 6 in 31 days", in amber
// with the limit's line when he is at one (3 in 7 days, 5 in 14, 10 in 31).
// ============================================================
import { limitText, paceText, SEND_LIMITS, type SendPace } from "../../lib/helpers/generator/sendPace";

export function PaceNote({ pace }: { pace?: SendPace | null }) {
  const text = paceText(pace);
  if (!text) return null;
  const limit = limitText(pace);
  return (
    <div
      className={`mt-0.5 text-[12px] tabular-nums ${limit ? "text-amber-300" : "text-ink-3"}`}
      title={`Offers you sent him, every league you share. Your limits: ${SEND_LIMITS.map((l) => `${l.max} in ${l.days} days`).join(", ")}.`}
    >
      {/* Each count kept whole, so a phone's narrow column breaks the line between them, never inside one. */}
      {text.split(" · ").map((part, i) => (
        <span key={i}>{i > 0 ? " · " : ""}<span className="whitespace-nowrap">{i === 0 ? `Sent him ${part}` : part}</span></span>
      ))}
      {limit ? `. ${limit}` : ""}
    </div>
  );
}
