-- ============================================================
-- DynastyZeus — Migration 116
-- Run in the Supabase SQL editor after migration 115. Until it runs, the
-- projection-model cron still projects with the availability model (who
-- suits up, lines mixed over who might sit) but saves the rows without each
-- player's chance to play, and the Projections Hub shows no "plays %" chip;
-- everything else runs as before.
-- ============================================================
-- Stage 9 of the 2026-11-29 prediction-model plan: availability.
--
--   projection_model_rows.p_play        his chance to play this game (the
--                                       availability model before the
--                                       inactives; after them, inactive = not
--                                       saved, active = the fitted active
--                                       rate). The row's stats / fpts are his
--                                       line given he plays; expected points =
--                                       fpts × p_play.
--   projection_model_rows.availability  what the chance read: {p, usage,
--                                       report, practice, injury, missed,
--                                       post} (usage = × his target / carry
--                                       share when he plays: his first game
--                                       back, playing through a tag; post =
--                                       read after the inactives were out).
--
-- Same access as the rest of projection_model_rows (migration 113): signed-in
-- users read, service_role writes. New columns on an existing table: the
-- table's grants and RLS policies already cover them.
-- Purely additive: ADD COLUMN IF NOT EXISTS, ledger row. No DROP, DELETE or
-- TRUNCATE.
-- ============================================================

ALTER TABLE public.projection_model_rows ADD COLUMN IF NOT EXISTS p_play real;
ALTER TABLE public.projection_model_rows ADD COLUMN IF NOT EXISTS availability jsonb;

COMMENT ON COLUMN public.projection_model_rows.p_play IS 'Chance he plays (availability model, stage 9); stats / fpts are his line given he plays (migration 116).';
COMMENT ON COLUMN public.projection_model_rows.availability IS 'What p_play read: {p, usage, report, practice, injury, missed, post} (migration 116).';

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('116_projection_availability', 'projection_model_rows.p_play + availability (each player''s chance to play and what it read; prediction model stage 9)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
