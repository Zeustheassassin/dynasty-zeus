"use client";
// Declared / Returning / Transferred for the Scouting hub (migration 140,
// lib/scouting/collegeStatus.ts). Reads the season's transfer portal list once
// each time the hub loads (/api/scouting/portal: the shared cache, refreshed
// from CollegeFootballData when it is half a day old), matches it to the
// prospects, and saves the sure transfers by itself; the rest wait on
// Scouting → College status, where the three statuses are also set by hand.
// Every save goes through one call and into the hub's prospects, so the chips
// on the lists and the Big Board change at once.
//
// The public declaration lists too (/api/scouting/declarations, read once a
// hub load beside the portal, lib/scouting/declarationLists.ts): sure
// Declared / Returning and all-star invites save themselves; the rest, and the
// players who declared or took an invite and are on none of his lists (offered
// to be added, never added by itself), wait on the tab.
//
// The all-star invites he pasted himself (AppSettings.pastedInvites, on the
// account) are one more list beside the sites': the same matching, the same
// questions, the same offer to add.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { logger } from "../../../lib/logger";
import {
  classMovePatch, clearStatusWrite, notHimWrite, pickRowWrite, planPortal, readCollegeStatus, schoolMovePatch, setStatusWrite, statusChecks, statusCycle,
  type ClassMove, type CollegeStatusKind, type PortalPlan, type PortalResponse, type PortalRow, type SchoolMove,
  type StatusChecks, type StatusProspect, type StatusWrite,
} from "../../../lib/scouting/collegeStatus";
import {
  keepMineListWrite, mergeListRows, newProspectFields, pastedRemovalWrites, pastedRows, pickListWrite, planLists, takeListWrite, withoutPastedPlayer,
  type DeclarationsResponse, type ListPlan, type ListPlayer,
} from "../../../lib/scouting/declarationLists";
import { addPastedInvites, type PastedInvite } from "../../../lib/scouting/allStarGames";
import { PASTED_SOURCE } from "../../../lib/scouting/collegeStatus";
import { withPastedInvites } from "../../../lib/settings/appSettings";
import { useAppSettingsContext } from "../../../lib/AppSettingsContext";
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
  /** Reads the portal again, past the half-day copy (an hour at the least), and the declaration lists past theirs. */
  recheck: () => void;
  /** The declaration lists as last read; null before they load. */
  lists: DeclarationsResponse | null;
  listsReading: boolean;
  listsError: string | null;
  /** The lists against the prospects; null before they load. */
  listPlan: ListPlan | null;
  /** "This is him" for a list player. */
  pickList: (prospectId: string, player: ListPlayer) => Promise<boolean>;
  /** The lists' status in place of his. */
  takeList: (prospectId: string, player: ListPlayer) => Promise<boolean>;
  /** His status stays; the lists' disagreement isn't shown again. */
  keepMineList: (prospectId: string, player: ListPlayer) => Promise<boolean>;
  /** Adds list players as prospects (this draft's class, his position). Resolves with how many failed. */
  addPlayers: (players: readonly ListPlayer[]) => Promise<number>;
  /** The players of the all-star invites he pasted for this draft, as the lists hold them. */
  pastedPlayers: readonly ListPlayer[];
  /** Keeps pasted invites on the account (the ones already held aren't kept twice); gives how many were new. */
  addPasted: (invites: readonly PastedInvite[]) => number;
  /** Takes a pasted player off, and the invite it gave anyone. */
  removePasted: (player: ListPlayer) => Promise<boolean>;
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

async function readLists(cycle: number, fresh: boolean): Promise<DeclarationsResponse> {
  const res = await fetch("/api/scouting/declarations", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await pffAuthHeader()) },
    body: JSON.stringify({ cycle, ...(fresh ? { fresh: true } : {}) }),
  });
  const body = (await res.json().catch(() => null)) as (DeclarationsResponse & { error?: string }) | null;
  if (!res.ok || !body || !Array.isArray(body.rows)) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body;
}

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
 * `onPatched`: the same for a class or school move; `onAdded`: prospects added from the lists. `skipped`: the
 * list players he said not to add (declarationLists.ts skipMarkCycle).
 */
