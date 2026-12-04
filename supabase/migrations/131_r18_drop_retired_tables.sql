-- ============================================================
-- Migration 131: drop what the site revamp retired (stage R18)
-- ============================================================
-- DESTRUCTIVE, and approved as such: the revamp plan's last stage drops the
-- tables whose screens were retired in R3 and R11, once nothing reads them.
-- Run it in the Supabase SQL editor AFTER the R18 code is live (the R18 code
-- no longer reads any of this; the code before it still read
-- commissioner_payments and rookie_board_overrides, and would only log a
-- failed read if this ran first).
--
-- What goes:
--   notes, league_notes, player_notes   the note screens (R3)
--   watchlists                          the watchlist (R3)
--   owner_tendencies                    the Draft Scout modal's table; no writer since May 2026 (R3)
--   personal_rankings                   Personal rankings (retired 2026-12-02, Finder rework stage 29)
--   player_nfl_draft_info               the old Draft Hub's NFL-draft editor (draft board sync stage 3, 2026-10-09)
--   rookie_board_overrides              added rookies / name edits from before the Rookie Big Board read Scouting
--   league_player_tags                  the CORE / WANT_TO_TRADE tags (the stances in finder_temp_blocks replaced them)
--   commissioner_payments               per-owner paid years, replaced by league_payments (migration 128)
--   league_management.paid_<year>       the account's own paid years, replaced by league_payments (migration 128)
--
-- Proven before writing this (2026-12-03, read-only against production):
--   * no view, foreign key, function, trigger or publication depends on any of them (the two updated_at triggers
--     on notes and watchlists go with their tables);
--   * no code in app/, components/, hooks/, lib/ or scripts/ names them in a query;
--   * rows: notes 1, league_notes 3, player_notes 0, watchlists 0, owner_tendencies 280, personal_rankings 1,
--     player_nfl_draft_info 1, rookie_board_overrides 1, league_player_tags 535, commissioner_payments 69,
--     league_management 37 (its rows stay; only the paid columns go);
--   * of the 188 paid marks in the old columns, 177 are in league_payments, 10 are the account's own row in a
--     league it runs (kept under the owner id "me", which is marked paid), and 1 belongs to a league the account
--     left (not in league_chain).
-- Exported first, structure and rows, to
--   Documents\DynastyZeus Backups\dz-r18-retired-tables-2026-12-03.sql
-- (pg_dump --inserts of the eleven tables, league_management included), beside that day's full weekly dump.
--
-- All or nothing: one transaction, and it stops before dropping anything if league_payments is missing or an old
-- paid mark has no row in it.

BEGIN;

DO $$
DECLARE
  missing integer;
BEGIN
  IF to_regclass('public.league_payments') IS NULL THEN
    RAISE EXCEPTION 'league_payments is missing: run migration 128 first. Nothing was dropped.';
  END IF;

  -- Every paid mark still in the old columns must have a row in league_payments (paid or since unticked), unless
  -- it is the account's own row in commissioner_payments (kept under "me") or a league outside league_chain.
  IF to_regclass('public.commissioner_payments') IS NOT NULL THEN
    WITH old_marks AS (
      SELECT m.user_id, m.league_id::text AS league_id, 'me'::text AS owner_id, substr(k.key, 6)::int AS season
        FROM public.league_management m, jsonb_each(to_jsonb(m)) k
       WHERE k.key ~ '^paid_[0-9]{4}$' AND k.value = 'true'::jsonb
      UNION ALL
      SELECT c.user_id, c.league_id::text, c.owner_id::text, substr(k.key, 6)::int
        FROM public.commissioner_payments c, jsonb_each(to_jsonb(c)) k
       WHERE k.key ~ '^paid_[0-9]{4}$' AND k.value = 'true'::jsonb
         AND NOT EXISTS (SELECT 1 FROM public.user_sleeper_links u
                          WHERE u.user_id = c.user_id AND u.sleeper_user_id::text = c.owner_id::text)
    )
    SELECT count(*) INTO missing
      FROM old_marks o
      JOIN public.league_chain lc ON lc.league_id = o.league_id
     WHERE NOT EXISTS (SELECT 1 FROM public.league_payments p
                        WHERE p.user_id = o.user_id AND p.chain_id = lc.chain_id
                          AND p.season = o.season AND p.owner_id = o.owner_id);
    IF missing > 0 THEN
      RAISE EXCEPTION '% paid mark(s) in the old columns have no row in league_payments. Nothing was dropped.', missing;
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS
  public.notes,
  public.league_notes,
  public.player_notes,
  public.watchlists,
  public.owner_tendencies,
  public.personal_rankings,
  public.player_nfl_draft_info,
  public.rookie_board_overrides,
  public.league_player_tags,
  public.commissioner_payments;

-- paid_2034 to paid_2037 (migration 036) never reached production; IF EXISTS covers a database that has them.
ALTER TABLE public.league_management
  DROP COLUMN IF EXISTS paid_2026,
  DROP COLUMN IF EXISTS paid_2027,
  DROP COLUMN IF EXISTS paid_2028,
  DROP COLUMN IF EXISTS paid_2029,
  DROP COLUMN IF EXISTS paid_2030,
  DROP COLUMN IF EXISTS paid_2031,
  DROP COLUMN IF EXISTS paid_2032,
  DROP COLUMN IF EXISTS paid_2033,
  DROP COLUMN IF EXISTS paid_2034,
  DROP COLUMN IF EXISTS paid_2035,
  DROP COLUMN IF EXISTS paid_2036,
  DROP COLUMN IF EXISTS paid_2037;

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('131_r18_drop_retired_tables', 'Dropped the tables the site revamp retired (notes, league_notes, player_notes, watchlists, owner_tendencies, personal_rankings, player_nfl_draft_info, rookie_board_overrides, league_player_tags, commissioner_payments) and league_management.paid_<year>; exported first to dz-r18-retired-tables-2026-12-03.sql; site revamp R18')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;

COMMIT;

-- PostgREST forgets the dropped tables and columns.
NOTIFY pgrst, 'reload schema';
