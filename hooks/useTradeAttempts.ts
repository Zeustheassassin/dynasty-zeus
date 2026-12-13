"use client";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import type { User as SupabaseUser } from "@supabase/auth-js";
import { supabase } from "../lib/supabaseclient";
import type { TradeAttempt, TradeAttemptStatus } from "../lib/types";
import { getLeagueChainIndex, useLeagueChainIndex } from "./useLeagueChain";
import { chainLeagueIds, rehomeLeagueRows } from "../lib/leagueChain";
import { isLoggableAttempt } from "../lib/helpers/practiceWatch";
import { logger } from "../lib/logger";

const log = logger("hooks/useTradeAttempts");

export function useTradeAttempts(supabaseUser: SupabaseUser | null) {
  const [tradeAttempts, setTradeAttempts] = useState<TradeAttempt[]>([]);
  const [tradeAttemptsLeagueId, setTradeAttemptsLeagueId] = useState<string | null>(null);
  const [loadingTradeAttempts, setLoadingTradeAttempts] = useState(false);
  const [tradeAttemptsError, setTradeAttemptsError] = useState<string | null>(null);
  const [allTradeAttempts, setAllTradeAttempts] = useState<TradeAttempt[]>([]);
  // The rows as they stand, for callbacks that must not be rebuilt on every change.
  const rowsRef = useRef<TradeAttempt[]>([]);
  useEffect(() => { rowsRef.current = allTradeAttempts.length > 0 ? allTradeAttempts : tradeAttempts; }, [allTradeAttempts, tradeAttempts]);

  // Stable ref so useCallback functions can read current user without declaring it as a dep
  const userRef = useRef(supabaseUser);
  useEffect(() => { userRef.current = supabaseUser; }, [supabaseUser]);

  useEffect(() => {
    if (!supabaseUser?.id) { setAllTradeAttempts([]); return; }
    let cancelled = false;
    supabase
      .from("trade_attempts")
      .select("*")
      .eq("user_id", supabaseUser.id)
      .order("attempted_at", { ascending: false })
      .then(({ data }) => { if (!cancelled && data) setAllTradeAttempts(data as TradeAttempt[]); });
    return () => { cancelled = true; };
  }, [supabaseUser?.id]);

  // Guards against a slow league switch landing after a faster one — without
  // this, fast-switching leagues in Trade Hub could show one league's trade
  // attempts under a different league's label.
  const loadSeq = useRef(0);

  const loadTradeAttempts = useCallback(async (leagueId: string) => {
    const user = userRef.current;
    if (!user) return;
    const seq = ++loadSeq.current;
    setLoadingTradeAttempts(true);
    setTradeAttemptsError(null);
    setTradeAttemptsLeagueId(leagueId);
    try {
      const { data, error } = await supabase
        .from("trade_attempts")
        .select("*")
        .eq("user_id", user.id)
        // Every season of the league: offers logged before a renewal sit under last season's id.
        .in("league_id", chainLeagueIds(getLeagueChainIndex(), leagueId))
        .order("attempted_at", { ascending: false });
      if (seq !== loadSeq.current) return; // a newer league switch happened — discard
      if (error) {
        setTradeAttemptsError("Couldn't load trade attempts — try again.");
        return;
      }
      if (data) setTradeAttempts(data as TradeAttempt[]);
    } finally {
      if (seq === loadSeq.current) setLoadingTradeAttempts(false);
    }
  }, []);

  const markTradeAttempted = useCallback(async (
    attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">
  ) => {
    const user = userRef.current;
    if (!user) return;
    // Never a startup pick's trade or a practice's (P4): the offer log reads rosters, and a practice is not real.
    if (!isLoggableAttempt(attempt)) { log.warn("offer not logged: it moves a startup or practice pick"); return; }
    const { prediction, ...rest } = attempt;
    const row = prediction ? { ...rest, prediction, user_id: user.id } : { ...rest, user_id: user.id };
    let { data, error } = await supabase.from("trade_attempts").insert(row).select().single();
    // Before migration 122 the table has no `prediction` column: the offer is still logged, without it.
    if (error && prediction && /prediction/i.test(`${error.message ?? ""} ${(error as { details?: string }).details ?? ""}`)) {
      ({ data, error } = await supabase.from("trade_attempts").insert({ ...rest, user_id: user.id }).select().single());
    }
    if (!error && data) {
      setTradeAttempts((prev) => [data as TradeAttempt, ...prev]);
      setAllTradeAttempts((prev) => [data as TradeAttempt, ...prev]);
    }
  }, []);

  const updateAttemptStatus = useCallback(async (
    id: string,
    status: TradeAttemptStatus,
    counterDetails?: string
  ) => {
    const user = userRef.current;
    if (!user) return;
    // An answer already given keeps its date when only its details change (the taps on why he said no): the
    // Finder's timers run from when the answer came, not from the last tap.
    const existing = rowsRef.current.find((a) => a.id === id);
    // The same when an offer that ran out is corrected to "he saw it" (or back): the silence began when it ran out.
    const unanswered = (s: TradeAttemptStatus) => s === "NO_RESPONSE" || s === "SEEN_NO_ANSWER";
    const sameAnswer = !!existing && (existing.status === status || (unanswered(existing.status) && unanswered(status)));
    const resolvedAt = status === "PENDING" ? null
      : existing && sameAnswer && existing.resolved_at ? existing.resolved_at : new Date().toISOString();
    const update: Record<string, unknown> = { status, resolved_at: resolvedAt };
    if (counterDetails !== undefined) update.counter_details = counterDetails;
    const { error } = await supabase
      .from("trade_attempts")
      .update(update)
      .eq("id", id)
      .eq("user_id", user.id);
    if (!error) {
      setTradeAttempts((prev) =>
        prev.map((a) =>
          a.id === id
            ? {
                ...a,
                status,
                counter_details: counterDetails ?? a.counter_details,
                resolved_at: update.resolved_at as string | null,
              }
            : a
        )
      );
      setAllTradeAttempts((prev) =>
        prev.map((a) =>
          a.id === id
            ? {
                ...a,
                status,
                counter_details: counterDetails ?? a.counter_details,
                resolved_at: update.resolved_at as string | null,
              }
            : a
        )
      );
    }
  }, []);

  const deleteAttempt = useCallback(async (id: string) => {
    const user = userRef.current;
    if (!user) return;
    const { error } = await supabase
      .from("trade_attempts")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id);
    if (!error) {
      setTradeAttempts((prev) => prev.filter((a) => a.id !== id));
      setAllTradeAttempts((prev) => prev.filter((a) => a.id !== id));
    }
  }, []);

  // Offers logged under a league's earlier season read as the league's own (a team keeps its roster id through a
  // renewal). The saved rows keep the id they were logged under; only what the screens are handed is re-keyed.
  const chain = useLeagueChainIndex();
  const homedAttempts = useMemo(() => rehomeLeagueRows(tradeAttempts, chain), [tradeAttempts, chain]);
  const homedAllAttempts = useMemo(() => rehomeLeagueRows(allTradeAttempts, chain), [allTradeAttempts, chain]);

  return {
    tradeAttempts: homedAttempts,
    tradeAttemptsLeagueId,
    loadingTradeAttempts,
    tradeAttemptsError,
    allTradeAttempts: homedAllAttempts,
    loadTradeAttempts,
    markTradeAttempted,
    updateAttemptStatus,
    deleteAttempt,
  };
}
