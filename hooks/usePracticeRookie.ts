"use client";
// ============================================================
// A practice rookie draft on the Live Draft Board (practice draft plan P3, 2026-12-12).
// ============================================================
// One practice per league, kept on this device only (localStorage, through
// useRememberedState): no table, nothing sent to Sleeper or the server, gone
// if the site's data is cleared. The engine is lib/helpers/practiceRookie.ts;
// this hook holds the practice and turns the board's buttons into its steps.
//
// The room's draw for pick N reads only the seed and N, so a reload or a step
// back gives the same room for the same picks of his. One thing can move it:
// the other managers' real rookie drafts of the class, which are read live at
// each run (a manager who took a player elsewhere since is likelier to take
// him here), so "Start over" replays the same room only while those drafts
// stand as they did.
// ============================================================
import { useCallback, useMemo } from "react";
import { useRememberedState } from "../lib/hooks/useRememberedState";
import type { PracticeVariance } from "../lib/helpers/practiceDraft";
import {
  readRookiePracticeSession, rookiePracticeBack, rookiePracticeMovePick, rookiePracticeRestart, rookiePracticeRun, rookiePracticeSession,
  rookiePracticeStart, rookiePracticeTake,
  type RookiePracticePlayer, type RookiePracticeSession, type RookiePracticeSetup, type RookieRoomOptions,
} from "../lib/helpers/practiceRookie";
import { newPracticeSeed } from "./usePracticeStartup";

/** Where a league's practice rookie draft is kept (useRememberedState adds "dz:"). */
export const rookiePracticeStorageKey = (leagueId: string | null): string => `practice:rookie:${leagueId ?? "none"}`;

export interface UsePracticeRookieReturn {
  /** The league's practice (null: none, or what was kept can't be read). */
  session: RookiePracticeSession | null;
  begin: (setup: RookiePracticeSetup, pool: readonly RookiePracticePlayer[]) => void;
  /** His pick. Returns why not, or null when it was made. */
  take: (key: string) => string | null;
  /** The room's picks: the next one, up to his next pick, or (`seat: "room"`) the rest of the draft with the room
   *  making his picks too. `room` is what the other managers did in their real drafts of the class, as read now. */
  run: (to: "one" | "mine" | "end", seat: "user" | "room", room: RookieRoomOptions) => void;
  back: (to: "myLast" | "one") => void;
  /** From the first pick: the same room, or a new one. */
  restart: (newRoom: boolean) => void;
  /** How far the room strays from here on (the picks made stay). */
  setVariance: (v: PracticeVariance) => void;
  /** A pick still to come moved to another team by hand (P4). Returns why not, or null when moved. */
  movePick: (pickNo: number, toRosterId: number) => string | null;
  end: () => void;
}

export function usePracticeRookie(leagueId: string | null): UsePracticeRookieReturn {
  const [raw, setRaw] = useRememberedState<unknown>(rookiePracticeStorageKey(leagueId), null);
  const session = useMemo(() => readRookiePracticeSession(raw, leagueId), [raw, leagueId]);

  // Every step reads the practice as kept (two quick clicks both count) and leaves it alone when it can't be read.
  // Each write stamps when he last moved it (P4: the rest of the app follows a practice moved within a day).
  const step = useCallback((fn: (s: RookiePracticeSession) => RookiePracticeSession) => {
    setRaw((prev: unknown) => {
      const s = readRookiePracticeSession(prev, leagueId);
      return s ? { ...fn(s), touchedAt: Date.now() } : prev;
    });
  }, [setRaw, leagueId]);

  const begin = useCallback((setup: RookiePracticeSetup, pool: readonly RookiePracticePlayer[]) => {
    const at = Date.now();
    setRaw(rookiePracticeSession(rookiePracticeStart({ ...setup, startedAt: setup.startedAt || at }), pool, at));
  }, [setRaw]);
  const take = useCallback((key: string): string | null => {
    if (!session) return "There is no practice draft.";
    const r = rookiePracticeTake(session.state, session.pool, key);
    if (!r.ok) return r.why;
    setRaw(rookiePracticeSession(r.state, session.pool, Date.now()));
    return null;
  }, [session, setRaw]);
  const movePick = useCallback((pickNo: number, toRosterId: number): string | null => {
    if (!session) return "There is no practice draft.";
    const r = rookiePracticeMovePick(session.state, pickNo, toRosterId);
    if (!r.ok) return r.why;
    setRaw(rookiePracticeSession(r.state, session.pool, Date.now()));
    return null;
  }, [session, setRaw]);
  const run = useCallback((to: "one" | "mine" | "end", seat: "user" | "room", room: RookieRoomOptions) => {
    step((s) => rookiePracticeSession(rookiePracticeRun(s.state, s.pool, { ...room, to, seat }), s.pool));
  }, [step]);
  const back = useCallback((to: "myLast" | "one") => step((s) => rookiePracticeSession(rookiePracticeBack(s.state, to), s.pool)), [step]);
  const restart = useCallback((newRoom: boolean) => {
    const seed = newRoom ? newPracticeSeed() : undefined;
    step((s) => rookiePracticeSession(rookiePracticeRestart(s.state, seed), s.pool));
  }, [step]);
  const setVariance = useCallback((v: PracticeVariance) => {
    step((s) => rookiePracticeSession({ ...s.state, setup: { ...s.state.setup, variance: v } }, s.pool));
  }, [step]);
  const end = useCallback(() => setRaw(null), [setRaw]);

  return { session, begin, take, run, back, restart, setVariance, movePick, end };
}
