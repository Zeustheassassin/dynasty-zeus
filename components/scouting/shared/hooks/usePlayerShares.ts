"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { logger } from "../../../../lib/logger";
import {
  parseSharedPlayerReport, sharedPlayerKey, type PlayerShare, type SharedPlayerReport,
} from "../../../../lib/scouting/sharedPlayer";
import { supabase } from "../../../../lib/supabaseclient";

const log = logger("usePlayerShares");

/** The user's shared player pages (/player/{token}, migration 135), as the prospect Overview reads them. */
export interface PlayerSharing {
  /** The user's links: still loading, the table isn't there (migration 135), or loaded. */
  status: "loading" | "missing" | "ready";
  /** Each shared prospect's link, by prospect id. */
  shares: ReadonlyMap<string, PlayerShare>;
  /** Every prospect's page as the app works it out now, by prospect id; null until any position's has loaded. */
  reports: ReadonlyMap<string, SharedPlayerReport> | null;
  /** Which positions' pages are worked out: a QB's, RB's and TE's need their plays, which load on demand. */
  ready: PlayerPagesReady;
  /** Save a prospect's page and make its link; resolves with the token, or null if it failed. */
  create: (prospectId: string) => Promise<string | null>;
}

export type PlayerPagesReady = Readonly<Record<SharedPlayerReport["pos"], boolean>>;

const NO_SHARES: ReadonlyMap<string, PlayerShare> = new Map();
const NONE_READY: PlayerPagesReady = { WR: false, QB: false, RB: false, TE: false };

/**
 * Loads the user's shared player pages once per visit, makes a new one on request, and keeps every one already
 * shared up to date: whenever Scouting is open and a shared player's page reads differently from what was saved
 * (more plays charted, a game set aside, the pool he's compared with moved), it is saved again. The link itself
 * never changes. A shared player whose position hasn't loaded has no report here, and his page keeps what it held.
 */
export function usePlayerShares(reports: ReadonlyMap<string, SharedPlayerReport> | null, ready?: PlayerPagesReady): PlayerSharing {
  const [shares, setShares] = useState<ReadonlyMap<string, PlayerShare> | null>(null);
  const [missing, setMissing] = useState(false);

  // Owner-only RLS: only their own rows come back.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.from("prospect_shares").select("prospect_id,token,report,updated_at");
      if (cancelled) return;
      if (error) {
        const gone = error.code === "42P01" || error.code === "PGRST205" || /does not exist|could not find/i.test(error.message ?? "");
        if (gone) log.warn("prospect_shares missing (apply migration 135); Share player page is off");
        else log.error("prospect_shares load (Share player page is off)", { msg: error.message, code: error.code });
        setMissing(gone);
        return;
      }
      const rows = (data ?? []) as { prospect_id: string; token: string; report: unknown; updated_at: string }[];
      const out = new Map<string, PlayerShare>();
      for (const r of rows) {
        const report = parseSharedPlayerReport(r.report);
        if (report) out.set(r.prospect_id, { prospectId: r.prospect_id, token: r.token, report, updatedAt: r.updated_at });
      }
      setShares(out);
    })();
    return () => { cancelled = true; };
  }, []);

  const save = useCallback(async (prospectId: string, report: SharedPlayerReport): Promise<string | null> => {
    const { data, error } = await supabase.rpc("save_prospect_share", { p_prospect_id: prospectId, p_report: report });
    if (error || typeof data !== "string") {
      log.error("save shared player page (needs migration 135)", { msg: error?.message, code: error?.code });
      return null;
    }
    const share: PlayerShare = { prospectId, token: data, report, updatedAt: new Date().toISOString() };
    setShares((prev) => new Map(prev ?? []).set(prospectId, share));
    return data;
  }, []);

  // The newest reports, for `create` (stable, so the board's button doesn't re-render with every reload).
  const reportsRef = useRef(reports);
  useEffect(() => { reportsRef.current = reports; }, [reports]);
  const create = useCallback(async (prospectId: string): Promise<string | null> => {
    const report = reportsRef.current?.get(prospectId);
    return report ? save(prospectId, report) : null;
  }, [save]);

  // Keep the saved pages as the app reads them now. One pass at a time; a page that failed to save isn't tried
  // again until it reads differently, so a refused write can't loop.
  const saving = useRef(false);
  const failed = useRef(new Set<string>());
  useEffect(() => {
    if (!shares || !reports || saving.current) return;
    const stale: { id: string; report: SharedPlayerReport; key: string }[] = [];
    for (const s of shares.values()) {
      const report = reports.get(s.prospectId);
      if (!report) continue; // nothing to show for him any more: the page keeps what it last held
      const key = sharedPlayerKey(report);
      if (key !== sharedPlayerKey(s.report) && !failed.current.has(`${s.prospectId}|${key}`)) stale.push({ id: s.prospectId, report, key });
    }
    if (stale.length === 0) return;
    saving.current = true;
    void (async () => {
      for (const x of stale) {
        if (!(await save(x.id, x.report))) failed.current.add(`${x.id}|${x.key}`);
      }
      saving.current = false;
    })();
  }, [shares, reports, save]);

  return useMemo(
    () => ({
      status: missing ? "missing" : shares ? "ready" : "loading", shares: shares ?? NO_SHARES, reports, create,
      ready: ready ?? (reports ? { WR: true, QB: true, RB: true, TE: true } : NONE_READY),
    }),
    [missing, shares, reports, create, ready],
  );
}
