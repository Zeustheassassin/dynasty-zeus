"use client";
import { useState, useEffect } from "react";
import { supabase } from "../lib/supabaseclient";
import { BASE_YEAR, normalizeRookieName } from "../lib/helpers";
import { getFcValuesRaw } from "../lib/fcValuesStore";
import { logger } from "../lib/logger";
import { sleeperApi } from "../lib/sleeperApi";
import { rookieMarketPool, sortRookiePool } from "../lib/helpers/rookiePool";
import { fcClassValues, fcValueFor } from "../lib/helpers/draftBoard";
import type { RookieBoardPlayer } from "../lib/types";

const log = logger("hooks/useRookieBoardState");

// The market pool behind the live draft and the Simulator's offseason mock
// rookie draft: Sleeper's rookies of the class and FantasyCalc's it doesn't
// list yet, with FC values (lib/helpers/rookiePool.ts, which the weekly
// simulation-history cron builds it with too), in the order the user last
// dragged it into, else FantasyCalc's. Read-only since draft board sync Stage 3
// (2026-10-09): the Draft Hub's Rookie Big Board lists the user's Scouting
// prospects in the Big Board's OVR order instead
// (components/draftHub/RookieBigBoard.tsx), so nothing here is dragged, added
// or renamed any more. Orders and overrides saved before then (keyed to the
// 2026 class) still apply. Stage 4 dropped the upstream Google Sheet (a
// 2026-only list) and adds the user's board prospects to this pool in
// useAppState; positional value stage 8 (2026-11-28) keeps it to the class's
// rookies (Sleeper's ADP list holds veterans too).

// ── Constants (exported so the logout handler can clear the old local keys) ──
// The rookie-draft class year tracks the CALENDAR (the upcoming/active draft
// class, which rolls Jan 1) — NOT the NFL season year (which holds in Jan/Feb).
export const ROOKIE_YEAR = String(BASE_YEAR);
export const ROOKIE_BOARD_VERSION = `${ROOKIE_YEAR}_sf_v5`;
export const ROOKIE_BOARD_RESET_KEY = `rookieBoardReset_${ROOKIE_BOARD_VERSION}`;

interface RookieAddition {
  name: string;
  position: string;
}

interface UserRookieOverrides {
  added: RookieAddition[];
  nameEdits: Record<string, string>; // normalized old name → corrected name
}

const EMPTY_OVERRIDES: UserRookieOverrides = { added: [], nameEdits: {} };

// The order the user last saved (rookie_board, signed in), or none: then
// FantasyCalc's.
type OrderSource =
  | { kind: "saved"; names: string[] }
  | { kind: "none" };

/**
 * The market pool with the user's saved name edits and added rookies (only
 * from before Stage 3, for the 2026 class), in their saved order when there
 * is one (rookies not in it after, by FC value then ADP).
 */
function buildBoard(
  market: readonly RookieBoardPlayer[],
  fcRaw: readonly unknown[],
  orderSource: OrderSource,
  overrides: UserRookieOverrides,
): RookieBoardPlayer[] {
  const pool = market.map((r) => {
    const corrected = overrides.nameEdits[normalizeRookieName(r.name)];
    return corrected ? { ...r, name: corrected } : r;
  });
  const nameSet = new Set(pool.map((r) => normalizeRookieName(r.name)));
  const fcByName = overrides.added.length ? fcClassValues(fcRaw, Number(ROOKIE_YEAR)) : null;
  for (const added of overrides.added) {
    const key = normalizeRookieName(added.name);
    if (!key || nameSet.has(key)) continue;
    nameSet.add(key);
    pool.push({
      player_id: null, name: added.name, position: added.position, team: "",
      adp: Number.MAX_SAFE_INTEGER, fcValue: fcByName ? fcValueFor(added.name, added.position, fcByName) : 0,
    });
  }
  const canonicalBoard = sortRookiePool(pool);

  if (orderSource.kind === "none") return canonicalBoard;

  const orderMap = new Map(orderSource.names.map((name, i) => [normalizeRookieName(name), i]));
  return [...canonicalBoard].sort((a, b) => {
    const ia = orderMap.get(normalizeRookieName(a.name)) ?? 9999;
    const ib = orderMap.get(normalizeRookieName(b.name)) ?? 9999;
    if (ia !== ib) return ia - ib;
    // New players not in saved order: sort by FC value then ADP
    if (b.fcValue !== a.fcValue) return b.fcValue - a.fcValue;
    return a.adp - b.adp;
  });
}

export interface UseRookieBoardStateReturn {
  /** The market pool, in the saved order (else FantasyCalc's). */
  rookies: RookieBoardPlayer[];
}

export function useRookieBoardState(supabaseUser: { id: string } | null): UseRookieBoardStateReturn {
  const [rookies, setRookies] = useState<RookieBoardPlayer[]>([]);
  const userId = supabaseUser?.id ?? null;

  // Fetch Sleeper ADP, FantasyCalc values and, signed in, the saved
  // order and overrides. Runs on mount and on login / logout.
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      // 1. Sleeper's ADP list and FC Superflex (2QB) raw data in parallel
      const [adpResponse, fcRaw] = await Promise.all([
        sleeperApi.getRookieBoardADP(ROOKIE_YEAR).catch(() => []),
        getFcValuesRaw(2, true).catch(() => []),
      ]);
      if (cancelled) return;

      // The class's rookies (Sleeper's, then FantasyCalc's it doesn't list), with FC values.
      const fcList: unknown[] = Array.isArray(fcRaw) ? fcRaw : [];
      const market = rookieMarketPool(Array.isArray(adpResponse) ? adpResponse : [], fcList, Number(ROOKIE_YEAR));

      // 2. Signed in: the saved order and overrides. A failed read falls back
      //    to FantasyCalc's order and no overrides.
      let orderSource: OrderSource = { kind: "none" };
      let overrides: UserRookieOverrides = EMPTY_OVERRIDES;
      if (userId) {
        const [order, saved] = await Promise.all([
          supabase
            .from("rookie_board")
            .select("players")
            .eq("user_id", userId)
            .eq("year", ROOKIE_BOARD_VERSION)
            .maybeSingle(),
          supabase
            .from("rookie_board_overrides")
            .select("added,name_edits")
            .eq("user_id", userId)
            .eq("year", ROOKIE_BOARD_VERSION)
            .maybeSingle(),
        ]);
        if (order.error) {
          log.warn("rookie_board load failed", { err: order.error.message });
        } else if (Array.isArray(order.data?.players) && order.data.players.length > 0) {
          orderSource = { kind: "saved", names: order.data.players as string[] };
        }
        if (saved.error) {
          log.warn("rookie_board_overrides load failed", { err: saved.error.message });
        } else if (saved.data) {
          overrides = {
            added: Array.isArray(saved.data.added) ? (saved.data.added as RookieAddition[]) : [],
            nameEdits: (saved.data.name_edits && typeof saved.data.name_edits === "object")
              ? (saved.data.name_edits as Record<string, string>) : {},
          };
        }
      }

      if (cancelled) return;
      setRookies(buildBoard(market, fcList, orderSource, overrides));
    };

    load().catch((e: unknown) => {
      if (!cancelled) log.warn("rookie pool load failed", { err: String(e) });
    });
    return () => { cancelled = true; };
  }, [userId]);

  return { rookies };
}
