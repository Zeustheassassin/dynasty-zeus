-- ============================================================
-- DynastyZeus — Migration 126
-- Run in the Supabase SQL editor after migration 125. Safe before or after
-- the code deploys: until the table exists POST /api/grades/lineups answers
-- { table: false } without calling Sleeper, and the owner and league grades
-- are simply worked out without their "lineups set" part.
-- ============================================================
-- Stage R7 of the 2026-12-02 site revamp plan (Grades v2). The user (G-3,
-- G-7): an owner's grade should count whether he sets his lineup ("started
-- Out players, bye-week players").
--
--   league_lineup_weeks   one row per account, league and finished
--                         regular-season week
--     user_id       the account the row belongs to
--     league_id     that season's Sleeper league id
--     chain_id      the league's lasting id (league_chain, migration 125), so
--                   an owner's weeks follow the league through a renewal
--     season        the league's season
--     week          1 to 18
--     marks         one object per team:
--                     r  roster id
--                     o  the owner's Sleeper user id when the week was read
--                     s  starting slots
--                     d  dead slots (empty, or a player who did not play)
--                     u  dead slots a bench player who played and fits the
--                        slot could have filled (taxi squad left out)
--     computed_at   when the week was read
--
-- A finished week never changes: a row is written once
-- (lib/server/lineupWeeks.ts) through the caller's own session, like the
-- saved sims (league_simulations). Rows are the account's own (RLS).
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, policies created only when
-- missing, explicit grants, ledger row. No DROP, DELETE or TRUNCATE.
--
-- Quick look:
--   SELECT season, count(*) AS league_weeks, count(DISTINCT league_id) AS leagues
--   FROM public.league_lineup_weeks GROUP BY season ORDER BY season;
-- ============================================================

CREATE TABLE IF NOT EXISTS public.league_lineup_weeks (
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  league_id   text        NOT NULL,
  chain_id    text        NOT NULL,
  season      text        NOT NULL CHECK (season ~ '^[0-9]{4}$'),
  week        integer     NOT NULL CHECK (week >= 1 AND week <= 18),
  marks       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, league_id, week)
);

CREATE INDEX IF NOT EXISTS league_lineup_weeks_chain_idx ON public.league_lineup_weeks (user_id, chain_id);

COMMENT ON TABLE public.league_lineup_weeks IS
  'Lineups set, per account, league and finished regular-season week: each team''s starting slots, dead slots and dead slots the bench could have filled. Written once per week by POST /api/grades/lineups (lib/server/lineupWeeks.ts); read by the owner and league grades (site revamp R7).';

ALTER TABLE public.league_lineup_weeks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'league_lineup_weeks' AND policyname = 'league_lineup_weeks_self'
  ) THEN
    CREATE POLICY "league_lineup_weeks_self" ON public.league_lineup_weeks
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants, Oct 30 2026).
REVOKE ALL ON public.league_lineup_weeks FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.league_lineup_weeks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.league_lineup_weeks TO service_role;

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
    VALUES ('126_league_lineup_weeks', 'league_lineup_weeks (lineups set per league-week, for the owner and league grades; site revamp R7)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
