// ============================================================
// PFF NFL per-game reads (SERVER-ONLY; stage 2 of the 2026-11-29
// prediction-model plan). Shapes and rules: lib/pff/nflGameRows.ts.
// ============================================================
// One read for a week's games, then nine per game (~0.1–0.8 s each). The
// account's budget (100 reads/min) is shared with the app's scouting
// imports, so the cron builds its client with a large reserve
// (createModelPffClient) and pauses for the window reset instead of using
// the last reads of a minute.
// ============================================================

import { createPffClient, type PffClient } from "./client";
import { facetRows, PFF_GAME_REPORTS, slimPffRow, type PffGameReport, type PffNflGame, type PffPlayerGameRow } from "./nflGameRows";

/** Reads per minute the model's client leaves for everything else on the account. */
export const MODEL_PFF_RESERVE = 40;

/** A client that keeps MODEL_PFF_RESERVE reads of each minute free; null without PFF_API_KEY. */
export function createModelPffClient(): PffClient | null {
  if (typeof window !== "undefined") throw new Error("lib/pff is server-only");
  const apiKey = process.env.PFF_API_KEY;
  if (!apiKey) return null;
  return createPffClient({ apiKey, reserve: MODEL_PFF_RESERVE });
}

/** A regular-season week's games. */
export async function fetchPffWeekGames(client: PffClient, season: number, week: number): Promise<PffNflGame[]> {
  const body = await client.get<{ games?: PffNflGame[] }>("/v1/games", { league: "nfl", season, week });
  return (body.games ?? []).filter((g) => Number.isInteger(g.id));
}

/** All nine reports of one game, slimmed. Throws when any read fails (the game is retried next run). */
export async function fetchPffGameReports(client: PffClient, pffGameId: number): Promise<Record<PffGameReport, PffPlayerGameRow[]>> {
  const out = {} as Record<PffGameReport, PffPlayerGameRow[]>;
  for (const { report, path } of PFF_GAME_REPORTS) {
    const body = await client.get<unknown>(path, { league: "nfl", game_id: pffGameId });
    out[report] = facetRows(body).map(slimPffRow).filter((r): r is PffPlayerGameRow => r != null);
  }
  return out;
}
