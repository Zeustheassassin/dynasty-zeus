"use client";
// ============================================================
// useScreenVisits — counts how often each screen is opened (stage R1 of the
// 2026-12-02 site revamp plan; the user's U-1). A screen counts once it has
// stayed open a second (passing through on the way elsewhere doesn't), and
// "visits" counts it once per visit (lib/siteNav.ts). Written through
// bump_screen_visit (migration 124); until that migration is applied the
// first call fails and counting stops for the visit, quietly.
// ============================================================
import { useEffect, useRef } from "react";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import type { MainTab } from "../../lib/hubs";
import { countedThisVisit, markCountedThisVisit, pageSlug, tabSlug } from "../../lib/siteNav";

const log = logger("app/hooks/useScreenVisits");
const SETTLE_MS = 1000;

export function screenKey(hub: MainTab, tab: string | null): string {
  return tab ? `${pageSlug(hub)}/${tabSlug(tab)}` : pageSlug(hub);
}

export function useScreenVisits(uid: string | null | undefined, hub: MainTab, tab: string | null): void {
  const offRef = useRef(false);
  const key = screenKey(hub, tab);
  useEffect(() => {
    if (!uid || offRef.current) return;
    const timer = window.setTimeout(() => {
      const newVisit = !countedThisVisit(key);
      markCountedThisVisit(key);
      supabase.rpc("bump_screen_visit", { p_screen: key, p_new_visit: newVisit }).then(({ error }) => {
        if (!error) return;
        offRef.current = true;
        log.warn("screen visit not counted; counting stops for this visit (is migration 124 applied?)", { code: error.code, message: error.message });
      });
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [uid, key]);
}
