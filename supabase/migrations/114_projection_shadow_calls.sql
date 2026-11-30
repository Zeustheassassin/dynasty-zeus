-- ============================================================
-- DynastyZeus — Migration 114
-- Run in the Supabase SQL editor after migration 113. Until it runs, the
-- Projections Hub hides the CB shadow control (with a "migration 114 not
-- applied" note) and the projection-model cron saves no shadow lines; the
-- rest of the model runs as before.
-- ============================================================
-- Stage 7 of the 2026-11-29 prediction-model plan: defense by alignment, and
-- the CB shadow as the user's weekly call (PFF's tier has no corner-vs-
-- receiver rows, so who follows whom can't be read from data).
--
--   projection_shadow_calls  one row per receiver per week: the corner
--                            (PFF player id + name, his team) the user says
--                            follows him. Read by the projection-model cron,
--                            which projects the receiver's game a second
--                            time with the corner's coverage numbers in
--                            place of his defense's outside / slot tilts.
--                            A week's calls only touch that week (the
--                            overrides answer O1: gone after the week).
--                            Clearing a call in the hub deletes its row; the
--                            saves made while it stood keep their line with
--                            it (projection_model_rows.calls).
--   projection_model_rows.calls  the line WITH the user's calls, on the rows
--                            a call changed ({shadow: {cornerId, name}, fpts,
--                            stats}); `stats` stays the model's own line, so
--                            the report card grades the model without the
--                            user's calls ("model + your calls" is graded on
--                            its own, stage 11).
--
-- Shared: signed-in users read every call (the model is site-wide); each
-- user writes only rows they created. The cron reads with service_role.
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, ADD COLUMN IF NOT
-- EXISTS, policies only when missing, explicit GRANTs, ledger row. No DROP,
-- DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.projection_shadow_calls (
  season            integer     NOT NULL,
  week              integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  receiver_gsis     text        NOT NULL,                -- nflverse id (projection_model_rows.gsis_id)
  receiver_sleeper_id text,
  receiver_name     text,
  offense           text,                                -- the receiver's team
  defense           text        NOT NULL,                -- the corner's team
  corner_pff_id     integer     NOT NULL,                -- nfl_pff_player_games.pff_player_id
  corner_name       text,
  created_by        uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, week, receiver_gsis)
);
CREATE INDEX IF NOT EXISTS projection_shadow_calls_week_idx ON public.projection_shadow_calls (season, week);

ALTER TABLE public.projection_model_rows ADD COLUMN IF NOT EXISTS calls jsonb;

COMMENT ON TABLE public.projection_shadow_calls IS 'The user''s weekly CB shadow calls: which corner follows which receiver (migration 114).';
COMMENT ON COLUMN public.projection_model_rows.calls IS 'The line with the user''s calls (a CB shadow), on rows a call changed; stats stays the model''s own (migration 114).';

ALTER TABLE public.projection_shadow_calls ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_shadow_calls' AND policyname = 'projection_shadow_calls_read') THEN
    CREATE POLICY projection_shadow_calls_read ON public.projection_shadow_calls FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_shadow_calls' AND policyname = 'projection_shadow_calls_insert_own') THEN
    CREATE POLICY projection_shadow_calls_insert_own ON public.projection_shadow_calls FOR INSERT WITH CHECK (auth.uid() = created_by);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_shadow_calls' AND policyname = 'projection_shadow_calls_update_own') THEN
    CREATE POLICY projection_shadow_calls_update_own ON public.projection_shadow_calls FOR UPDATE USING (auth.uid() = created_by) WITH CHECK (auth.uid() = created_by);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_shadow_calls' AND policyname = 'projection_shadow_calls_delete_own') THEN
    CREATE POLICY projection_shadow_calls_delete_own ON public.projection_shadow_calls FOR DELETE USING (auth.uid() = created_by);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.projection_shadow_calls TO authenticated;
GRANT ALL ON public.projection_shadow_calls TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('114_projection_shadow_calls', 'projection_shadow_calls (the user''s weekly CB shadow calls) + projection_model_rows.calls (the line with them; prediction model stage 7)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
