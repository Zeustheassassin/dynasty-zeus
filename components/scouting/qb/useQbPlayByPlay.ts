"use client";
// The selected game's play-by-play for the QB charting board (the user, 2026-12-30): which of the scorer's
// lines for him is next, so the board can open each throw already marked with its target, depth, side and
// result (lib/scouting/qbPlayByPlay.ts). The RB board's hook (rb/usePlayByPlay.ts) for a quarterback: the game
// is found the same way, and what the user sets for a game (off, a pasted link, which passer is him, Skip /
// Back) is kept in this browser. It only steers the pre-marks, and no score reads it.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocalStorage } from "../../../lib/hooks/useLocalStorage";
import { logger } from "../../../lib/logger";
import { eventIdFromLink, matchAthlete } from "../../../lib/scouting/playByPlay";
import { qbPbpQueue, type QbPbpAthlete, type QbPbpPlay, type QbPbpQueue, type QbPlayByPlay } from "../../../lib/scouting/qbPlayByPlay";
import { pffAuthHeader } from "../pff/pffClient";

const log = logger("scouting/qb/useQbPlayByPlay");

export const QB_PBP_SETTINGS_KEY = "qbPlayByPlay";

interface GameSettings {
  off?: boolean;
  /** An ESPN game id the user gave, over the matched one. */
  event?: string;
  /** The ESPN athlete the user said is him. */
  athlete?: string;
  /** Plays skipped (+) or stepped back (−) past the count of charted ones. */
  skip?: number;
}

type Feed = { ok: true; data: QbPlayByPlay } | { ok: false; error: string };

/**
 * off: the user turned it off for this game · none: no ESPN game known · loading · error ·
 * pick: the play-by-play doesn't say which passer is him · ready.
 */
export type QbPbpStatus = "off" | "none" | "loading" | "error" | "pick" | "ready";

const NO_SETTINGS: GameSettings = {};
const NO_PLAYS: readonly QbPbpPlay[] = [];
const NO_ATHLETES: readonly QbPbpAthlete[] = [];

export function useQbPlayByPlay(prospectName: string, gameId: string | null, matchedEventId: string | null) {
  const [settings, setSettings] = useLocalStorage<Record<string, GameSettings>>(QB_PBP_SETTINGS_KEY, {});
  const mine = (gameId && settings[gameId]) || NO_SETTINGS;
  const eventId = gameId ? mine.event ?? matchedEventId : null;
  const on = !mine.off;

  const [feeds, setFeeds] = useState<Record<string, Feed>>({});
  const [tries, setTries] = useState(0);
  const asked = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (!eventId || !on || asked.current.has(eventId)) return;
    asked.current.add(eventId);
    const put = (feed: Feed) => { if (alive.current) setFeeds((f) => ({ ...f, [eventId]: feed })); };
    (async () => {
      try {
        const res = await fetch(`/api/scouting/play-by-play?event=${eventId}&for=qb`, { headers: await pffAuthHeader() });
        const body = (await res.json().catch(() => null)) as (QbPlayByPlay & { error?: string }) | null;
        if (!res.ok || !body || !Array.isArray(body.plays)) throw new Error(body?.error ?? `HTTP ${res.status}`);
        put({ ok: true, data: body });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        log.warn("play-by-play load failed", { eventId, err: error });
        put({ ok: false, error });
      }
    })();
  }, [eventId, on, tries]);

  const feed = eventId ? feeds[eventId] : undefined;
  const data = feed?.ok ? feed.data : null;
  // The passers of the game, the ones with the most plays first: the list he is picked from.
  const athletes = useMemo(() => {
    if (!data) return NO_ATHLETES;
    const n = new Map<string, number>();
    for (const p of data.plays) n.set(p.athleteId, (n.get(p.athleteId) ?? 0) + 1);
    return data.athletes.filter((a) => n.has(a.id)).sort((a, b) => n.get(b.id)! - n.get(a.id)!);
  }, [data]);
  const athlete = useMemo(
    () => (mine.athlete ? athletes.find((a) => a.id === mine.athlete) ?? null : matchAthlete(prospectName, athletes)),
    [athletes, mine.athlete, prospectName],
  );
  const his = useMemo(
    () => (data && athlete ? data.plays.filter((p) => p.athleteId === athlete.id) : NO_PLAYS),
    [data, athlete],
  );

  const status: QbPbpStatus = !gameId || !eventId ? "none" : !on ? "off" : !feed ? "loading" : !feed.ok ? "error" : !athlete ? "pick" : "ready";
  const skip = mine.skip ?? 0;

  /** Where the charting stands, given how many plays the game has charted; null unless the play-by-play is read and he is found. */
  const queueFor = useCallback(
    (charted: number, withSkip: number = skip): QbPbpQueue | null => (status === "ready" ? qbPbpQueue(his, charted, withSkip) : null),
    [status, his, skip],
  );

  const save = (patch: GameSettings) => {
    if (gameId) setSettings({ ...settings, [gameId]: { ...mine, ...patch } });
  };

  return {
    status,
    /** Changes whenever what the form should be pre-marked from does (the game, the read arriving, on / off, the athlete). */
    key: `${gameId ?? ""}|${status}|${eventId ?? ""}|${athlete?.id ?? ""}`,
    eventId,
    /** The game is found by a link the user pasted, not by its context match. */
    linked: mine.event != null,
    title: data?.title ?? "",
    athlete, athletes, his, skip,
    error: feed && !feed.ok ? feed.error : null,
    queueFor,
    setOn: (next: boolean) => save({ off: !next }),
    setSkip: (next: number) => save({ skip: next }),
    /** A game recharted from empty: its plays count from the first again (any game, not only the open one). */
    resetSkip: (forGameId: string) => {
      const theirs = settings[forGameId];
      if (theirs?.skip) setSettings({ ...settings, [forGameId]: { ...theirs, skip: 0 } });
    },
    pickAthlete: (id: string) => save({ athlete: id || undefined, skip: 0 }),
    /** Takes an ESPN link or game id; false when it is neither. */
    setLink: (input: string): boolean => {
      const id = eventIdFromLink(input);
      if (!id) return false;
      save({ event: id, athlete: undefined, skip: 0, off: false });
      return true;
    },
    clearLink: () => save({ event: undefined, athlete: undefined, skip: 0 }),
    retry: () => {
      if (eventId) asked.current.delete(eventId);
      if (eventId) setFeeds(({ [eventId]: _gone, ...rest }) => rest);
      setTries((t) => t + 1);
    },
  };
}

export type QbPlayByPlayState = ReturnType<typeof useQbPlayByPlay>;
