"use client";
// The account button at the top right (site revamp R1): who is signed in, the Sleeper account
// the app reads, Settings & Upkeep (R17), Disconnect Sleeper (confirmed in the app) and Log out. Replaces the two
// status dots and the Disconnect / Log Out buttons of the old header.
import { useEffect, useRef, useState } from "react";
import type { User as SupabaseUser } from "@supabase/auth-js";
import type { SleeperUser } from "../../lib/types";
import ConfirmDialog from "../ui/ConfirmDialog";
import { Avatar } from "../ui/Media";

/** The signed-in Sleeper account's picture (round), or its first letters. */
export function UserAvatar({ user, size = 26 }: { user: SleeperUser | null; size?: number }) {
  return <Avatar avatar={user?.avatar} name={user?.display_name ?? "Me"} size={size} round />;
}

/** The account's lines and actions, shared by the computer's pop-over and the phone's More sheet. */
export function AccountItems({
  supabaseUser, user, onSettings, onDisconnect, onSignOut, itemClass,
}: {
  supabaseUser: SupabaseUser | null;
  user: SleeperUser | null;
  /** Open Settings & Upkeep (site revamp R17). */
  onSettings?: () => void;
  onDisconnect: () => void;
  onSignOut: () => void;
  itemClass: string;
}) {
  return (
    <>
      <div className="flex items-center gap-3 px-4 py-3">
        <UserAvatar user={user} size={36} />
        <div className="min-w-0">
          <div className="truncate font-semibold text-ink">{user ? user.display_name : "Sleeper not connected"}</div>
          <div className="truncate text-[12px] text-ink-3">{supabaseUser?.email ?? "Not signed in"}</div>
        </div>
      </div>
      {supabaseUser && onSettings && (
        <button type="button" onClick={onSettings} className={itemClass}>
          Settings &amp; Upkeep
        </button>
      )}
      {user && (
        <button type="button" onClick={onDisconnect} className={itemClass}>
          Disconnect Sleeper
        </button>
      )}
      {supabaseUser && (
        <button type="button" onClick={onSignOut} className={itemClass}>
          Log out
        </button>
      )}
    </>
  );
}

/** The Disconnect Sleeper confirm, in the app. */
export function DisconnectConfirm({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  return (
    <ConfirmDialog
      title="Disconnect Sleeper?"
      body="This clears your synced leagues from this browser. You can connect again any time by entering your username."
      confirmLabel="Disconnect"
      danger
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

export default function AccountMenu({
  supabaseUser, user, onSettings, disconnectSleeper, signOut,
}: {
  supabaseUser: SupabaseUser | null;
  user: SleeperUser | null;
  onSettings?: () => void;
  disconnectSleeper: () => void;
  signOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account"
        className="grid size-9 place-items-center rounded-[9px] hover:bg-raised"
      >
        <UserAvatar user={user} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-11 z-50 w-64 overflow-hidden rounded-xl border border-line-strong bg-raised py-1 shadow-[0_18px_40px_rgba(0,0,0,.45)]">
          <AccountItems
            supabaseUser={supabaseUser}
            user={user}
            onSettings={onSettings ? () => { setOpen(false); onSettings(); } : undefined}
            onDisconnect={() => { setOpen(false); setConfirming(true); }}
            onSignOut={() => { setOpen(false); signOut(); }}
            itemClass="block w-full border-t border-line px-4 py-2.5 text-left text-[13px] text-ink-2 hover:bg-selected hover:text-white"
          />
        </div>
      )}
      {confirming && (
        <DisconnectConfirm
          onConfirm={() => { setConfirming(false); disconnectSleeper(); }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
