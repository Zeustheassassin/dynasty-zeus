"use client";
// One NFL draft class's picks for the Depth Charts tab (offseason depth chart
// plan D4): read from the shared cache (cfd_draft_picks, migration 090) once
// the draft has started; nothing is read before it. "Check for newer picks"
// asks /api/scouting/nfl-draft, which fetches from CollegeFootballData only
// while the stored list is unfinished, at most hourly (lib/cfd/draftPicks.ts);
// otherwise the cache fills from the projection cron each morning of the draft
// window or the Big Board's Post-Draft tab.

import { useCallback, useEffect, useState } from "react";
import { logger } from "../lib/logger";
import { nflDraftStart } from "../lib/helpers/draftClass";
import { isCompleteDraft, type DraftPickRow, type NflDraftResponse } from "../lib/nflDraft";

const log = logger("hooks/useClassDraft");
const COLS = "year,overall,round,pick,nfl_team_id,nfl_team,position,name,college";

export interface ClassDraft {
  /** The draft has started (before it nothing is read). */
  started: boolean;
  picks: DraftPickRow[];
  complete: boolean;
  /** The cache read is done. */
  loaded: boolean;
  busy: boolean;
  error: string | null;
  /** Ask for newer picks (CollegeFootballData, through the server). */
  refresh: () => void;
}

export function useClassDraft(year: number): ClassDraft {
  const [started] = useState(() => Date.now() >= nflDraftStart(year).getTime());
  const [picks, setPicks] = useState<DraftPickRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!started) return;
    let cancelled = false;
    (async () => {
      const { supabase } = await import("../lib/supabaseclient");
      const { data, error: err } = await supabase.from("cfd_draft_picks").select(COLS).eq("year", year).order("overall");
      if (cancelled) return;
      if (err) log.warn("draft picks not read (is migration 090 applied?)", { msg: err.message });
      else setPicks((data ?? []) as DraftPickRow[]);
      setLoaded(true);
    })().catch((e: unknown) => { log.error("draft picks read failed", { msg: String(e) }); if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [year, started]);

  const refresh = useCallback(() => {
    setBusy(true); setError(null);
    (async () => {
      const { pffAuthHeader } = await import("../components/scouting/pff/pffClient");
      const res = await fetch("/api/scouting/nfl-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await pffAuthHeader()) },
        body: JSON.stringify({ year }),
      });
      const body = (await res.json().catch(() => null)) as (NflDraftResponse & { error?: string }) | null;
      if (!res.ok || !body) throw new Error(body?.error ?? `HTTP ${res.status}`);
      setPicks(body.picks);
    })()
      .catch((e: unknown) => { const msg = e instanceof Error ? e.message : String(e); log.error("draft picks refresh failed", { msg }); setError(msg); })
      .finally(() => setBusy(false));
  }, [year]);

  return { started, picks, complete: isCompleteDraft(picks), loaded, busy, error, refresh };
}
