-- ============================================================
-- DynastyZeus — Migration 134
-- Run in the Supabase SQL editor right before the code that uses it deploys,
-- and don't log a Short Dig between the two: once this runs, the old board's
-- Dig · Short no longer saves, and until it runs, the new board's
-- Slant · Square In doesn't save. Every other play saves as before.
-- ============================================================
-- The user, 2026-12-06: "change the name of a short dig to a Square In and
-- move it under the Slant category" (lib/scouting/routeVariants.ts), on
-- every board. (Same day, Curl's Short now reads Smoke: a label only, its
-- key stays short, nothing here.)
--
-- 1. Slant · Square In (key square_in) joins route_variant_options (074).
-- 2. Every Short Dig charted so far becomes a Slant · Square In:
--    route_plays, te_plays and qb_plays get route_type 'slant' and
--    route_variant 'square_in'; rb_plays gets route_detail 'slant' and
--    route_variant 'square_in' (its bucket, rb_plays.route_type, stays
--    big_boy_route: Dig and Slant both map there, lib/scouting/rbRouteTree.ts).
--    Counted 2026-12-06: 28 WR plays, 11 TE, 2 QB, 2 RB. Nothing else on a
--    play changes. The route grades and the scouting views read the route
--    bucket, so these plays now count with Slant, not Dig (plain views:
--    nothing to refresh).
-- 3. Dig · Short leaves the list: the ONE delete here, one list row, no play
--    data, the same guarded form as 095 and 127. It only runs once no play on
--    any table still uses the pair (the foreign keys would refuse it anyway).
--    Skip this statement if you'd rather keep the row: nothing breaks, but
--    the sub-route test in the repo then fails until it is run.
--
-- No DROP or TRUNCATE. Re-runnable: ON CONFLICT, and the UPDATEs and the
-- DELETE match nothing a second time.
-- ============================================================

-- ── 1. The new pair ──────────────────────────────────────────
INSERT INTO public.route_variant_options (route_type, route_variant) VALUES
  ('slant', 'square_in')
ON CONFLICT (route_type, route_variant) DO NOTHING;

-- ── 2. The charted Short Digs become Slant · Square In ──────
UPDATE public.route_plays SET route_type   = 'slant', route_variant = 'square_in' WHERE route_type   = 'dig' AND route_variant = 'short';
UPDATE public.te_plays    SET route_type   = 'slant', route_variant = 'square_in' WHERE route_type   = 'dig' AND route_variant = 'short';
UPDATE public.qb_plays    SET route_type   = 'slant', route_variant = 'square_in' WHERE route_type   = 'dig' AND route_variant = 'short';
UPDATE public.rb_plays    SET route_detail = 'slant', route_variant = 'square_in' WHERE route_detail = 'dig' AND route_variant = 'short';

-- ── 3. The old pair leaves the list, once nothing uses it ────
DELETE FROM public.route_variant_options
WHERE route_type = 'dig' AND route_variant = 'short'
  AND NOT EXISTS (SELECT 1 FROM public.route_plays p WHERE p.route_type   = 'dig' AND p.route_variant = 'short')
  AND NOT EXISTS (SELECT 1 FROM public.te_plays    p WHERE p.route_type   = 'dig' AND p.route_variant = 'short')
  AND NOT EXISTS (SELECT 1 FROM public.qb_plays    p WHERE p.route_type   = 'dig' AND p.route_variant = 'short')
  AND NOT EXISTS (SELECT 1 FROM public.rb_plays    p WHERE p.route_detail = 'dig' AND p.route_variant = 'short');

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('134_short_dig_to_square_in', 'Short Dig becomes Slant · Square In: Slant · square_in added to route_variant_options, charted Dig · short plays moved to Slant · square_in (route_plays / te_plays / qb_plays route_type + route_variant, rb_plays route_detail + route_variant), Dig · short removed from the list (user request 2026-12-06)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
