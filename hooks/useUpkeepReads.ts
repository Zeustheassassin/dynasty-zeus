"use client";
// What Upkeep reads (site revamp R17): the newest weekly backup (backup_runs, migration 130, written by
// scripts/backup-supabase.ps1) and how often each screen is opened (screen_visits, migration 124).
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";

const log = logger("hooks/useUpkeepReads");

export interface BackupRun {
  ranAt: string;
  fileName: string;
  sizeBytes: number | null;
  host: string | null;
}

/** "missing" = the table isn't there yet (migration 130) or couldn't be read. */
export type BackupStatus =
  | { state: "loading" }
  | { state: "missing" }
  | { state: "none" }
  | { state: "ok"; last: BackupRun; count: number };

export function useBackupStatus(uid: string | null): BackupStatus {
  const [status, setStatus] = useState<BackupStatus>({ state: "loading" });
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    supabase
      .from("backup_runs")
      .select("ran_at, file_name, size_bytes, host", { count: "exact" })
      .order("ran_at", { ascending: false })
      .limit(1)
      .then(({ data, error, count }) => {
        if (cancelled) return;
        if (error) {
          log.warn("backup log not read (is migration 130 applied?)", { code: error.code, message: error.message });
          setStatus({ state: "missing" });
          return;
        }
        const row = data?.[0];
        if (!row) { setStatus({ state: "none" }); return; }
        setStatus({
          state: "ok",
          count: count ?? 1,
          last: { ranAt: row.ran_at, fileName: row.file_name, sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes), host: row.host },
        });
      }, (err: unknown) => {
        if (cancelled) return;
        log.error("backup log read failed", { err: String(err) });
        setStatus({ state: "missing" });
      });
    return () => { cancelled = true; };
  }, [uid]);
  return status;
}

export interface ScreenVisit {
  screen: string;
  opens: number;
  visits: number;
  lastOpenedAt: string;
}

/** Every screen this account has opened, with its counts; null while loading or when it can't be read. */
export function useScreenVisitCounts(uid: string | null): ScreenVisit[] | null {
  const [rows, setRows] = useState<ScreenVisit[] | null>(null);
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    supabase
      .from("screen_visits")
      .select("screen, opens, visits, last_opened_at")
      .eq("user_id", uid)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          log.warn("screen visits not read", { code: error.code, message: error.message });
          return;
        }
        setRows((data ?? []).map((r) => ({ screen: r.screen, opens: r.opens, visits: r.visits, lastOpenedAt: r.last_opened_at })));
      }, (err: unknown) => log.error("screen visits read failed", { err: String(err) }));
    return () => { cancelled = true; };
  }, [uid]);
  return rows;
}
