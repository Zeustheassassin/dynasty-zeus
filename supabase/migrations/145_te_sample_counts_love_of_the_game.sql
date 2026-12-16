-- ============================================================
-- DynastyZeus — Migration 145
-- Run in the Supabase SQL editor after migration 144. The code reads the
-- view with or without this change: until it's applied, a TE's Fully Charted
-- and Chart Next counts leave his Love of the Game routes out (the Big Board
-- dot, read from the plays, already counts them).
-- ============================================================
-- The user, 2026-12-16: the Love of the Game change "should not have made a
-- prospect go from a full sample to a almost full sample". Migration 144 took
-- Love of the Game out of prospect_sample_counts.te_rated_routes along with
-- the graded TE reads; but that column is a sample count (the Big Board's
-- full sample, Fully Charted, Chart Next), and a Love of the Game route is on
-- his route count. So te_rated_routes goes back to every route with Got Open
-- set (as migration 107 had it; a Love of the Game route is always set, to
-- No). The TE coverage stats and TE-SAER still leave it out.
--
-- Purely additive: CREATE OR REPLACE VIEW with the same columns in the same
-- order, so the view keeps its grants; it stays security_invoker over the
-- owner-only RLS on the play tables. No table change. No DROP, DELETE or
-- TRUNCATE.
-- ============================================================

CREATE OR REPLACE VIEW public.prospect_sample_counts
WITH (security_invoker = on) AS
WITH qb AS (
         SELECT sg.prospect_id,
            count(*)::integer AS n
           FROM scouting_games sg
             JOIN qb_plays qp ON qp.game_id = sg.id
          WHERE qp.play_type <> 'run'::text AND qp.accuracy IS NOT NULL AND qp.accuracy <> 'tipped_ball'::text AND sg.count_in_sample
          GROUP BY sg.prospect_id
        ), rb AS (
         SELECT sg.prospect_id,
            count(*)::integer AS n
           FROM scouting_games sg
             JOIN rb_plays rp ON rp.game_id = sg.id
          WHERE (rp.run_type = ANY (ARRAY['outside_zone'::text, 'inside_zone'::text, 'outside_man_gap'::text, 'inside_man_gap'::text])) AND rp.success IS NOT NULL AND sg.count_in_sample
          GROUP BY sg.prospect_id
        ), te AS (
         SELECT sg.prospect_id,
            count(*)::integer AS n
           FROM scouting_games sg
             JOIN te_plays tp ON tp.game_id = sg.id
          WHERE tp.play_type = 'route_run'::text AND tp.was_open IS NOT NULL AND sg.count_in_sample
          GROUP BY sg.prospect_id
        )
 SELECT p.id AS prospect_id,
    COALESCE(qb.n, 0) AS qb_graded_throws,
    COALESCE(rb.n, 0) AS rb_known_runs,
    COALESCE(te.n, 0) AS te_rated_routes
   FROM prospects p
     LEFT JOIN qb ON qb.prospect_id = p.id
     LEFT JOIN rb ON rb.prospect_id = p.id
     LEFT JOIN te ON te.prospect_id = p.id
  WHERE qb.n IS NOT NULL OR rb.n IS NOT NULL OR te.n IS NOT NULL;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('145_te_sample_counts_love_of_the_game', 'prospect_sample_counts.te_rated_routes counts Love of the Game routes again: a sample count, like the route count')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
