"use client";
// The Sleeper link's state for the Scouting hub (migration 110,
// lib/scouting/sleeperLink.ts). Reads Sleeper's rookies once each time the hub
// loads (/api/players/rookies, an hour-old CDN copy at most), plans every
// class Sleeper's list covers, and saves the sure links by itself: Sleeper
// keeps adding a class for months before the draft and weeks after it (the
// user, 2026-11-27), so the link re-checks on every visit instead of once.
// The user's picks on Scouting → Sleeper Links save through the same call.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../../lib/supabaseclient";
import { fetchJson } from "../../../lib/clientFetch";
import { logger } from "../../../lib/logger";
import {
  applyLinkWrite, notHimWrite, pickWrite, planSleeperLinks, resetWrite,
  type LinkableProspect, type LinkPlan, type LinkWrite, type SleeperRookie,
} from "../../../lib/scouting/sleeperLink";
import type { Prospect } from "../../../lib/types";

const log = logger("scouting/useSleeperLinks");

export interface RookieList {
  /** The oldest rookie year on the list (last year's class). */
  since: number;
  /** When the server read Sleeper. */
  fetchedAt: string;
  rookies: SleeperRookie[];
}

export type SleeperSaveState = "ok" | "missing" | "failed";

export interface SleeperLinksState {
  list: RookieList | null;
  /** Reading the list (first load or a Re-check). */
  reading: boolean;
  listError: string | null;
  saveState: SleeperSaveState;
  saveError: string | null;
  /** Each class the list covers that has prospects, newest last. */
  plans: ReadonlyMap<number, LinkPlan>;
  /** Every Sleeper id linked to one of the user's prospects. */
  taken: ReadonlySet<string>;
  pick: (prospectId: string, rookie: SleeperRookie) => Promise<boolean>;
  notHim: (prospectId: string, rookieId: string) => Promise<boolean>;
  reset: (prospectId: string) => Promise<boolean>;
  /** Reads Sleeper again, past the CDN copy. */
  recheck: () => void;
}

const SKILL = new Set(["QB", "RB", "WR", "TE"]);
const LIST_URL = "/api/players/rookies";
const LIST_TIMEOUT_MS = 45_000;

function toLinkable(p: Prospect): LinkableProspect {
  return {
    id: p.id, name: p.name, position: p.position, school: p.school ?? null, birthday: p.birthday ?? null,
    draft_class_year: p.draft_class_year, sleeper_id: p.sleeper_id ?? null, sleeper_link: p.sleeper_link ?? null,
    overall_rank: p.overall_rank ?? null,
  };
}

const isMissingRpc = (e: { code?: string; message?: string }) =>
  e.code === "PGRST202" || e.code === "42883" || e.code === "42703" || /could not find the function|does not exist/i.test(e.message ?? "");

