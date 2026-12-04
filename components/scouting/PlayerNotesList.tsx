"use client";
import { SectionCard } from "./shared/look";

interface Props {
  totalPlays: number;
  notes: string[];
}

/** A charting board's play notes, in the order they were logged (Breakdown, last). */
export default function PlayerNotesList({ totalPlays, notes }: Props) {
  return (
    <SectionCard id="board-play-notes" title="Play Notes"
      count={`${notes.length} ${notes.length === 1 ? "note" : "notes"} across ${totalPlays} ${totalPlays === 1 ? "play" : "plays"}`}>
      <div className="border-t border-line px-4 py-4">
        {notes.length === 0 ? (
          <p className="text-[13px] text-ink-3">No play notes recorded yet.</p>
        ) : (
          <ol className="list-inside list-decimal space-y-1.5 text-[14px] text-ink-2 marker:text-ink-3">
            {notes.map((note, i) => (
              <li key={i} className="leading-relaxed">{note}</li>
            ))}
          </ol>
        )}
      </div>
    </SectionCard>
  );
}