export function useCollegeStatus(
  prospects: readonly Prospect[],
  ready: boolean,
  onSaved: (writes: readonly StatusWrite[]) => void,
  onPatched: (patches: ReadonlyMap<string, ProspectFieldPatch>) => void,
  onAdded: (added: readonly Prospect[]) => void,
  skipped: ReadonlySet<string>,
): CollegeStatusState {
  const [cycle] = useState(() => statusCycle(new Date()));
  const [portal, setPortal] = useState<PortalResponse | null>(null);
  const [reading, setReading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<StatusSaveState>("ok");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lists, setLists] = useState<DeclarationsResponse | null>(null);
  const [listsReading, setListsReading] = useState(false);
  const [listsError, setListsError] = useState<string | null>(null);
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

  const readDecl = useCallback(async (fresh: boolean) => {
    setListsReading(true);
    try {
      const data = await readLists(cycle, fresh);
      if (!mounted.current) return;
      setLists(data);
      setListsError(null);
    } catch (e) {
      if (!mounted.current) return;
      log.warn("declaration lists read failed", { err: String(e) });
      setListsError("Couldn't read the declaration lists. The statuses you have still show; try Re-check.");
    } finally {
      if (mounted.current) setListsReading(false);
    }
  }, [cycle]);

  // Once per hub load, as soon as there are prospects to match.
  const started = useRef(false);
  useEffect(() => {
    if (!ready || !hasProspects || started.current) return;
    started.current = true;
    void Promise.resolve().then(() => Promise.all([read(false), readDecl(false)]));
  }, [ready, hasProspects, read, readDecl]);

  const plan = useMemo(() => (portal ? planPortal(all, portal.rows, cycle) : null), [portal, all, cycle]);
  // The invites he pasted, as one more list. Only once the sites' lists are in, so a player a site also names is
  // matched once, with the more important game.
  const { settings, updateSettings } = useAppSettingsContext();
  const pastedJson = useMemo(() => JSON.stringify(pastedRows(settings.pastedInvites, cycle)), [settings.pastedInvites, cycle]);
  // The lists are matched on top of what the portal is about to save, so the two never write one prospect apart.
  const players = useMemo(
    () => (lists ? mergeListRows([...lists.rows, ...(JSON.parse(pastedJson) as DeclarationsResponse["rows"])]) : null),
    [lists, pastedJson],
  );
  const pastedPlayers = useMemo(() => (players ?? []).filter((pl) => pl.rows.some((r) => r.source === PASTED_SOURCE)), [players]);
  const afterPortal = useMemo(() => {
    if (!plan?.writes.length) return all;
    const w = new Map(plan.writes.map((x) => [x.id, x.college_status]));
    return all.map((p) => (w.has(p.id) ? { ...p, college_status: w.get(p.id) ?? null } : p));
  }, [all, plan]);
  const listPlan = useMemo(() => (players ? planLists(afterPortal, players, cycle, skipped) : null), [players, afterPortal, cycle, skipped]);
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

  // The matchers' own writes: sure transfers, and ones whose row changed or withdrew; sure declarations and
  // invites. One write a prospect (the lists' is made on top of the portal's). Tried once per set of writes,
  // so a failed save doesn't loop; Re-check tries again.
  const autoWrites = useMemo(() => {
    const m = new Map<string, StatusWrite>();
    for (const w of plan?.writes ?? []) m.set(w.id, w);
    for (const w of listPlan?.writes ?? []) m.set(w.id, w);
    return m.size ? [...m.values()] : null;
  }, [plan, listPlan]);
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
    // A status the portal or the lists filled comes straight back unless its row is ruled out with it.
    const st = readCollegeStatus(p.college_status).status;
    return save([st && st.by !== "user" && st.key ? notHimWrite(p, st.key) : clearStatusWrite(p)]);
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

  const pickList = useCallback(async (prospectId: string, player: ListPlayer) => {
    const p = byId.get(prospectId);
    return p ? save([pickListWrite(p, player, cycle)]) : false;
  }, [byId, save, cycle]);
  const takeList = useCallback(async (prospectId: string, player: ListPlayer) => {
    const p = byId.get(prospectId);
    return p ? save([takeListWrite(p, player, cycle)]) : false;
  }, [byId, save, cycle]);

  const keepMineList = useCallback(async (prospectId: string, player: ListPlayer) => {
    const p = byId.get(prospectId);
    return p ? save([keepMineListWrite(p, player)]) : false;
  }, [byId, save]);

  // A new prospect from the lists: the add form's blank fields, his position, school, conference, this draft's
  // class (and a senior's last year with an invite). His status then fills itself: he is the list's sure match.
  const addPlayers = useCallback(async (list: readonly ListPlayer[]): Promise<number> => {
    if (!list.length) return 0;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { log.error("add prospects from the lists", { msg: "not authenticated" }); return list.length; }
    const rows = list.map((pl) => ({
      ...newProspectFields(pl, cycle), user_id: user.id,
      height: "", weight: null, birthday: null,
      personal_rank: null, pff_rank: null, mock_draft_rank: null, drafttek_rank: null, pfn_rank: null,
      draft_round: null, draft_pick: null, draft_team: null,
      pre_draft_grade: null, post_draft_grade: null,
      should_play: "", will_play_pre: "", will_play_post: "",
      charting_decision: "pending", charting_notes: "", overall_rank: null,
    }));
    const { data, error } = await supabase.from("prospects").insert(rows).select();
    if (error) {
      log.error("add prospects from the lists", { n: rows.length, msg: error.message, code: error.code });
      return list.length;
    }
    const added = (data ?? []) as Prospect[];
    if (added.length && mounted.current) onAdded(added);
    return list.length - added.length;
  }, [cycle, onAdded]);

  const addPasted = useCallback((invites: readonly PastedInvite[]): number => {
    let added = 0;
    updateSettings((s) => {
      const next = addPastedInvites(s.pastedInvites, invites);
      added = next.added;
      return withPastedInvites(s, next.invites);
    });
    return added;
  }, [updateSettings]);
  // His lines go first (so the match doesn't fill the invite straight back), then the invite they gave.
  const removePasted = useCallback(async (player: ListPlayer) => {
    updateSettings((s) => withPastedInvites(s, withoutPastedPlayer(s.pastedInvites, player, cycle)));
    return save(pastedRemovalWrites(all, player));
  }, [updateSettings, save, all, cycle]);

  const recheck = useCallback(() => {
    tried.current = null;
    // "missing" too: Re-check is how a migration just applied is picked up without a reload.
    setSaveState("ok");
    setSaveError(null);
    void read(true);
    void readDecl(true);
  }, [read, readDecl]);

  return {
    cycle, portal, reading, listError, saveState, saveError, plan, checks, all, setStatus, setMany, clear, pick, notHim, moveClass, moveSchool, recheck,
    lists, listsReading, listsError, listPlan, pickList, takeList, keepMineList, addPlayers, pastedPlayers, addPasted, removePasted,
  };
}
