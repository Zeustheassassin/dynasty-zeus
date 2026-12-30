-- ============================================================
-- DynastyZeus — Migration 147
-- Run in the Supabase SQL editor after migration 146, and BEFORE the code
-- that reads it is deployed: the RB board saves these three columns with
-- every carry, so without them a carry would fail to save.
-- ============================================================
-- A carry's line in the play-by-play (the user, 2026-12-30: "YPC vs Zone.
-- YPC vs Man. YPC Inside Runs. YPC Outside Runs ... And then percentile
-- ranges for all of them").
--
-- Until now the play-by-play only set a carry's marks (Success, Run Stuff,
-- 3rd/4th down, Short yardage) and the line itself was thrown away, so the
-- app knew a run succeeded but not what it gained. Three columns keep it:
--
--   down      1–4, the down the carry was run on
--   distance  yards to go (to the goal line when it is goal to go)
--   yards     what the run gained AS IT WAS RUN: a run called back by a
--             penalty counts for what it gained, as the user charts it
--
-- NULL on every play that isn't a carry, and on a carry with no line (charted
-- without the play-by-play, or in a game whose order couldn't be trusted).
-- Yards per carry reads only the carries that have their yards.
--
-- The saved yards to go is also what tells "run on short yardage" (3 or fewer
-- to go) apart from the Short yardage TAG, which from 2026-12-30 is off on a
-- run that gained 4 or more (lib/scouting/rbCarry.ts).
--
-- Additive: three nullable columns, no default, no backfill here. The old
-- carries are filled from ESPN in a separate, reviewed step. No DROP, DELETE
-- or TRUNCATE.
-- ============================================================

ALTER TABLE public.rb_plays
  ADD COLUMN IF NOT EXISTS down     smallint,
  ADD COLUMN IF NOT EXISTS distance smallint,
  ADD COLUMN IF NOT EXISTS yards    smallint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rb_plays_down_check') THEN
    ALTER TABLE public.rb_plays ADD CONSTRAINT rb_plays_down_check CHECK (down IS NULL OR down BETWEEN 1 AND 4);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rb_plays_distance_check') THEN
    ALTER TABLE public.rb_plays ADD CONSTRAINT rb_plays_distance_check CHECK (distance IS NULL OR distance BETWEEN 0 AND 99);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rb_plays_yards_check') THEN
    ALTER TABLE public.rb_plays ADD CONSTRAINT rb_plays_yards_check CHECK (yards IS NULL OR yards BETWEEN -99 AND 100);
  END IF;
END $$;

COMMENT ON COLUMN public.rb_plays.down IS
  'The down a carry was run on, from the play-by-play (migration 147). NULL = not a carry, or no line.';
COMMENT ON COLUMN public.rb_plays.distance IS
  'Yards to go on a carry, from the play-by-play (migration 147). 3 or fewer = run on short yardage. NULL = not a carry, or no line.';
COMMENT ON COLUMN public.rb_plays.yards IS
  'What a carry gained as it was run, from the play-by-play or typed by the user (migration 147): a run called back by a penalty counts for what it gained. NULL = not known.';

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('147_rb_carry_line', 'rb_plays.down / distance / yards: a carry''s line in the play-by-play, for yards per carry and the short-yardage situation')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