/** `ready`: the hub's prospects have loaded. */
export function useSleeperLinks(prospects: readonly Prospect[], ready: boolean): SleeperLinksState {
  const [list, setList] = useState<RookieList | null>(null);
  const [reading, setReading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [saved, setSaved] = useState<ReadonlyMap<string, LinkWrite>>(new Map());
  const [saveState, setSaveState] = useState<SleeperSaveState>("ok");
  const [saveError, setSaveError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Only what the matcher reads, so a rank or grade edit elsewhere in the hub doesn't re-plan.
  const linkJson = useMemo(() => JSON.stringify(prospects.filter((p) => SKILL.has(p.position)).map(toLinkable)), [prospects]);
  const stored = useMemo(() => JSON.parse(linkJson) as LinkableProspect[], [linkJson]);
  const linkable = useMemo(
    () => (saved.size ? stored.map((p) => (saved.has(p.id) ? applyLinkWrite(p, saved.get(p.id)!) : p)) : stored),
    [stored, saved],
  );
  const hasProspects = stored.length > 0;

  const read = useCallback(async (fresh: boolean) => {
    setReading(true);
    try {
      const data = await fetchJson<RookieList>(fresh ? `${LIST_URL}?fresh=1` : LIST_URL, { timeoutMs: LIST_TIMEOUT_MS, retries: 2 });
      if (!mounted.current) return;
      if (!data || !Array.isArray(data.rookies)) throw new Error("no rookie list");
      setList(data);
      setListError(null);
    } catch (e) {
      log.warn("Sleeper rookie list failed", { err: String(e) });
      if (mounted.current) setListError("Couldn't read Sleeper's rookies. The links you have still work; try Re-check.");
    } finally {
      if (mounted.current) setReading(false);
    }
  }, []);

  // Once per hub load, as soon as there are prospects to link.
  const started = useRef(false);
  useEffect(() => {
    if (!ready || !hasProspects || started.current) return;
    started.current = true;
    void Promise.resolve().then(() => read(false));
  }, [ready, hasProspects, read]);

  const plans = useMemo(() => {
    const out = new Map<number, LinkPlan>();
    if (!list) return out;
    const years = [...new Set(linkable.map((p) => p.draft_class_year))].filter((y) => y >= list.since).sort((a, b) => a - b);
    for (const y of years) out.set(y, planSleeperLinks(linkable, y, list.rookies, list.fetchedAt));
    return out;
  }, [list, linkable]);

  const taken = useMemo(() => new Set(linkable.map((p) => p.sleeper_id).filter((x): x is string => !!x)), [linkable]);

  // Saves run one at a time, so a later call can't land before an earlier one.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback((writes: readonly LinkWrite[]): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      if (!writes.length) return true;
      const payload = Object.fromEntries(writes.map((w) => [w.id, { sleeper_id: w.sleeper_id, sleeper_link: w.sleeper_link }]));
      const { error } = await supabase.rpc("save_prospect_sleeper_links", { p_links: payload });
      if (!mounted.current) return false;
      if (error) {
        const missing = isMissingRpc(error);
        log.error("save Sleeper links (needs migration 110)", { n: writes.length, msg: error.message, code: error.code });
        setSaveState(missing ? "missing" : "failed");
        setSaveError(missing ? "Couldn't save: is migration 110 applied? Nothing changed." : `Couldn't save (${error.message}). Nothing changed.`);
        return false;
      }
      setSaved((prev) => {
        const next = new Map(prev);
        for (const w of writes) next.set(w.id, w);
        return next;
      });
      setSaveState("ok");
      setSaveError(null);
      return true;
    };
    const p = chain.current.then(run, run);
    chain.current = p.catch(() => false);
    return p;
  }, []);

  // The matcher's own writes: sure links, and automatic ones that no longer hold. Tried once per
  // set of writes, so a failed save doesn't loop; Re-check tries again.
  const autoWrites = useMemo(() => [...plans.values()].flatMap((p) => p.writes), [plans]);
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (!autoWrites.length || saveState === "missing") return;
    const key = JSON.stringify(autoWrites);
    if (tried.current === key) return;
    tried.current = key;
    void save(autoWrites);
  }, [autoWrites, saveState, save]);

  const byId = useMemo(() => new Map(linkable.map((p) => [p.id, p])), [linkable]);
  const pick = useCallback(async (prospectId: string, rookie: SleeperRookie) => {
    const p = byId.get(prospectId);
    return p ? save([pickWrite(p, rookie, new Date().toISOString())]) : false;
  }, [byId, save]);
  const notHim = useCallback(async (prospectId: string, rookieId: string) => {
    const p = byId.get(prospectId);
    return p ? save([notHimWrite(p, rookieId)]) : false;
  }, [byId, save]);
  const reset = useCallback(async (prospectId: string) => {
    const p = byId.get(prospectId);
    return p ? save([resetWrite(p)]) : false;
  }, [byId, save]);
  const recheck = useCallback(() => {
    tried.current = null;
    setSaveState((s) => (s === "failed" ? "ok" : s));
    void read(true);
  }, [read]);

  return { list, reading, listError, saveState, saveError, plans, taken, pick, notHim, reset, recheck };
}
