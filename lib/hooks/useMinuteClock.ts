"use client";
import { useEffect, useState } from "react";

/** The time now, updated once a minute: for "5 min ago" labels without reading the clock during render. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
