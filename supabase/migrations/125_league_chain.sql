-- ============================================================
-- DynastyZeus — Migration 125
-- Run in the Supabase SQL editor after migration 124. Safe before or after
-- the code deploys: until the table exists every read comes back empty and
-- every write is logged and skipped (lib/server/leagueChain.ts), so each
-- league's chain is simply walked through Sleeper on every request, with the
-- same answer. Run it so the answer is kept.
-- ============================================================
-- Stage R4 of the 2026-12-02 site revamp plan: the league chain (the user:
-- "when sleeper renews the league i need to make sure everything transfers
-- over to the new league cleanly. This is a point of emphasis").
--
-- Sleeper gives a renewed league a new league_id every season. league_chain
-- gives a league one lasting id across them:
--
--   league_chain   one row per league-season the app has met
--     league_id            that season's Sleeper league id
--     chain_id             the league_id of the chain's first season; the
--                          same on every season of one league, never changed
--     season               the season of this league_id
--     previous_league_id   the league it renewed from (null on a chain's
--                          first season, or when Sleeper no longer knows the
--                          season before)
--     created_at           when the app first met this league-season (for a
--                          renewed league, when its renewal was picked up)
--
-- Nothing is moved when a league renews. Rows saved under any season's id
-- (league_management, commissioner_payments, league_bylaws, leaguesafe_links,
-- finder_temp_blocks, trade_attempts, league_transactions_cache, alerts,
-- leaguemate_profiles, draft_board_picks) are read through the chain and shown
-- under the league the user is in now. Tables added from here on store
-- chain_id itself.
--
-- Server-only, like migration 070's tables: read and written through the
-- service role by /api/league-chain, which stores only what Sleeper itself
-- said. anon / authenticated get no access, so a browser can't re-point
-- another user's league. Insert-only for the service role: a league's place
-- in its chain is a fact, and no UPDATE or DELETE is granted.
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, a policy created only when
-- missing, explicit grants / revokes, ledger row. No DROP, DELETE or TRUNCATE.
--
-- Quick look:
--   SELECT season, count(*), count(previous_league_id) AS renewed
--   FROM public.league_chain GROUP BY season ORDER BY season;
--   -- seasons per league, longest chains first
--   SELECT chain_id, count(*) AS seasons, max(season) AS latest
--   FROM public.league_chain GROUP BY chain_id ORDER BY seasons DESC LIMIT 20;
-- ============================================================

CREATE TABLE IF NOT EXISTS public.league_chain (
  league_id          text        PRIMARY KEY,
  chain_id           text        NOT NULL,
  season             text        NOT NULL CHECK (season ~ '^[0-9]{4}$'),
  previous_league_id text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- A chain's first season is its own chain id; any other season points back.
  CONSTRAINT league_chain_root_is_self CHECK (previous_league_id IS NOT NULL OR chain_id = league_id)
);

CREATE INDEX IF NOT EXISTS league_chain_chain_id_idx ON public.league_chain (chain_id);

COMMENT ON TABLE public.league_chain IS
  'One lasting id (chain_id) per Sleeper league across seasons: each league-season, the league it renewed from and its chain''s first league_id. Insert-only, server-only (service role) — lib/server/leagueChain.ts.';

ALTER TABLE public.league_chain ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'league_chain' AND policyname = 'league_chain_service'
  ) THEN
    CREATE POLICY "league_chain_service" ON public.league_chain
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants, Oct 30 2026). The
-- revoke undoes any default privileges the project still hands new objects.
REVOKE ALL ON public.league_chain FROM anon, authenticated;
GRANT SELECT, INSERT ON public.league_chain TO service_role;

-- PostgREST picks up the new table.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('125_league_chain', 'league_chain (one lasting id per Sleeper league across seasons; site revamp R4)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
