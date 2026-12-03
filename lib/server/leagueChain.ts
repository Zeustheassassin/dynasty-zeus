// ============================================================
// The league chain — SERVER-ONLY (site revamp R4, migration 125).
// ============================================================
// league_chain holds one row per league-season the app has met: its chain id
// (the league_id of the chain's first season), its season and the league it
// renewed from. Only the server writes it, and only with what Sleeper itself
// said (or what Draft History already saved from Sleeper in
// sleeper_league_seasons), so one user can't re-point another's league.
//
// A row is written once and never changed: a league's place in its chain is a
// fact, and everything keyed to the chain depends on the id staying put.
//
// resolveLeagueChains walks each asked-for league back to its first season:
// league_chain first, then sleeper_league_seasons, then Sleeper's
// /league/{id}, one level of every chain at a time. A league whose walk is cut
// short (Sleeper failed, the time ran out) is returned in `unresolved` and
// nothing is saved for it: a half-walked chain would be given the wrong id for
// good. A season Sleeper no longer knows ends the chain at the season after it.
//
// With no service-role key (local dev, previews) or the migration not applied,
// reads come back empty and writes are skipped: every chain is then walked
// through Sleeper on each request, with the same answer.
// ============================================================
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { logger } from "@/lib/logger";
import { withConcurrency } from "@/lib/concurrency";
import { previousLeagueIdOf, type LeagueChainFact } from "@/lib/leagueChain";

const log = logger("lib/server/leagueChain");

const READ_CHUNK = 100;
/** Seasons walked back at most (a guard against a loop; Sleeper began in 2017). */
const MAX_DEPTH = 40;
const SLEEPER_CONCURRENCY = 4;

/** What is known of one league-season before its chain id is. */
interface LeagueLink { season: string; previousLeagueId: string | null }

/** Sleeper's answer for one league: its season and previous league, null when Sleeper doesn't know
 *  the league, undefined when the request failed. */
export type LeagueLinkFetcher = (leagueId: string) => Promise<LeagueLink | null | undefined>;

