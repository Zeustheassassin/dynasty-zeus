-- ============================================================
-- DynastyZeus — Migration 118
-- Run in the Supabase SQL editor after migration 117. Until it runs, the
-- Projections Hub shows a "migration 118 not applied" note where the calls
-- would be, and the projection-model cron reads the missing table as "no
-- calls" (its run inputs say so); the model's own lines, the CB shadow calls
-- (migration 114) and everything else run as before.
-- ============================================================
-- Stage 11 of the 2026-11-29 prediction-model plan: the user's calls on
-- players (overrides with badges and expiry; lib/projections/playerCalls.ts).
--
--   projection_player_calls  one row per player per week: the user's call
--                            for that week, read by the projection-model
--                            cron, which projects the games it touches a
--                            second time and saves that line apart from the
--                            model's own (projection_model_rows.calls,
--                            migration 114): "model + your calls" is graded
--                            on its own.
--     play          'plays' (suits up for sure, back in the lineup even if
--                   the model ruled him out; a QB who plays is the starter)
--                   or 'sits' (out); null = the model's own chance
--     role_of_gsis  he takes over this teammate's role (the teammate's
--                   shares, snaps, routes and alignment, his own per-touch
--                   numbers); role_of_name for the badge
--     usage         × his target / carry / TD shares (0.5 / 0.75 / 1.25 /
--                   1.5 from the hub), teammates absorbing the rest
--     note          the user's own words (why), shown with the badge
--   Expiry (the user's O1 / O4 answers): a row touches its week only; a
--   call saved "through week N" is a row per week, each cleared on its own.
--   Rows stay after the week (the saved lines say which calls applied; the
--   rows are what the hub shows for past weeks).
--
-- Shared: signed-in users read every call (the model is site-wide); each
-- user writes only rows they created. The cron reads with service_role.
-- Plain text columns (no CHECK) so later call kinds need no constraint
-- change; the code reads only the values above.
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, policies only when
-- missing, explicit GRANTs, ledger row. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.projection_player_calls (
  season            integer     NOT NULL,
  week              integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  player_gsis       text        NOT NULL,                -- nflverse id (projection_model_rows.gsis_id)
  player_sleeper_id text,
  player_name       text,
  team              text,
  position          text,
  play              text,                                -- 'plays' / 'sits' / null
  role_of_gsis      text,                                -- he takes over this teammate's role
  role_of_name      text,
  usage             real,                                -- × his shares
  note              text,
  created_by        uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, week, player_gsis)
);
CREATE INDEX IF NOT EXISTS projection_player_calls_week_idx ON public.projection_player_calls (season, week);
CREATE INDEX IF NOT EXISTS projection_player_calls_sleeper_idx ON public.projection_player_calls (player_sleeper_id, season) WHERE player_sleeper_id IS NOT NULL;

COMMENT ON TABLE public.projection_player_calls IS 'The user''s weekly calls on players for the projection model: plays / sits, a teammate''s role, more / less work (migration 118).';

ALTER TABLE public.projection_player_calls ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_player_calls' AND policyname = 'projection_player_calls_read') THEN
    CREATE POLICY projection_player_calls_read ON public.projection_player_calls FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_player_calls' AND policyname = 'projection_player_calls_insert_own') THEN
    CREATE POLICY projection_player_calls_insert_own ON public.projection_player_calls FOR INSERT WITH CHECK (auth.uid() = created_by);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_player_calls' AND policyname = 'projection_player_calls_update_own') THEN
    CREATE POLICY projection_player_calls_update_own ON public.projection_player_calls FOR UPDATE USING (auth.uid() = created_by) WITH CHECK (auth.uid() = created_by);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_player_calls' AND policyname = 'projection_player_calls_delete_own') THEN
    CREATE POLICY projection_player_calls_delete_own ON public.projection_player_calls FOR DELETE USING (auth.uid() = created_by);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.projection_player_calls TO authenticated;
GRANT ALL ON public.projection_player_calls TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('118_projection_player_calls', 'projection_player_calls: the user''s weekly calls on players (plays / sits, a teammate''s role, more / less work) for the projection model; the line with them is saved apart (prediction model stage 11)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
