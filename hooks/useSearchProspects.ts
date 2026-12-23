"use client";
// The prospects the search box finds (site revamp R17; the user's N-12, "search finds leagues, owners, prospects"):
// read the first time the search opens in a visit (names, position, school and class only), then kept for 10 minutes.
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { selectAllSettled } from "../lib/supabasePages";
import { logger } from "../lib/logger";

const log = logger("hooks/useSearchProspects");
const KEEP_MS = 10 * 60 * 1000;

export interface SearchProspect {
  id: string;
  name: string;
  position: string;
  school: string;
  classYear: number | null;
}

let cached: { uid: string; at: number; rows: SearchProspect[] } | null = null;

/** The account's prospects for the search; null until read (or when it can't be). Reads only while `enabled`. */
export function useSearchProspects(uid: string | null, enabled: boolean): SearchProspect[] | null {
  const fresh = cached && uid && cached.uid === uid ? cached.rows : null;
  const [rows, setRows] = useState<SearchProspect[] | null>(fresh);
  useEffect(() => {
    if (!enabled || !uid) return;
    // Date.now() in an effect, not in render: the cache's age.
    if (cached && cached.uid === uid && Date.now() - cached.at < KEEP_MS) {
      const keep = cached.rows;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the module cache filled on an earlier open
      setRows(keep);
      return;
    }
    let cancelled = false;
    // A page at a time (one request stops at 1,000 rows), so the search finds every prospect past that.
    selectAllSettled((from, to) => supabase
      .from("prospects")
      .select("id, name, position, school, draft_class_year")
      .eq("user_id", uid)
      .order("id")
      .range(from, to))
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.warn("prospects not read for the search", { code: error.code, message: error.message }); return; }
        const list: SearchProspect[] = (data ?? []).map((p) => ({
          id: String(p.id), name: String(p.name ?? ""), position: String(p.position ?? ""), school: String(p.school ?? ""),
          classYear: p.draft_class_year == null ? null : Number(p.draft_class_year),
        }));
        cached = { uid, at: Date.now(), rows: list };
        setRows(list);
      }, (err: unknown) => log.error("prospects read failed", { err: String(err) }));
    return () => { cancelled = true; };
  }, [uid, enabled]);
  return rows;
}
