-- ============================================================
-- DynastyZeus — Migration 148
-- Run in the Supabase SQL editor after migration 147, and BEFORE the code
-- that reads it is deployed: the QB board saves these two columns with
-- every play, so without them a play would fail to save.
-- ============================================================
-- A throw's line in the play-by-play (the user, 2026-12-30: "I think saving
-- Air Yards and Yards after the catch could be a nice touch").
--
-- The play-by-play sets a throw's depth row (under 10 air yards Short, 10–19
-- Mid, 20+ Deep) from the line of scrimmage and the scorer's catch / throw
-- spot, and then the yards themselves were thrown away. Two columns keep them:
--
--   air_yards          line of scrimmage to where the ball was caught or
--                      thrown. Negative = caught behind the line. A throw
--                      into the end zone is saved as the yards to the goal
--                      line, the least it travelled (the scorer gives no
--                      depth inside the end zone).
--   yards_after_catch  on a completion: what the play gained, less the air
--                      yards.
--
-- NULL on every play that isn't a throw, on a throw whose play-by-play gives
-- no spot (ESPN's own wording, most 2025 games), on one charted without the
-- play-by-play, and on one whose depth row the user set against the scorer's
-- spot. No score reads either column.
--
-- Additive: two nullable columns, no default, no backfill here. The old
-- throws are filled from ESPN in a separate, reviewed step. No DROP, DELETE
-- or TRUNCATE.
-- ============================================================

ALTER TABLE public.qb_plays
  ADD COLUMN IF NOT EXISTS air_yards         smallint,
  ADD COLUMN IF NOT EXISTS yards_after_catch smallint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qb_plays_air_yards_check') THEN
    ALTER TABLE public.qb_plays ADD CONSTRAINT qb_plays_air_yards_check CHECK (air_yards IS NULL OR air_yards BETWEEN -30 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qb_plays_yards_after_catch_check') THEN
    ALTER TABLE public.qb_plays ADD CONSTRAINT qb_plays_yards_after_catch_check CHECK (yards_after_catch IS NULL OR yards_after_catch BETWEEN -99 AND 130);
  END IF;
END $$;

COMMENT ON COLUMN public.qb_plays.air_yards IS
  'Line of scrimmage to where a throw was caught or thrown, from the play-by-play (migration 148). An end-zone throw = yards to the goal line. NULL = not a throw, or no spot.';
COMMENT ON COLUMN public.qb_plays.yards_after_catch IS
  'On a completion: yards gained less air_yards, from the play-by-play (migration 148). NULL = not a completion, or no spot.';

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('148_qb_throw_line', 'qb_plays.air_yards / yards_after_catch: a throw''s line in the play-by-play')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
