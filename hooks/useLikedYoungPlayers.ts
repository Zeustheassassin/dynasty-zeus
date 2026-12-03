"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { LIKED_MAX_YEARS_EXP, likedYoungIds, type LikedGradeRow } from "../lib/helpers/likedYoung";
import type { SleeperPlayer } from "../lib/types";

const log = logger("hooks/useLikedYoungPlayers");

const NONE: ReadonlySet<string> = new Set();

/**
 * The young players the user's scouting grade likes (lib/helpers/likedYoung.ts, site revamp R15b): the user's
 * prospects linked to Sleeper from the last two draft classes, read once per account and season. Waiver Watch and the
 * To-Do pickup item never offer them up as "your lowest". A failed read leaves the set empty (nothing held back is
 * the old behavior, not a wrong one).
 */
export function useLikedYoungPlayers(
  userId: string | null,
  players: Record<string, SleeperPlayer>,
  season: number
): ReadonlySet<string> {
  const [rows, setRows] = useState<{ key: string; rows: LikedGradeRow[] } | null>(null);
  const key = userId && season > 0 ? `${userId}|${season}` : null;

  useEffect(() => {
    if (!key || !userId) return;
    let cancelled = false;
    supabase
      .from("prospects")
      .select("sleeper_id, draft_class_year, pre_draft_grade, post_draft_grade")
      .eq("user_id", userId)
      .not("sleeper_id", "is", null)
      .gte("draft_class_year", season - LIKED_MAX_YEARS_EXP)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { log.warn("liked young players read failed", { err: error.message }); return; }
        setRows({ key, rows: (data ?? []) as LikedGradeRow[] });
      }, (e: unknown) => log.warn("liked young players read failed", { err: String(e) }));
    return () => { cancelled = true; };
  }, [key, userId, season]);

  const current = rows && rows.key === key ? rows.rows : null;
  return useMemo(() => (current ? likedYoungIds(current, players, season) : NONE), [current, players, season]);
}
