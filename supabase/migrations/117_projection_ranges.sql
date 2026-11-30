-- ============================================================
-- DynastyZeus — Migration 117
-- Run in the Supabase SQL editor after migration 116. Until it runs, the
-- projection-model cron still simulates every game and adds the yardage-bonus
-- chances to each stat line, but saves the rows without their range; the
-- Projections Hub computes ranges in the browser either way (from the saved
-- stat lines), so nothing on screen waits for it. The saved range is what
-- the model said before the games: the report card grades it.
-- ============================================================
-- Stage 10 of the 2026-11-29 prediction-model plan: ranges + correlation.
--
--   projection_model_rows.range  {mean, p20, p50, p80, spikeLine, spike,
--                                dudLine, dud} in DEFAULT_SCORING points,
--                                given he plays: bust line (20th
--                                percentile), median, boom line (80th); the
--                                chance of a spike (spikeLine or more: 1.5×
--                                his projection, at least 15 points) and of
--                                a dud (under dudLine: half his projection;
--                                both null for a player projected under 8),
--                                from the per-game simulation
--                                (lib/projections/gameSim.ts).
--
-- Same access as the rest of projection_model_rows (migration 113): signed-in
-- users read, service_role writes. A new column on an existing table: the
-- table's grants and RLS policies already cover it.
-- Purely additive: ADD COLUMN IF NOT EXISTS, ledger row. No DROP, DELETE or
-- TRUNCATE.
-- ============================================================

ALTER TABLE public.projection_model_rows ADD COLUMN IF NOT EXISTS range jsonb;

COMMENT ON COLUMN public.projection_model_rows.range IS 'Simulated range given he plays, DEFAULT_SCORING: {mean, p20, p50, p80, spikeLine, spike, dudLine, dud} (stage 10, migration 117).';

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('117_projection_ranges', 'projection_model_rows.range (bust / median / boom lines, spike and dud odds from the per-game simulation; prediction model stage 10)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
