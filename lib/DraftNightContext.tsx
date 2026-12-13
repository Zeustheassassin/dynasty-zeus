"use client";
// The app's one draft-night read (hooks/useDraftNight.ts), for the screens that don't sit under the hub router's
// props: the banner on every screen, the Trade Hub's board input (the slot premium), the To-Do hub, All My Drafts.
import React, { createContext, useContext } from "react";
import { NO_DRAFT_NIGHT, type DraftNightState } from "../hooks/useDraftNight";
import type { LeagueDraftNight } from "./helpers/draftNight/draftNight";

const DraftNightContext = createContext<DraftNightState>(NO_DRAFT_NIGHT);

export function DraftNightProvider({ value, children }: { value?: DraftNightState; children: React.ReactNode }) {
  return <DraftNightContext.Provider value={value ?? NO_DRAFT_NIGHT}>{children}</DraftNightContext.Provider>;
}

export const useDraftNightState = (): DraftNightState => useContext(DraftNightContext);

/** One league's rookie draft as the Trade Hub reads it (null: none this season, or the watch is off). A rookie practice
 *  the app follows stands in for it (practice draft plan P4: the Finder's strip and slot premium follow a practice;
 *  `row.practice` says so). */
export function useLeagueDraftNight(leagueId: string | null | undefined): LeagueDraftNight | null {
  const state = useContext(DraftNightContext);
  return leagueId ? state.followed.get(String(leagueId)) ?? null : null;
}

/** One league's real rookie draft, Sleeper's alone (null: none this season, or the watch is off). */
export function useRealLeagueDraftNight(leagueId: string | null | undefined): LeagueDraftNight | null {
  const state = useContext(DraftNightContext);
  return leagueId ? state.byLeague.get(String(leagueId)) ?? null : null;
}
