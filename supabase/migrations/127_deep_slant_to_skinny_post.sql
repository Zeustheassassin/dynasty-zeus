-- ============================================================
-- DynastyZeus — Migration 127
-- Run in the Supabase SQL editor after migration 126, right before the code
-- that uses it deploys, and don't log a Deep Slant between the two: once the
-- code is live the boards no longer offer Slant · Deep Slant, and once this
-- runs the old board's Deep Slant no longer saves. Every other play saves as
-- before.
-- ============================================================
-- The user, 2026-12-03: "for all positions take the Deep Slant option and
-- merge it with the Short Post option under the Post bucket. Change the name
-- from Short 0-9 to Skinny Post." (lib/scouting/routeVariants.ts)
--
-- Post's Short keeps its key, short (charted plays use it); only its button
-- now reads Skinny Post. Deep Slant leaves Slant, and every Deep Slant
-- charted so far becomes a Post · Skinny Post:
--
-- 1. Nothing to add to route_variant_options: Post · Short is already a
--    row (074).
-- 2. The charted Deep Slants move: route_plays, te_plays and qb_plays get
--    route_type 'post' and route_variant 'short'; rb_plays gets route_detail
--    'post' and route_variant 'short' (its bucket, rb_plays.route_type,
--    stays big_boy_route: Slant and Post both map there,
--    lib/scouting/rbRouteTree.ts). Counted 2026-12-03: 36 WR plays, 14 TE,
--    0 QB, 1 RB. Nothing else on a play changes. The route grades and the
--    scouting views read the route bucket, so these plays now count with
--    Post, not Slant (plain views: nothing to refresh).
-- 3. Slant · Deep Slant leaves the list: the ONE delete here, one list row,
--    no play data, the same guarded form as 095. It only runs once no play
--    on any table still uses the pair (the foreign keys would refuse it
--    anyway). Skip this statement if you'd rather keep the row: nothing
--    breaks, but the sub-route test in the repo then fails until it is run.
--
-- No DROP or TRUNCATE. Re-runnable: the UPDATEs and the DELETE match
-- nothing a second time.
-- ============================================================

-- ── 2. The charted Deep Slants become Post · Skinny Post ─────
UPDATE public.route_plays SET route_type   = 'post', route_variant = 'short' WHERE route_type   = 'slant' AND route_variant = 'deep_slant';
UPDATE public.te_plays    SET route_type   = 'post', route_variant = 'short' WHERE route_type   = 'slant' AND route_variant = 'deep_slant';
UPDATE public.qb_plays    SET route_type   = 'post', route_variant = 'short' WHERE route_type   = 'slant' AND route_variant = 'deep_slant';
UPDATE public.rb_plays    SET route_detail = 'post', route_variant = 'short' WHERE route_detail = 'slant' AND route_variant = 'deep_slant';

-- ── 3. The old pair leaves the list, once nothing uses it ────
DELETE FROM public.route_variant_options
WHERE route_type = 'slant' AND route_variant = 'deep_slant'
  AND NOT EXISTS (SELECT 1 FROM public.route_plays p WHERE p.route_type   = 'slant' AND p.route_variant = 'deep_slant')
  AND NOT EXISTS (SELECT 1 FROM public.te_plays    p WHERE p.route_type   = 'slant' AND p.route_variant = 'deep_slant')
  AND NOT EXISTS (SELECT 1 FROM public.qb_plays    p WHERE p.route_type   = 'slant' AND p.route_variant = 'deep_slant')
  AND NOT EXISTS (SELECT 1 FROM public.rb_plays    p WHERE p.route_detail = 'slant' AND p.route_variant = 'deep_slant');

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('127_deep_slant_to_skinny_post', 'Deep Slant merged into Post · Short (now labelled Skinny Post): charted Slant · Deep Slant plays moved to Post · short (route_plays / te_plays / qb_plays route_type + route_variant, rb_plays route_detail + route_variant), Slant · Deep Slant removed from route_variant_options (user request 2026-12-03)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
