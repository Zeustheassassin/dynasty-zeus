"use client";
// ============================================================
// A player's name opens his card (site revamp R10, 2026-12-03): one small
// card with his value, age, contract, projection, the user's teams and
// stance on him, and the user's scouting grade (components/players/
// PlayerCard.tsx, opened by the shell). The shell provides `openPlayer`
// here so a name deep in any screen can open the card without the function
// being passed down by hand; screens that already take an `openPlayer` prop
// get the same function.
// ============================================================
import { createContext, useContext, type ReactNode } from "react";

const PlayerCardContext = createContext<((id: string) => void) | null>(null);

export function PlayerCardProvider({ openPlayer, children }: { openPlayer: (id: string) => void; children: ReactNode }) {
  return <PlayerCardContext.Provider value={openPlayer}>{children}</PlayerCardContext.Provider>;
}

/** Opens a player's card; null outside the app shell (a shared page, a test). */
export function useOpenPlayer(): ((id: string) => void) | null {
  return useContext(PlayerCardContext);
}

/** A player's name that opens his card. Plain text where there is no card to open. */
export function PlayerName({ id, name, className = "" }: { id: string | null | undefined; name: ReactNode; className?: string }) {
  const open = useOpenPlayer();
  if (!open || !id) return <span className={className}>{name}</span>;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); open(id); }}
      className={`min-w-0 truncate text-left decoration-ink-3 underline-offset-2 hover:underline ${className}`}
    >
      {name}
    </button>
  );
}
