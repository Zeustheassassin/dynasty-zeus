-- ============================================================
-- DynastyZeus — Migration 132
-- Run in the Supabase SQL editor after migration 131. Safe before or after
-- the code deploys: until the table exists POST /api/projections/faceoff
-- answers { table: false } without calling Sleeper, and Projections →
-- Face-off shows a note asking for this migration.
-- ============================================================
-- Follow-up F2 of the 2026-12-04 plan (the start / sit face-off). The user:
-- "I want the model to be able to learn from its mistakes as quickly as
-- possible … have them face off."
--
--   lineup_faceoff_weeks   one row per account, league and finished week
--     user_id       the account the row belongs to
--     league_id     that season's Sleeper league id
--     season        the league's season
--     week          1 to 17
--     roster_id     the account's team in the league
--     league_name   the league's name when the week was read
--     kind          'live'  = the model was saved before every kickoff
--                   'retro' = the model's line was made after the week, with
--                             who played known (the weeks before it went live)
--     version       the result's layout (lib/projections/faceoff.ts
--                   FACEOFF_VERSION); an older row is rebuilt
--     settled       false = read within 60 hours of the week's last kickoff:
--                   read once more later, so stat corrections land
--     result        the face-off (lib/projections/faceoff.ts FaceoffResult):
--                     slots  starting slots faced off (QB/RB/WR/TE + flexes)
--                     m, c   the model's and the consensus's lineup: real
--                            points, what the side expected, the player ids
--                     u      what the owner started in those slots
--                     best   the most the roster could have scored
--                     d      each slot the sides filled differently: both
--                            players, their real points, and the model's line,
--                            chance to play and the consensus's number for
--                            each when the call was made
--                     who    id -> [name, position]
--     computed_at   when the week was read
--
-- Written by POST /api/projections/faceoff (lib/server/faceoffWeeks.ts)
-- through the caller's own session, like the lineups-set weeks (migration
-- 126). Rows are the account's own (RLS).
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, policies created only when
-- missing, explicit grants, ledger row. No DROP, DELETE or TRUNCATE.
--
-- Quick look:
--   SELECT kind, count(*) AS league_weeks,
--          count(*) FILTER (WHERE (result->'m'->>'pts')::numeric > (result->'c'->>'pts')::numeric) AS model_won,
--          count(*) FILTER (WHERE (result->'m'->>'pts')::numeric < (result->'c'->>'pts')::numeric) AS consensus_won
--   FROM public.lineup_faceoff_weeks GROUP BY kind;
-- ============================================================

CREATE TABLE IF NOT EXISTS public.lineup_faceoff_weeks (
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  league_id   text        NOT NULL,
  season      integer     NOT NULL,
  week        integer     NOT NULL CHECK (week >= 1 AND week <= 18),
  roster_id   integer     NOT NULL,
  league_name text        NOT NULL DEFAULT '',
  kind        text        NOT NULL,
  version     integer     NOT NULL DEFAULT 1,
  settled     boolean     NOT NULL DEFAULT false,
  result      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, league_id, week)
);

CREATE INDEX IF NOT EXISTS lineup_faceoff_weeks_season_idx ON public.lineup_faceoff_weeks (user_id, season, week);

COMMENT ON TABLE public.lineup_faceoff_weeks IS
  'The start / sit face-off, per account, league and finished week: the model''s best lineup against the consensus''s from the same roster, scored with the real points, and every slot they filled differently. Written by POST /api/projections/faceoff (lib/server/faceoffWeeks.ts); read by Projections → Face-off (follow-up F2).';

ALTER TABLE public.lineup_faceoff_weeks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'lineup_faceoff_weeks' AND policyname = 'lineup_faceoff_weeks_self'
  ) THEN
    CREATE POLICY "lineup_faceoff_weeks_self" ON public.lineup_faceoff_weeks
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants, Oct 30 2026).
REVOKE ALL ON public.lineup_faceoff_weeks FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lineup_faceoff_weeks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lineup_faceoff_weeks TO service_role;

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
    VALUES ('132_lineup_faceoff_weeks', 'lineup_faceoff_weeks (the start / sit face-off per league-week: the model''s lineup against the consensus''s, real points; follow-up F2)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
