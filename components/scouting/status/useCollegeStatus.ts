"use client";
// Declared / Returning / Transferred for the Scouting hub (migration 140,
// lib/scouting/collegeStatus.ts). Reads the season's transfer portal list once
// each time the hub loads (/api/scouting/portal: the shared cache, refreshed
// from CollegeFootballData when it is half a day old), matches it to the
// prospects, and saves the sure transfers by itself; the rest wait on
// Scouting → College status, where the three statuses are also set by hand.
// Every save goes through one call and into the hub's prospects, so the chips
// on the lists and the Big Board change at once.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { logger } from "../../../lib/logger";
import {
  classMovePatch, clearStatusWrite, notHimWrite, pickRowWrite, planPortal, readCollegeStatus, schoolMovePatch, setStatusWrite, statusChecks, statusCycle,
  type ClassMove, type CollegeStatusKind, type PortalPlan, type PortalResponse, type PortalRow, type SchoolMove,
  type StatusChecks, type StatusProspect, type StatusWrite,
} from "../../../lib/scouting/collegeStatus";
import type { Prospect } from "../../../lib/types";
import { pffAuthHeader } from "../pff/pffClient";

const log = logger("scouting/useCollegeStatus");

export type StatusSaveState = "ok" | "missing" | "failed";

/** The prospect fields a class or school move changes. */
export type ProspectFieldPatch = Partial<Pick<Prospect, "draft_class_year" | "eligible_thru_year" | "school" | "conference">>;

export interface CollegeStatusState {
  /** The offseason in view, fixed for the visit. */
  cycle: number;
  /** The portal list as last read; null before it loads (or when it couldn't be). */
  portal: PortalResponse | null;
  reading: boolean;
  listError: string | null;
  saveState: StatusSaveState;
  saveError: string | null;
  /** The list against the prospects; null before it loads. */
  plan: PortalPlan | null;
  checks: StatusChecks;
  /** The prospects the rules read (QB / RB / WR / TE and the rest alike), for the tab's search. */
  all: readonly StatusProspect[];
  setStatus: (prospectId: string, kind: CollegeStatusKind, on: string | null, to?: string | null) => Promise<boolean>;
  /** The same status and day for many at once (a pasted list). */
  setMany: (prospectIds: readonly string[], kind: CollegeStatusKind, on: string | null) => Promise<boolean>;
  clear: (prospectId: string) => Promise<boolean>;
  pick: (prospectId: string, row: PortalRow) => Promise<boolean>;
  notHim: (prospectId: string, rowKey: string) => Promise<boolean>;
  /** Resolve with how many failed. */
  moveClass: (moves: readonly ClassMove[]) => Promise<number>;
  moveSchool: (moves: readonly SchoolMove[]) => Promise<number>;
  /** Reads the portal again, past the half-day copy (an hour at the least). */
  recheck: () => void;
}

function toStatusProspect(p: Prospect): StatusProspect {
  return {
    id: p.id, name: p.name, position: p.position, school: p.school ?? null, conference: p.conference ?? null,
    draft_class_year: p.draft_class_year, eligible_thru_year: p.eligible_thru_year ?? null,
    draft_round: p.draft_round ?? null, overall_rank: p.overall_rank ?? null, college_status: p.college_status ?? null,
  };
}

const isMissingRpc = (e: { code?: string; message?: string }) =>
  e.code === "PGRST202" || e.code === "42883" || e.code === "42703" || /could not find the function|does not exist/i.test(e.message ?? "");

async function readPortal(season: number, fresh: boolean): Promise<PortalResponse> {
  const res = await fetch("/api/scouting/portal", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await pffAuthHeader()) },
    body: JSON.stringify({ season, ...(fresh ? { fresh: true } : {}) }),
  });
  const body = (await res.json().catch(() => null)) as (PortalResponse & { error?: string; code?: string }) | null;
  if (!res.ok || !body || !Array.isArray(body.rows)) {
    const err = new Error(body?.error ?? `HTTP ${res.status}`) as Error & { code?: string };
    err.code = body?.code;
    throw err;
  }
  return body;
}

/**
 * `ready`: the hub's prospects have loaded. `onSaved`: the hub puts the saved statuses into its prospects;
 * `onPatched`: the same for a class or school move.
 */
