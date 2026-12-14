-- ============================================================
-- 143: the team each stored NFL draft pick started with (D8d of the
-- 2026-12-13 depth chart picks plan)
-- ============================================================
-- CollegeFootballData lists a draft's picks by number and the team that made
-- them. A Depth Charts draft add tied to a pick names the pick by its round
-- and the team it started with, so after the draft the app needs that team to
-- know which rookie was taken at the user's pick. Filled when the draft is
-- stored (lib/draftPickOriginals.ts: the final order from the season's games
-- and Wikipedia's pick trades). NULL = not told (a compensatory pick, a pick
-- stored before this column, a trade no source lists): the add is then paired
-- by its round, as before.
--
-- Purely additive: ADD COLUMN IF NOT EXISTS, nullable, no default rewrite.
-- The table's grants and policies (migration 090) cover the new column.
-- No DROP, DELETE or TRUNCATE.
-- ============================================================

ALTER TABLE public.cfd_draft_picks ADD COLUMN IF NOT EXISTS original_team_id integer;

COMMENT ON COLUMN public.cfd_draft_picks.original_team_id IS
  'The team the pick started with (ESPN id, as nfl_team_id): the final draft order and Wikipedia''s pick trades; NULL = not told (migration 143).';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('143_cfd_draft_pick_original', 'cfd_draft_picks.original_team_id: the team each pick started with, so a draft add tied to a pick finds its rookie (D8d)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