export interface LeagueChainResolution {
  /** Every known season of every asked-for league whose chain was walked to its start. */
  facts: LeagueChainFact[];
  /** Asked-for leagues whose chain couldn't be walked this time. */
  unresolved: string[];
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function errMessage(err: unknown): string {
  return err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : String(err);
}

interface ChainRow { league_id: string; chain_id: string; season: string; previous_league_id: string | null }

const toFact = (row: ChainRow): LeagueChainFact => ({
  leagueId: String(row.league_id), chainId: String(row.chain_id), season: String(row.season), previousLeagueId: row.previous_league_id ?? null,
});

async function readChainRows(column: "league_id" | "chain_id", ids: string[]): Promise<LeagueChainFact[]> {
  const client = getSupabaseAdmin();
  const unique = Array.from(new Set(ids));
  if (!client || unique.length === 0) return [];
  const out: LeagueChainFact[] = [];
  for (const chunk of chunks(unique, READ_CHUNK)) {
    try {
      const { data, error } = await client.from("league_chain").select("league_id, chain_id, season, previous_league_id").in(column, chunk);
      if (error) throw error;
      for (const row of (data ?? []) as ChainRow[]) out.push(toFact(row));
    } catch (err) {
      log.warn("league_chain read failed: walking those through Sleeper", { err: errMessage(err), ids: unique.length });
      break;
    }
  }
  return out;
}

async function readSeasonLinks(ids: string[]): Promise<Map<string, LeagueLink>> {
  const out = new Map<string, LeagueLink>();
  const client = getSupabaseAdmin();
  if (!client || ids.length === 0) return out;
  for (const chunk of chunks(ids, READ_CHUNK)) {
    try {
      const { data, error } = await client.from("sleeper_league_seasons").select("league_id, season, previous_league_id").in("league_id", chunk);
      if (error) throw error;
      for (const row of (data ?? []) as Array<{ league_id: string; season: string; previous_league_id: string | null }>) {
        if (/^\d{4}$/.test(String(row.season))) out.set(String(row.league_id), { season: String(row.season), previousLeagueId: previousLeagueIdOf(row.previous_league_id) });
      }
    } catch (err) {
      log.warn("sleeper_league_seasons read failed: asking Sleeper instead", { err: errMessage(err) });
      break;
    }
  }
  return out;
}

async function saveChainRows(facts: LeagueChainFact[]): Promise<void> {
  const client = getSupabaseAdmin();
  const valid = facts.filter((f) => /^\d{4}$/.test(f.season));
  if (!client || valid.length === 0) return;
  for (const chunk of chunks(valid, READ_CHUNK)) {
    try {
      // Insert-only: a row already there (another request got to it first) is left as it is.
      const { error } = await client.from("league_chain").upsert(
        chunk.map((f) => ({ league_id: f.leagueId, chain_id: f.chainId, season: f.season, previous_league_id: f.previousLeagueId })),
        { onConflict: "league_id", ignoreDuplicates: true },
      );
      if (error) throw error;
    } catch (err) {
      log.warn("saving league_chain rows failed", { err: errMessage(err), rows: chunk.length });
    }
  }
}

/**
 * The chains of `leagueIds`. `fetchLink` asks Sleeper for one league; `stopped` (optional) says the
 * request is out of time or Sleeper said slow down, and no further calls are started.
 */
export async function resolveLeagueChains(
  leagueIds: string[],
  fetchLink: LeagueLinkFetcher,
  stopped: () => boolean = () => false,
): Promise<LeagueChainResolution> {
  const asked = Array.from(new Set(leagueIds));
  const known = new Map<string, LeagueChainFact>();
  /** Links found this request for leagues with no league_chain row yet. */
  const links = new Map<string, LeagueLink>();
  /** Leagues Sleeper doesn't know. */
  const missing = new Set<string>();
  /** Leagues whose lookup failed (or was never started). */
  const failed = new Set<string>();

  let frontier = asked;
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth++) {
    for (const fact of await readChainRows("league_id", frontier)) known.set(fact.leagueId, fact);
    let open = frontier.filter((id) => !known.has(id));
    (await readSeasonLinks(open)).forEach((link, id) => links.set(id, link));
    open = open.filter((id) => !links.has(id));
    await withConcurrency(open, async (id) => {
      if (stopped()) { failed.add(id); return; }
      const link = await fetchLink(id);
      if (link === undefined) failed.add(id);
      else if (link === null) missing.add(id);
      else links.set(id, link);
    }, SLEEPER_CONCURRENCY);
    frontier = Array.from(new Set(
      frontier.map((id) => links.get(id)?.previousLeagueId).filter((id): id is string => !!id && !known.has(id) && !links.has(id) && !missing.has(id) && !failed.has(id)),
    ));
  }

  // Chain ids, oldest season up. Undefined: the walk below this league was cut short.
  const fresh = new Map<string, LeagueChainFact>();
  const resolve = (id: string, guard: Set<string>): LeagueChainFact | undefined => {
    const have = known.get(id) ?? fresh.get(id);
    if (have) return have;
    const link = links.get(id);
    if (!link || guard.has(id)) return undefined;
    guard.add(id);
    let previous = link.previousLeagueId;
    // Sleeper no longer knows the season before: the chain starts here.
    if (previous && missing.has(previous)) previous = null;
    let chainId = id;
    if (previous) {
      const parent = resolve(previous, guard);
      if (!parent) return undefined;
      chainId = parent.chainId;
    }
    const fact: LeagueChainFact = { leagueId: id, chainId, season: link.season, previousLeagueId: previous };
    fresh.set(id, fact);
    return fact;
  };

  const unresolved: string[] = [];
  const chainIds = new Set<string>();
  for (const id of asked) {
    const fact = resolve(id, new Set());
    if (fact) chainIds.add(fact.chainId);
    else unresolved.push(id);
  }
  await saveChainRows([...fresh.values()]);

  // Every saved season of those chains (seasons walked this request are in `fresh` already).
  const facts = new Map<string, LeagueChainFact>();
  for (const fact of await readChainRows("chain_id", [...chainIds])) facts.set(fact.leagueId, fact);
  for (const fact of [...known.values(), ...fresh.values()]) if (chainIds.has(fact.chainId)) facts.set(fact.leagueId, fact);

  if (fresh.size > 0 || unresolved.length > 0) {
    log.info("league chains resolved", { asked: asked.length, newRows: fresh.size, unresolved: unresolved.length });
  }
  return { facts: [...facts.values()], unresolved };
}
