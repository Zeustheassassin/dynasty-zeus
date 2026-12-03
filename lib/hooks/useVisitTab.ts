"use client";
// A tab row remembered for the visit (site revamp R16; the user, N-13: "yes, but only during the time of use, not
// an hour later"). The value comes back on a reload within the visit and is forgotten when a new visit starts
// (lib/siteNav.ts). Read once on mount, so the first render already shows the remembered tab and nothing flickers;
// written after each change (an effect, so a screen may set its tab while rendering).
import { useEffect, useState } from "react";
import { rememberSubTab, rememberedSubTab, rememberTab, rememberedTab } from "../siteNav";
import type { MainTab } from "../hubs";

/**
 * `[tab, setTab]` for a row of tabs. `key` is a screen (a MainTab: its own tab, the key the address will use once
 * the screen's tab rides in it) or any other name (a row inside a screen).
 */
export function useVisitTab<T extends string>(
  key: { screen: MainTab } | { row: string },
  allowed: readonly T[],
  fallback: T,
): [T, (next: T) => void] {
  const [tab, setTab] = useState<T>(() => {
    if (typeof window === "undefined") return fallback;
    return ("screen" in key ? rememberedTab(key.screen, allowed) : rememberedSubTab(key.row, allowed)) ?? fallback;
  });
  const screen = "screen" in key ? key.screen : null;
  const row = "row" in key ? key.row : null;
  useEffect(() => {
    if (screen) rememberTab(screen, tab);
    else if (row) rememberSubTab(row, tab);
  }, [screen, row, tab]);
  return [tab, setTab];
}
