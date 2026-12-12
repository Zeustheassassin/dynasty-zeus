"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { logger } from "../../../../lib/logger";
import { parseConsensusUpload, type ConsensusKeep, type ConsensusUpload } from "../../../../lib/scouting/consensusHistory";
import { supabase } from "../../../../lib/supabaseclient";

const log = logger("useConsensusUploads");

/** How a consensus save came out: the error, or when it was stamped and whether the upload was kept. */
export type ConsensusSaveResult =
  | { error: string }
  | {
    error: null;
    /** The consensus_at the save stamped on the class. */
    at: string;
    /** Kept for Rising / Falling (false: migration 139 isn't applied, only the ranks were saved). */
    kept: boolean;
    /** It was the same file as the class's newest kept upload, which it replaced. */
    replaced: boolean;
  };

/** The user's kept consensus big board uploads (migration 139), as the Big Board and the reports read them. */
export interface ConsensusUploads {
  /** Still loading, the table isn't there (migration 139), the read failed, or loaded. */
  status: "loading" | "missing" | "failed" | "ready";
  /** Oldest first. */
  uploads: readonly ConsensusUpload[];
  /** Saves one class's ranks ({ prospect id: rank }) and keeps the upload, all or nothing. */
  save: (year: number, ranks: ReadonlyMap<string, number>, keep: ConsensusKeep) => Promise<ConsensusSaveResult>;
  /** Takes one upload out of the history (the ranks on the board stay); resolves to an error message, or null. */
  remove: (id: string) => Promise<string | null>;
}

const COLUMNS = "id,class_year,uploaded_at,file_name,ranks,rows";
const NONE: readonly ConsensusUpload[] = [];
const gone = (e: { code?: string; message?: string }) =>
  e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || e.code === "42883" || /does not exist|could not find/i.test(e.message ?? "");

/** What the panel and the board need of the hook when a parent passes it down. */
export type ConsensusUploadsView = Pick<ConsensusUploads, "status" | "uploads" | "remove">;

/**
 * Loads the kept uploads once per visit and again after each save. Before
 * migration 139 a save falls back to migration 109's save_prospect_consensus,
 * so the ranks still save and only the history waits.
 */
export function useConsensusUploads(): ConsensusUploads {
  const [uploads, setUploads] = useState<readonly ConsensusUpload[] | null>(null);
  const [status, setStatus] = useState<"missing" | "failed" | null>(null);

  // Owner-only RLS: only their own rows come back.
  const load = useCallback(async (): Promise<void> => {
    const { data, error } = await supabase.from("prospect_consensus_uploads").select(COLUMNS).order("uploaded_at", { ascending: true });
    if (error) {
      const missing = gone(error);
      if (missing) log.warn("prospect_consensus_uploads missing (apply migration 139); consensus uploads aren't kept");
      else log.error("prospect_consensus_uploads load", { msg: error.message, code: error.code });
      setStatus(missing ? "missing" : "failed");
      return;
    }
    const out: ConsensusUpload[] = [];
    for (const r of (data ?? []) as unknown[]) {
      const u = parseConsensusUpload(r);
      if (u) out.push(u);
    }
    setStatus(null);
    setUploads(out);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => { if (!cancelled) await load(); })();
    return () => { cancelled = true; };
  }, [load]);

  const save = useCallback(async (year: number, ranks: ReadonlyMap<string, number>, keep: ConsensusKeep): Promise<ConsensusSaveResult> => {
    const p_ranks = Object.fromEntries(ranks);
    const { data, error } = await supabase.rpc("save_prospect_consensus_upload", {
      p_class: year, p_ranks, p_rows: keep.rows, p_other_rows: keep.otherRows, p_file_name: keep.fileName, p_file_key: keep.fileKey,
    });
    if (!error) {
      const r = (data ?? {}) as { uploaded_at?: unknown; replaced?: unknown };
      const at = typeof r.uploaded_at === "string" && !Number.isNaN(Date.parse(r.uploaded_at)) ? r.uploaded_at : new Date().toISOString();
      await load();
      return { error: null, at, kept: true, replaced: r.replaced === true };
    }
    // Only a missing function falls back: any other failure left nothing changed, and says so.
    const noFunction = error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message ?? "");
    if (!noFunction) {
      log.error("save consensus upload", { year, msg: error.message, code: error.code });
      return { error: `Couldn't save (${error.message}). Nothing changed.` };
    }
    // Migration 139 isn't applied: the ranks alone, as before it.
    log.warn("save_prospect_consensus_upload missing (apply migration 139); saving the ranks only", { year });
    const old = await supabase.rpc("save_prospect_consensus", { p_class: year, p_ranks });
    if (old.error) {
      const missing = gone(old.error);
      log.error("save consensus ranks (needs migration 109)", { year, msg: old.error.message, code: old.error.code });
      return { error: missing ? "Couldn't save: is migration 109 applied? Nothing changed." : `Couldn't save (${old.error.message}). Nothing changed.` };
    }
    return { error: null, at: new Date().toISOString(), kept: false, replaced: false };
  }, [load]);

  const remove = useCallback(async (id: string): Promise<string | null> => {
    const { error } = await supabase.from("prospect_consensus_uploads").delete().eq("id", id);
    if (error) {
      log.error("remove consensus upload", { msg: error.message, code: error.code });
      return `Couldn't remove it (${error.message}).`;
    }
    setUploads((prev) => (prev ?? []).filter((u) => u.id !== id));
    return null;
  }, []);

  return useMemo(
    () => ({ status: status ?? (uploads ? "ready" : "loading"), uploads: uploads ?? NONE, save, remove }),
    [status, uploads, save, remove],
  );
}
