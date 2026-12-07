"use client";
import { useEffect, useRef, useState } from "react";
import { ShareLinkButton } from "../shared/ShareLinkButton";
import { buttonClass } from "../ui/Button";
import { playerSharePath } from "../../lib/scouting/sharedPlayer";
import type { PlayerSharing } from "./shared/hooks/usePlayerShares";
import { BLURB, CARD } from "./shared/look";

interface PlayerShareControlProps {
  prospectId: string;
  name: string;
  sharing: PlayerSharing;
}

const BTN = buttonClass("secondary", "md");

/** A prospect's link to his public, read-only player page (/player/{token}): the route charts and his success rate
 *  against each coverage. Sits above the Charts tab's charts on the charting board. */
export default function PlayerShareControl({ prospectId, name, sharing }: PlayerShareControlProps) {
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState<{ text: string; failed?: boolean } | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (noteTimer.current) clearTimeout(noteTimer.current); }, []);

  const flash = (text: string, failed = false) => {
    setNote({ text, failed });
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), failed ? 6000 : 4000);
  };

  const share = sharing.shares.get(prospectId);
  const hasPage = sharing.reports?.has(prospectId) ?? false;

  async function create() {
    setCreating(true);
    const token = await sharing.create(prospectId);
    setCreating(false);
    if (!token) { flash("Couldn't make the link. Try again.", true); return; }
    // The click that made the link is spent by now, so some browsers refuse the copy; the Share button that
    // replaces this one copies on the next click.
    try {
      await navigator.clipboard.writeText(new URL(playerSharePath(token), window.location.origin).toString());
      flash("Link copied");
    } catch {
      flash("Link ready: click Share to copy it");
    }
  }

  let control;
  if (share) {
    control = (
      <>
        <ShareLinkButton path={playerSharePath(share.token)} title={name} label="Share player page" />
        <a href={playerSharePath(share.token)} target="_blank" rel="noopener noreferrer"
          title="Open the shared page as others see it. It updates whenever Scouting is open and his numbers changed."
          className="text-[13px] text-ink-2 underline underline-offset-2 hover:text-white">View</a>
      </>
    );
  } else {
    const why = sharing.status === "missing" ? "Sharing needs migration 135 (prospect_shares)"
      : sharing.status === "loading" ? "Loading your shared links…"
      : sharing.reports == null ? "Waiting for his numbers to finish loading"
      : !hasPage ? "Nothing to share yet: no routes charted with open or not marked"
      : null;
    // The reason sits on a wrapper: a disabled button takes no hover, so its own title would never show.
    control = (
      <span className="inline-flex" title={why ?? "Make a read-only link to his route charts and success rate against each coverage. It stays up to date as you chart."}>
        <button type="button" disabled={why != null || creating} onClick={() => { void create(); }} className={BTN}>
          {creating ? "Making link…" : "Share player page"}
        </button>
      </span>
    );
  }

  return (
    <div className={`${CARD} flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5`}>
      <span className="inline-flex flex-wrap items-center gap-2">
        {control}
        {note && <span role="status" className={`text-[13px] ${note.failed ? "text-bad" : "text-good"}`}>{note.text}</span>}
      </span>
      <p className={`min-w-0 flex-1 basis-64 ${BLURB}`}>
        A public page for friends: his route charts, success rate against each coverage, and every route against every
        coverage, each with its route count. No notes, grades or scores.
      </p>
    </div>
  );
}
