"use client";
// The plays logged in this game, under the logger: newest first, in their own scroll box. Moved out of
// boardParts.tsx on 2026-12-22 when it gained the filter by kind of play (the user: find the routes, the carries,
// the pass blocks, to go back in and edit one). A play keeps its real number whatever the filter shows.
import { useState, type ReactNode } from "react";
import Segmented from "../../ui/Segmented";
import { PLAY_LIST } from "./boardParts";
import { LABEL } from "./look";

export interface PlayKind<K extends string> {
  key: K;
  /** On the filter button ("Carries"). */
  label: string;
}

export function PlayList<P, K extends string>({ plays, kinds, kindOf, extra, children }: {
  /** This game's plays in the order they were logged (oldest first). */
  plays: readonly P[];
  /** The kinds a play can be, in the order their buttons show. A kind with no play in this game has no button. */
  kinds: readonly PlayKind<K>[];
  kindOf: (play: P) => K;
  /** Follows the count (WR: PFF's line for the game). */
  extra?: ReactNode;
  /** One row. `n` is the play's number in the game (1 = the first logged). */
  children: (play: P, n: number) => ReactNode;
}) {
  const [picked, setPicked] = useState<K | "all">("all");
  // A newly logged play shows the whole list again: under a filter it could be hidden the moment it is saved.
  const [seenCount, setSeenCount] = useState(plays.length);
  if (plays.length !== seenCount) {
    setSeenCount(plays.length);
    if (plays.length > seenCount) setPicked("all");
  }

  const counts = new Map<K, number>();
  for (const p of plays) {
    const k = kindOf(p);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const present = kinds.filter((k) => counts.has(k.key));
  // The last play of the picked kind deleted (or re-saved as another kind): back to the whole list.
  const kind: K | "all" = picked !== "all" && counts.has(picked) ? picked : "all";

  const rows = plays
    .map((play, i) => ({ play, n: i + 1 }))
    .filter((r) => kind === "all" || kindOf(r.play) === kind)
    .reverse();

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={LABEL}>
          Plays This Game ({kind === "all" ? plays.length : `${rows.length} of ${plays.length}`})
        </span>
        {extra && <span className="text-[12px] text-ink-3">{extra}</span>}
        {present.length > 1 && (
          <div className="max-w-full overflow-x-auto sm:ml-auto">
            <Segmented<K | "all"> label="Show plays" value={kind} onChange={setPicked}
              options={[
                { id: "all", label: "All" },
                ...present.map((k) => ({
                  id: k.key,
                  label: <>{k.label} <span className="font-normal tabular-nums opacity-70">{counts.get(k.key)}</span></>,
                })),
              ]} />
          </div>
        )}
      </div>
      <div className={PLAY_LIST}>{rows.map((r) => children(r.play, r.n))}</div>
    </div>
  );
}
