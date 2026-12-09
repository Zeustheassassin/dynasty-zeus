-- ============================================================
-- DynastyZeus — Migration 136
-- Run in the Supabase SQL editor after migration 135, BEFORE the code that
-- uses it deploys: a QB's board saves his trait grades to
-- prospects.qb_traits, and his AE Score reads them.
-- ============================================================
-- prospects.qb_traits: a quarterback's seven overall trait grades (the user,
-- 2026-12-09): toughness, arm_elasticity, creation_capacity,
-- pocket_management, arm_strength, decision_making, processing. Each is a
-- whole number 1 (Weak) to 7 (Gold); a missing key = not graded yet. One set
-- per prospect, not per game. lib/scouting/qbTraits.ts turns them into AE
-- Score points. Example: {"arm_strength": 6, "processing": 5}.
--
-- Not the old per-game scouting_games.trait_grades (removed from the app
-- 2026-11-09, data kept and unread): these are new, overall grades.
--
-- Purely additive: ADD COLUMN IF NOT EXISTS (nullable, no default), a shape
-- CHECK (an object or null) added only when missing, ledger row. The
-- existing grants and owner-only RLS on prospects cover the new column. No
-- DROP, DELETE or TRUNCATE.
-- ============================================================

ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS qb_traits jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'prospects_qb_traits_object'
      AND conrelid = 'public.prospects'::regclass
  ) THEN
    ALTER TABLE public.prospects
      ADD CONSTRAINT prospects_qb_traits_object
      CHECK (qb_traits IS NULL OR jsonb_typeof(qb_traits) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN public.prospects.qb_traits IS
  'A QB''s overall trait grades, 1 (Weak) to 7 (Gold) per trait (toughness, arm_elasticity, creation_capacity, pocket_management, arm_strength, decision_making, processing); a missing key = not graded. They move his AE Score (lib/scouting/qbTraits.ts). Entered on his board''s Chart Game tab.';

-- PostgREST picks up the new column.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('136_prospect_qb_traits', 'prospects.qb_traits (a QB''s seven overall trait grades, 1-7; they move his AE Score)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
