"use client";
import { useEffect, useState } from "react";

/** The time, moved on every `everyMs` (a minute by default): deadlines, "waiting 3 hours" and lists that drop a move
 *  at its kickoff follow the clock without a reload. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
