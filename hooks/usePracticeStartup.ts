"use client";
// ============================================================
// A practice startup on the Startup Board (practice draft plan P2, 2026-12-12).
// ============================================================
// The user, 12/12: "it will help me see exactlly how the entire system will
// work and if it works as effectivly as a i hope it will".
//
// One practice per league, kept on this device only (localStorage, through
// useRememberedState): no table, nothing sent to Sleeper or the server, gone
// if the site's data is cleared. The engine is lib/helpers/practiceDraft.ts;
// this hook holds the practice and turns the board's buttons into its steps.
// The room's picks are drawn from the seed and the pick number, so a reload,
// a step back or a second tab gives the same room for the same picks of his.
// ============================================================
import { useCallback, useMemo } from "react";
import { useRememberedState } from "../lib/hooks/useRememberedState";
import {
  practiceBack, practiceMovePicks, practiceRestart, practiceRun, practiceSession, practiceStart, practiceTake, readPracticeSession,
  type PracticePool, type PracticeSession, type PracticeSetup, type PracticeVariance,
} from "../lib/helpers/practiceDraft";
import type { RoomBoard } from "../lib/helpers/startupMarketBoard";

/** Where a league's practice is kept (useRememberedState adds "dz:"). */
export const practiceStorageKey = (leagueId: string | null): string => `practice:startup:${leagueId ?? "none"}`;

/** A new room: any 32-bit seed. */
export const newPracticeSeed = (): number => Math.floor(Math.random() * 0x1_0000_0000) >>> 0;

export interface UsePracticeStartupReturn {
  /** The league's practice (null: none, or what was kept can't be read). */
  session: PracticeSession | null;
  begin: (setup: PracticeSetup, pool: PracticePool) => void;
  /** His pick. Returns why not, or null when it was made. */
  take: (key: string) => string | null;
  /** The room's picks: the next one, up to his next pick, or (`seat: "room"`) the rest of the draft with the room
   *  making his picks too. */
  run: (to: "one" | "mine" | "end", seat?: "user" | "room") => void;
  back: (to: "myLast" | "one") => void;
  /** From the first pick: the same room, or a new one. */
  restart: (newRoom: boolean) => void;
  /** How far the room strays from here on (the picks made stay). */
  setVariance: (v: PracticeVariance) => void;
  /** The board the room drafts from, from here on: `pool` is the room's pool built on it (practicePool). The picks
   *  made stay; the picks to come are drawn off the new board. */
  setBoard: (board: RoomBoard, pool: PracticePool) => void;
  /** Picks still to come moved to other teams by hand (P4), all or none. Returns why not, or null when moved. */
  movePicks: (moves: readonly { pickNo: number; toRosterId: number }[]) => string | null;
  end: () => void;
}

export function usePracticeStartup(leagueId: string | null): UsePracticeStartupReturn {
  const [raw, setRaw] = useRememberedState<unknown>(practiceStorageKey(leagueId), null);
  const session = useMemo(() => readPracticeSession(raw, leagueId), [raw, leagueId]);

  // Every step reads the practice as kept (two quick clicks both count) and leaves it alone when it can't be read. Each
  // write stamps when he last moved it (P4: the rest of the app follows a practice moved within a day).
  const step = useCallback((fn: (s: PracticeSession) => PracticeSession | null) => {
    setRaw((prev: unknown) => {
      const s = readPracticeSession(prev, leagueId);
      const next = s ? fn(s) : null;
      return next ? { ...next, touchedAt: Date.now() } : prev;
    });
  }, [setRaw, leagueId]);

  // Begun now: a startup's timing (kickers or rookies) is read as of the day it is held.
  const begin = useCallback((setup: PracticeSetup, pool: PracticePool) => {
    const at = Date.now();
    setRaw(practiceSession(practiceStart({ ...setup, startedAt: setup.startedAt || at }), pool, at));
  }, [setRaw]);
  const take = useCallback((key: string): string | null => {
    if (!session) return "There is no practice draft.";
    const r = practiceTake(session.state, session.pool, key);
    if (!r.ok) return r.why;
    setRaw(practiceSession(r.state, session.pool, Date.now()));
    return null;
  }, [session, setRaw]);
  const movePicks = useCallback((moves: readonly { pickNo: number; toRosterId: number }[]): string | null => {
    if (!session) return "There is no practice draft.";
    const r = practiceMovePicks(session.state, moves);
    if (!r.ok) return r.why;
    setRaw(practiceSession(r.state, session.pool, Date.now()));
    return null;
  }, [session, setRaw]);
  const run = useCallback((to: "one" | "mine" | "end", seat: "user" | "room" = "user") => {
    step((s) => practiceSession(practiceRun(s.state, s.pool, { to, seat }), s.pool));
  }, [step]);
  const back = useCallback((to: "myLast" | "one") => step((s) => practiceSession(practiceBack(s.state, to), s.pool)), [step]);
  const restart = useCallback((newRoom: boolean) => {
    const seed = newRoom ? newPracticeSeed() : undefined;
    step((s) => practiceSession(practiceRestart(s.state, seed), s.pool));
  }, [step]);
  const setVariance = useCallback((v: PracticeVariance) => {
    step((s) => practiceSession({ ...s.state, setup: { ...s.state.setup, variance: v } }, s.pool));
  }, [step]);
  const setBoard = useCallback((board: RoomBoard, pool: PracticePool) => {
    step((s) => practiceSession({ ...s.state, setup: { ...s.state.setup, board } }, pool));
  }, [step]);
  const end = useCallback(() => setRaw(null), [setRaw]);

  return { session, begin, take, run, back, restart, setVariance, setBoard, movePicks, end };
}