export function useCollegeStatus(
  prospects: readonly Prospect[],
  ready: boolean,
  onSaved: (writes: readonly StatusWrite[]) => void,
  onPatched: (patches: ReadonlyMap<string, ProspectFieldPatch>) => void,
): CollegeStatusState {
  const [cycle] = useState(() => statusCycle(new Date()));
  const [portal, setPortal] = useState<PortalResponse | null>(null);
  const [reading, setReading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<StatusSaveState>("ok");
  const [saveError, setSaveError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Only what the rules read, so a rank or grade edit elsewhere in the hub doesn't re-plan.
  const statusJson = useMemo(() => JSON.stringify(prospects.map(toStatusProspect)), [prospects]);
  const all = useMemo(() => JSON.parse(statusJson) as StatusProspect[], [statusJson]);
  const hasProspects = all.length > 0;

  const read = useCallback(async (fresh: boolean) => {
    setReading(true);
    try {
      const data = await readPortal(cycle, fresh);
      if (!mounted.current) return;
      setPortal(data);
      setListError(null);
    } catch (e) {
      if (!mounted.current) return;
      if ((e as { code?: string }).code === "MIGRATION_MISSING") {
        log.warn("transfer portal not read (apply migration 140)");
        setSaveState("missing");
        setListError(null);
      } else {
        log.warn("transfer portal read failed", { err: String(e) });
        setListError("Couldn't read the transfer portal list. The statuses you have still show; try Re-check.");
      }
    } finally {
      if (mounted.current) setReading(false);
    }
  }, [cycle]);

  // Once per hub load, as soon as there are prospects to match.
  const started = useRef(false);
  useEffect(() => {
    if (!ready || !hasProspects || started.current) return;
    started.current = true;
    void Promise.resolve().then(() => read(false));
  }, [ready, hasProspects, read]);

  const plan = useMemo(() => (portal ? planPortal(all, portal.rows, cycle) : null), [portal, all, cycle]);
  const checks = useMemo(() => statusChecks(all, cycle), [all, cycle]);

  // Saves run one at a time, so a later call can't land before an earlier one.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback((writes: readonly StatusWrite[]): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      if (!writes.length) return true;
      const payload = Object.fromEntries(writes.map((w) => [w.id, w.college_status]));
      const { error } = await supabase.rpc("save_prospect_college_status", { p_status: payload });
      if (!mounted.current) return false;
      if (error) {
        const missing = isMissingRpc(error);
        log.error("save college status (needs migration 140)", { n: writes.length, msg: error.message, code: error.code });
        setSaveState(missing ? "missing" : "failed");
        setSaveError(missing ? "Couldn't save: is migration 140 applied? Nothing changed." : `Couldn't save (${error.message}). Nothing changed.`);
        return false;
      }
      onSaved(writes);
      setSaveState("ok");
      setSaveError(null);
      return true;
    };
    const p = chain.current.then(run, run);
    chain.current = p.catch(() => false);
    return p;
  }, [onSaved]);

  // The matcher's own writes: sure transfers, and ones whose row changed or withdrew. Tried once per
  // set of writes, so a failed save doesn't loop; Re-check tries again.
  const autoWrites = plan?.writes;
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (!autoWrites?.length || saveState === "missing") return;
    const key = JSON.stringify(autoWrites);
    if (tried.current === key) return;
    tried.current = key;
    void save(autoWrites);
  }, [autoWrites, saveState, save]);

  const byId = useMemo(() => new Map(all.map((p) => [p.id, p])), [all]);
  const setStatus = useCallback(async (prospectId: string, kind: CollegeStatusKind, on: string | null, to?: string | null) => {
    const p = byId.get(prospectId);
    return p ? save([setStatusWrite(p, kind, on, cycle, to)]) : false;
  }, [byId, save, cycle]);
  const setMany = useCallback(async (prospectIds: readonly string[], kind: CollegeStatusKind, on: string | null) => {
    const writes = prospectIds.flatMap((id) => { const p = byId.get(id); return p ? [setStatusWrite(p, kind, on, cycle)] : []; });
    return save(writes);
  }, [byId, save, cycle]);
  const clear = useCallback(async (prospectId: string) => {
    const p = byId.get(prospectId);
    if (!p) return false;
    // A status the portal filled comes straight back unless its row is ruled out with it.
    const st = readCollegeStatus(p.college_status).status;
    return save([st?.by === "portal" && st.key ? notHimWrite(p, st.key) : clearStatusWrite(p)]);
  }, [byId, save]);
  const pick = useCallback(async (prospectId: string, row: PortalRow) => {
    const p = byId.get(prospectId);
    return p ? save([pickRowWrite(p, row)]) : false;
  }, [byId, save]);
  const notHim = useCallback(async (prospectId: string, rowKey: string) => {
    const p = byId.get(prospectId);
    return p ? save([notHimWrite(p, rowKey)]) : false;
  }, [byId, save]);

  // A class or school move is a plain edit of his bio fields, one prospect a write.
  const patchMany = useCallback(async (patches: readonly { id: string; patch: ProspectFieldPatch }[]): Promise<number> => {
    const stamp = new Date().toISOString();
    const results = await Promise.all(patches.map(async ({ id, patch }) => {
      const { error } = await supabase.from("prospects").update({ ...patch, updated_at: stamp }).eq("id", id);
      if (error) log.error("status follow-up save failed", { id, fields: Object.keys(patch), msg: error.message, code: error.code });
      return error ? null : id;
    }));
    const ok = new Set(results.filter((id): id is string => id != null));
    if (ok.size && mounted.current) onPatched(new Map(patches.filter((p) => ok.has(p.id)).map((p) => [p.id, p.patch])));
    return patches.length - ok.size;
  }, [onPatched]);
  const moveClass = useCallback((moves: readonly ClassMove[]) => patchMany(moves.map((m) => ({ id: m.prospect.id, patch: classMovePatch(m) }))), [patchMany]);
  const moveSchool = useCallback((moves: readonly SchoolMove[]) => patchMany(moves.map((m) => ({ id: m.prospect.id, patch: schoolMovePatch(m) }))), [patchMany]);

  const recheck = useCallback(() => {
    tried.current = null;
    // "missing" too: Re-check is how a migration just applied is picked up without a reload.
    setSaveState("ok");
    setSaveError(null);
    void read(true);
  }, [read]);

  return { cycle, portal, reading, listError, saveState, saveError, plan, checks, all, setStatus, setMany, clear, pick, notHim, moveClass, moveSchool, recheck };
}
