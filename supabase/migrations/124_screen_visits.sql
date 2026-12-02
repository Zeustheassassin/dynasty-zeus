-- ============================================================
-- DynastyZeus — Migration 124
-- Run in the Supabase SQL editor after migration 123. Nothing in the app
-- waits on it: until it runs, the app tries to count a screen once, gets
-- "not found" back, and stops trying for the rest of the visit.
-- ============================================================
-- Stage R1 of the 2026-12-02 site revamp plan (the user's U-1: the visit
-- counter is good, "can always revisit if things are still unvisited").
--
--   screen_visits   one row per account and screen ("trade/finder",
--                   "leagues/standings", "home"): a screen and its tab, as
--                   the address bar names them (lib/siteNav.ts)
--     opens           every time the screen was opened and stayed open a
--                     second or more
--     visits          visits it was opened in (a visit = one browser tab's
--                     session, ended by 30 minutes without use)
--     first_opened_at, last_opened_at
--
-- Written only through bump_screen_visit(screen, new_visit), which adds one
-- to the caller's own row (auth.uid(); security invoker, so the row policy
-- below still applies). Read by the Settings & Upkeep page later (R17).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.screen_visits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  screen text NOT NULL CHECK (char_length(screen) BETWEEN 1 AND 80),
  opens integer NOT NULL DEFAULT 0,
  visits integer NOT NULL DEFAULT 0,
  first_opened_at timestamptz NOT NULL DEFAULT now(),
  last_opened_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, screen)
);

COMMENT ON TABLE public.screen_visits IS
  'How often each screen of the app is opened, per account (site revamp R1; app/hooks/useScreenVisits.ts)';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.screen_visits TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.screen_visits TO service_role;

ALTER TABLE public.screen_visits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage their own screen visits" ON public.screen_visits;
CREATE POLICY "Users manage their own screen visits"
  ON public.screen_visits
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.bump_screen_visit(p_screen text, p_new_visit boolean)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  INSERT INTO public.screen_visits (user_id, screen, opens, visits)
  VALUES (auth.uid(), p_screen, 1, CASE WHEN p_new_visit THEN 1 ELSE 0 END)
  ON CONFLICT (user_id, screen) DO UPDATE
    SET opens = public.screen_visits.opens + 1,
        visits = public.screen_visits.visits + CASE WHEN p_new_visit THEN 1 ELSE 0 END,
        last_opened_at = now();
$$;

REVOKE ALL ON FUNCTION public.bump_screen_visit(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bump_screen_visit(text, boolean) TO authenticated;

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('124_screen_visits', 'screen_visits table + bump_screen_visit(): how often each screen is opened, per account (site revamp R1)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
