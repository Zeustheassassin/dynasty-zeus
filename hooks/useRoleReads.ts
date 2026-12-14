"use client";
// A receiver's college role fits against his place on the user's depth chart
// (offseason depth chart plan D7c, 2026-12-13): the saved reads, keyed by
// Sleeper id, for the Depth Charts tab, its after-the-draft panel and the
// player card. The Big Board saves them (prospects.board_scores.roles, D7b);
// the rule is lib/outOfPosition.ts. Only his own prospects linked to Sleeper,
// of the classes a chart for `season` reads (roleReadFirstClass). One read is
// shared for a few minutes, so opening cards doesn't re-read it each time.

import { useEffect, useState } from "react";
import { logger } from "../lib/logger";
import { useAuth } from "../lib/AuthContext";
import { roleReadFirstClass, type ProspectRoles } from "../lib/outOfPosition";
import type { SavedRoles } from "../lib/types";

const log = logger("hooks/useRoleReads");
const KEEP_MS = 5 * 60 * 1000;

type Reads = ReadonlyMap<string, ProspectRoles>;
const EMPTY: Reads = new Map();
let shared: { key: string; at: number; read: Promise<Reads> } | null = null;

interface Row {
  id: string; name: string; sleeper_id: string | null; draft_class_year: number | null;
  roles: SavedRoles | null; saved_at: string | null;
}

async function load(userId: string, firstClass: number): Promise<Reads> {
  const { supabase } = await import("../lib/supabaseclient");
  const { data, error } = await supabase.from("prospects")
    .select("id, name, sleeper_id, draft_class_year, roles:board_scores->roles, saved_at:board_scores->>saved_at")
    .eq("user_id", userId).eq("position", "WR").gte("draft_class_year", firstClass)
    .not("sleeper_id", "is", null).not("board_scores->roles", "is", null);
  if (error) throw new Error(error.message);
  const out = new Map<string, ProspectRoles>();
  for (const r of (data ?? []) as unknown as Row[]) {
    if (!r.sleeper_id || !r.roles || r.draft_class_year == null) continue;
    out.set(String(r.sleeper_id), { prospectId: r.id, name: r.name, classYear: r.draft_class_year, roles: r.roles, savedAt: r.saved_at });
  }
  return out;
}

/** Sleeper id → his saved role reads (an empty map while loading, when off, or signed out). */
export function useRoleReads(season: number, enabled = true): Reads {
  const { supabaseUser } = useAuth();
  const userId = supabaseUser?.id ?? null;
  const [reads, setReads] = useState<{ key: string; map: Reads } | null>(null);
  const key = userId ? `${userId}|${roleReadFirstClass(season)}` : "";

  useEffect(() => {
    if (!enabled || !userId) return;
    let cancelled = false;
    if (!shared || shared.key !== key || Date.now() - shared.at > KEEP_MS) {
      const entry = { key, at: Date.now(), read: load(userId, roleReadFirstClass(season)) };
      shared = entry;
      entry.read.catch(() => { if (shared === entry) shared = null; });
    }
    shared.read.then(
      (map) => { if (!cancelled) setReads({ key, map }); },
      (e: unknown) => { log.warn("role reads not loaded", { msg: String(e) }); if (!cancelled) setReads({ key, map: EMPTY }); },
    );
    return () => { cancelled = true; };
  }, [enabled, userId, key, season]);

  return enabled && reads?.key === key ? reads.map : EMPTY;
}
