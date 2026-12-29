// When a game was charted, and recharting one (the user, 2026-12-28: "put on
// each game when it was charted ... the Date", and "the ability to rechart a
// game"). Client-safe; the label is pure.
//
// The date. A game's row says when it was logged, which can be weeks before
// its tape is charted, so the charted day is read from its plays: the day the
// first one was saved, through the day the last one was when that is another
// day. An imported game (created before 2026-05-01, sampleGames.ts) was
// entered by the bulk import: the day it was really charted wasn't kept, so it
// reads "Imported". A game with no plays reads the day it was logged.
//
// The rechart (migration 146, public.rechart_scouting_game): the game stays,
// with its PFF link, game context, tape and marks; its plays move to
// scouting_game_recharts (kept, read by nothing) and it is stamped as created
// now, so it counts as charted in the app from here on.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScoutingGame } from "../types";
import { isImportedGame } from "./sampleGames";

export interface ChartedSpan {
  /** When the game's first play was saved (ISO). */
  first: string;
  /** When its last play was saved (ISO). */
  last: string;
}

/** Game id → when its first and last play were saved. A game with no plays has none. */
export function chartedSpans(plays: readonly { game_id: string; created_at?: string | null }[]): Record<string, ChartedSpan> {
  const out: Record<string, ChartedSpan> = {};
  for (const p of plays) {
    if (!p.created_at || Number.isNaN(Date.parse(p.created_at))) continue;
    const span = out[p.game_id];
    if (!span) out[p.game_id] = { first: p.created_at, last: p.created_at };
    else {
      if (Date.parse(p.created_at) < Date.parse(span.first)) span.first = p.created_at;
      if (Date.parse(p.created_at) > Date.parse(span.last)) span.last = p.created_at;
    }
  }
  return out;
}

/** "Dec 3", with the year when it isn't this one; "" for no date. */
export function chartedDay(iso: string | null | undefined, now: Date = new Date()): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

export interface ChartedLine {
  /** For the game's row: "Charted Dec 3". */
  text: string;
  /** The longer reading, for the tooltip. */
  title: string;
}

/** The line that says when a game was charted; null when nothing is known. */
export function chartedLine(
  game: Pick<ScoutingGame, "created_at" | "recharted_at">,
  span: ChartedSpan | undefined,
  now: Date = new Date(),
): ChartedLine | null {
  const logged = chartedDay(game.created_at, now);
  if (isImportedGame(game)) {
    return {
      text: logged ? `Imported ${logged}` : "Imported",
      title: "Entered by the April 2026 import: the day it was charted wasn't kept. Rechart it to chart it again in the app.",
    };
  }
  const recharted = game.recharted_at != null;
  if (!span) {
    if (recharted) {
      const day = chartedDay(game.recharted_at, now);
      return {
        text: day ? `Cleared to rechart ${day}` : "Cleared to rechart",
        title: "Its earlier plays were moved to the archive (kept). Not charted again yet.",
      };
    }
    return logged ? { text: `Logged ${logged}`, title: "The day the game was logged. Not charted yet." } : null;
  }
  const first = chartedDay(span.first, now);
  const last = chartedDay(span.last, now);
  if (!first) return null;
  const days = first === last ? first : `${first} – ${last}`;
  return {
    text: `${recharted ? "Recharted" : "Charted"} ${days}`,
    title: (first === last
      ? `Every play saved ${first}.`
      : `First play saved ${first}, last ${last}.`)
      + (recharted ? " A rechart: its earlier plays are in the archive (kept)." : ""),
  };
}

type Client = Pick<SupabaseClient, "rpc">;

export type RechartResult = { ok: true; game: ScoutingGame } | { ok: false; error: string; detail?: string };

/** Recharts the game on the server (all or nothing) and returns it as it now stands. */
export async function rechartGame(client: Client, gameId: string): Promise<RechartResult> {
  const { data, error } = await client.rpc("rechart_scouting_game", { p_game_id: gameId });
  if (error) {
    const message = error.message ?? "";
    // PGRST202 / 42883: the function isn't there yet.
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(message);
    return {
      ok: false,
      detail: message,
      error: missing ? "Rechart needs migration 146. Nothing changed."
        : /no plays to rechart/i.test(message) ? "It has no plays, so there is nothing to rechart."
        : /plays changed while recharting/i.test(message) ? "Its plays changed while recharting (another tab?). Nothing changed: try again."
        : "Couldn't rechart the game. Nothing changed: please try again.",
    };
  }
  const game = (Array.isArray(data) ? data[0] : data) as ScoutingGame | null | undefined;
  if (!game?.id) return { ok: false, error: "Couldn't read the game back after the rechart. Reload the page to see it." };
  return { ok: true, game };
}
