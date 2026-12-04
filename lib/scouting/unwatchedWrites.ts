// Scouting → Unwatched: adding a game and deleting an unwatched one
// (2026-12-04). The writes, given the Supabase client, so the safety check
// below can be tested without the hub.
//
// Deleting a game deletes its plays (ON DELETE CASCADE on all four play
// tables), and the Unwatched list can be older than the charting (another tab,
// a board left open). So a delete asks the server how many plays the game has
// first and only deletes one that still has none.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScoutingGame } from "../types";
import { newGameFields, type GameSnapCount } from "./unwatchedGames";

type Client = Pick<SupabaseClient, "from" | "auth">;

export type WriteResult<T = null> = { ok: true; value: T } | { ok: false; error: string; detail?: string };

/** Logs a game for him in the next slot of that season. */
export async function addGame(
  client: Client,
  prospectId: string,
  form: { year: number; opponent: string; type: string },
  games: readonly Pick<ScoutingGame, "prospect_id" | "season_year">[],
): Promise<WriteResult<ScoutingGame>> {
  const fields = newGameFields(prospectId, form, games);
  if (!fields) return { ok: false, error: "Type the opponent first." };
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { ok: false, error: "Not logged in." };
  const { data, error } = await client.from("scouting_games").insert({ user_id: user.id, ...fields }).select().single();
  if (error || !data) return { ok: false, error: "Couldn't add the game — please try again.", detail: error?.message };
  return { ok: true, value: data as ScoutingGame };
}

/** Deletes the game only if the server says it still has no charted plays. */
export async function deleteGameIfUnwatched(client: Client, gameId: string): Promise<WriteResult> {
  const { data: snap, error: snapErr } = await client
    .from("prospect_game_snap_stats").select("snaps_charted").eq("game_id", gameId).maybeSingle();
  if (snapErr) return { ok: false, error: "Couldn't check the game for plays, so it wasn't deleted.", detail: snapErr.message };
  const charted = (snap as Pick<GameSnapCount, "snaps_charted"> | null)?.snaps_charted ?? 0;
  if (charted > 0) {
    return { ok: false, error: `It has ${charted} charted play${charted === 1 ? "" : "s"} now, so it wasn't deleted. Delete it on his board if you mean to.` };
  }
  const { error } = await client.from("scouting_games").delete().eq("id", gameId);
  if (error) return { ok: false, error: "Couldn't delete the game — please try again.", detail: error.message };
  return { ok: true, value: null };
}
