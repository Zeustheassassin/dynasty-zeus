-- ============================================================
-- DynastyZeus — Migration 119
-- Run in the Supabase SQL editor after migration 118. Until it runs, the
-- Projections Hub's Reception Perception import says the table isn't there
-- and saves nothing; nothing else changes.
-- ============================================================
-- Stage 14 of the 2026-11-29 prediction-model plan: the user's Reception
-- Perception exports (seven "Full History" CSVs, NFL wide receivers, one row
-- per player-season, 2014 on; lib/projections/receptionPerception.ts reads
-- them). The files are a paid subscription's data, so the rows live here and
-- never in the repo (the GitHub repo is public).
--
--   reception_perception_seasons  one row per player-season
--     player_key   the name's key (lower case, no punctuation or Jr / III,
--                  the short first name): one player keeps one key through
--                  the files' spelling changes
--     partial      "*" in the files: a partial season (few charted snaps)
--     copied       tables that repeat one of his earlier seasons exactly (a
--                  copied row in the files): {table: that season}; fits and
--                  percentiles leave those tables out
--     gsis_id / sleeper_id  the player, matched by name at import (null for
--                  players the app's id table no longer holds: it keeps this
--                  season's and last season's rosters)
--     role         X / Z / Slot (and a second role, "X / Slot") read from the
--                  alignment numbers at import
--     data         every number as the files give it (percentages 0–100):
--                  {routes, routePct, routeSuccess, coverage, alignment,
--                  target, contested, tackle}
--   A re-import upserts on (player_key, season): new seasons are added,
--   changed rows overwritten, and a row no longer in the files is kept.
--
-- Owner-only: each user reads and writes only the rows they imported (paid
-- data, not shared the way the model's own output is). The crons read with
-- service_role.
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, policies only when
-- missing, explicit GRANTs, ledger row. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.reception_perception_seasons (
  created_by  uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  player_key  text        NOT NULL,
  season      integer     NOT NULL CHECK (season BETWEEN 2000 AND 2100),
  player_name text        NOT NULL,
  partial     boolean     NOT NULL DEFAULT false,
  copied      jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- {table: the earlier season it repeats}
  source_url  text,                                      -- the profile link, when the files carry one
  gsis_id     text,                                      -- nflverse id (nfl_player_ids.gsis_id)
  sleeper_id  text,
  role        text,                                      -- 'X' / 'Z' / 'Slot' / 'X / Slot' …
  data        jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- the seven tables' numbers
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (created_by, player_key, season)
);
CREATE INDEX IF NOT EXISTS reception_perception_seasons_sleeper_idx ON public.reception_perception_seasons (sleeper_id) WHERE sleeper_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reception_perception_seasons_gsis_idx ON public.reception_perception_seasons (gsis_id) WHERE gsis_id IS NOT NULL;

COMMENT ON TABLE public.reception_perception_seasons IS 'The user''s Reception Perception exports: one row per NFL wide receiver season, owner-only (migration 119).';

ALTER TABLE public.reception_perception_seasons ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reception_perception_seasons' AND policyname = 'reception_perception_seasons_read_own') THEN
    CREATE POLICY reception_perception_seasons_read_own ON public.reception_perception_seasons FOR SELECT USING (auth.uid() = created_by);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reception_perception_seasons' AND policyname = 'reception_perception_seasons_insert_own') THEN
    CREATE POLICY reception_perception_seasons_insert_own ON public.reception_perception_seasons FOR INSERT WITH CHECK (auth.uid() = created_by);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reception_perception_seasons' AND policyname = 'reception_perception_seasons_update_own') THEN
    CREATE POLICY reception_perception_seasons_update_own ON public.reception_perception_seasons FOR UPDATE USING (auth.uid() = created_by) WITH CHECK (auth.uid() = created_by);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.reception_perception_seasons TO authenticated;
GRANT ALL ON public.reception_perception_seasons TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('119_reception_perception', 'reception_perception_seasons: the user''s Reception Perception exports, one row per NFL wide receiver season, owner-only (prediction model stage 14)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
