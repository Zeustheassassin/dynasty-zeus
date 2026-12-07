"use client";
import { useEffect, useRef, useState } from "react";
import { ShareLinkButton } from "../shared/ShareLinkButton";
import { buttonClass } from "../ui/Button";
import { playerSharePath, type SharedPlayerReport } from "../../lib/scouting/sharedPlayer";
import type { PlayerSharing } from "./shared/hooks/usePlayerShares";

type Pos = SharedPlayerReport["pos"];

interface PlayerShareControlProps {
  prospectId: string;
  name: string;
  pos: Pos;
  sharing: PlayerSharing;
}

const BTN = buttonClass("secondary", "md");

/** What a position's page holds, for the button's hover. */
const HOLDS: Record<Pos, string> = {
  WR: "his route charts and his success rate against each coverage",
  QB: "his throw charts and how often he was on target in each situation",
  RB: "his run charts and his success rate in each situation",
  TE: "his route charts, his success rate against each coverage and his block win rate",
};
/** Why a position has no page for him yet. */
const NOTHING: Record<Pos, string> = {
  WR: "no routes charted with open or not marked",
  QB: "no throws charted with their accuracy marked",
  RB: "no carries charted",
  TE: "no routes charted with open or not marked",
};

/** A prospect's link to his public, read-only player page (/player/{token}): his charts and the counts behind
 *  every rate, no notes, grades or scores. Sits in the header of the prospect's Overview, where Print / PDF was. */
export default function PlayerShareControl({ prospectId, name, pos, sharing }: PlayerShareControlProps) {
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
      : !sharing.ready[pos] ? "Waiting for his numbers to finish loading"
      : !hasPage ? `Nothing to share yet: ${NOTHING[pos]}`
      : null;
    // The reason sits on a wrapper: a disabled button takes no hover, so its own title would never show.
    control = (
      <span className="inline-flex" title={why ?? `Make a public, read-only link for friends: ${HOLDS[pos]}, each with the count behind it. No notes, grades or scores. It stays up to date as you chart.`}>
        <button type="button" disabled={why != null || creating} onClick={() => { void create(); }} className={BTN}>
          {creating ? "Making link…" : "Share player page"}
        </button>
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {note && <span role="status" className={`text-[13px] ${note.failed ? "text-bad" : "text-good"}`}>{note.text}</span>}
      {control}
    </span>
  );
}
