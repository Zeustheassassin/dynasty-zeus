-- ============================================================
-- DynastyZeus — Migration 128
-- Run in the Supabase SQL editor after migration 127, AFTER the stage R11
-- code is live (the push deploys in about three minutes).
--
-- Order: until this has run the new code reads the paid years from the old
-- columns exactly as before and shows them read-only (nothing can be ticked),
-- so nothing can be lost by waiting. Run before the code is live and any paid
-- box ticked in the old screen between the two would not be carried: run it
-- again (it only adds what is missing) and it is.
-- ============================================================
-- Stage R11 of the 2026-12-02 site revamp plan (Management money).
--
--   league_payments       who has paid dues, one row per account, league,
--                         season and owner. Replaces the paid_2026 …
--                         paid_2033 columns on league_management (the
--                         account's own dues) and commissioner_payments (each
--                         owner's, in a league the account runs).
--     chain_id   the league's lasting id (league_chain, migration 125), so a
--                payment follows the league through every Sleeper renewal
--     season     the season the dues are for
--     owner_id   the payer's Sleeper user id, or 'me' for the account's own
--                dues (in every league, including one the account runs)
--     paid       true = paid. A row is kept when a box is unticked.
--
--   league_money          one row per account and league: the payout rules
--     payout_rules   [{ id, kind, place?, label?, amount }]
--                    kind: place (1 = champion) / points / record / other
--     payout_notes   anything the rules above can't say
--
--   league_season_money   one row per account, league and season
--     winnings   what the account won that season (typed; null = not entered)
--     payouts    { "<rule id>": { "to": "<owner's Sleeper id>", "sent": true } }
--                in a league the account runs: who each payout went to and
--                whether it has been sent
--
-- The copy at the bottom fills league_payments from the old columns. It
-- reads only: the old columns and tables are left exactly as they are (the
-- app stops reading them once this table exists; they are dropped in R18,
-- after an export). Checked read-only on 2026-12-03: 37 league rows with 61
-- paid seasons and 69 owner rows with 127, every league row but one (a league
-- left) in league_chain, and the account's own row in each league it runs
-- agreeing with its league row.
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, policies created only when
-- missing, explicit grants, INSERT … ON CONFLICT DO NOTHING, ledger row.
-- No DROP, DELETE, UPDATE or TRUNCATE. Safe to run twice.
--
-- Quick look afterwards:
--   SELECT (owner_id = 'me') AS mine, season, count(*) FROM public.league_payments
--   WHERE paid GROUP BY 1, 2 ORDER BY 1, 2;
-- A dry run of the copy on 2026-12-03 gave 178 rows (61 + 127 less the 10 of
-- the account's own rows in the leagues it runs, which fold into 'me'):
--   mine  2026 36 · 2027 23 · 2028 1 · 2029 1
--   other 2026 63 · 2027 49 · 2028 5
-- ============================================================

CREATE TABLE IF NOT EXISTS public.league_payments (
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chain_id   text        NOT NULL,
  season     integer     NOT NULL CHECK (season >= 2017 AND season <= 2100),
  owner_id   text        NOT NULL,
  paid       boolean     NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chain_id, season, owner_id)
);

COMMENT ON TABLE public.league_payments IS
  'League dues paid, per account, league (chain id), season and owner; owner_id ''me'' is the account''s own dues. Replaces the paid_<year> columns of league_management and commissioner_payments (site revamp R11). Read and written by hooks/useManagementState.ts.';

CREATE TABLE IF NOT EXISTS public.league_money (
  user_id      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chain_id     text        NOT NULL,
  payout_rules jsonb       NOT NULL DEFAULT '[]'::jsonb,
  payout_notes text        NOT NULL DEFAULT '',
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chain_id)
);

COMMENT ON TABLE public.league_money IS
  'A league''s payout rules, per account and league (chain id): what each finish pays, plus free notes (site revamp R11).';

CREATE TABLE IF NOT EXISTS public.league_season_money (
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chain_id   text        NOT NULL,
  season     integer     NOT NULL CHECK (season >= 2017 AND season <= 2100),
  winnings   numeric(10,2),
  payouts    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chain_id, season)
);

COMMENT ON TABLE public.league_season_money IS
  'One league-season''s money, per account: what the account won (typed) and, in a league it runs, who each payout went to and whether it was sent (site revamp R11).';

ALTER TABLE public.league_payments     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_money        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_season_money ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['league_payments', 'league_money', 'league_season_money'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_self'
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)',
        t || '_self', t
      );
    END IF;
  END LOOP;
END $$;

-- Explicit grants (Supabase removes implicit default grants, Oct 30 2026).
REVOKE ALL ON public.league_payments, public.league_money, public.league_season_money FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.league_payments, public.league_money, public.league_season_money TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.league_payments, public.league_money, public.league_season_money TO service_role;

-- ── Copy the paid years out of the old columns ───────────────
-- Only paid seasons are copied (an unpaid season is simply no row). A league
-- row's chain id comes from league_chain; a row for a league that table has
-- never met (a league left before the chain existed) keeps its own league id,
-- which the app reads as that league.

-- The account's own dues: league_management.paid_<year> → owner 'me'.
INSERT INTO public.league_payments (user_id, chain_id, season, owner_id, paid, updated_at)
SELECT m.user_id, COALESCE(c.chain_id, m.league_id), y.season, 'me', true, m.updated_at
FROM public.league_management m
LEFT JOIN public.league_chain c ON c.league_id = m.league_id
CROSS JOIN LATERAL (VALUES
  (2026, m.paid_2026), (2027, m.paid_2027), (2028, m.paid_2028), (2029, m.paid_2029),
  (2030, m.paid_2030), (2031, m.paid_2031), (2032, m.paid_2032), (2033, m.paid_2033)
) AS y(season, paid)
WHERE y.paid
ON CONFLICT (user_id, chain_id, season, owner_id) DO NOTHING;

-- Each owner's dues in a league the account runs: commissioner_payments.paid_<year>.
-- The account's own row there (its linked Sleeper id) is the same fact as its
-- league row above, so it folds into 'me'.
INSERT INTO public.league_payments (user_id, chain_id, season, owner_id, paid, updated_at)
SELECT p.user_id, COALESCE(c.chain_id, p.league_id), y.season,
       CASE WHEN l.sleeper_user_id IS NOT NULL AND p.owner_id = l.sleeper_user_id THEN 'me' ELSE p.owner_id END,
       true, p.updated_at
FROM public.commissioner_payments p
LEFT JOIN public.league_chain c ON c.league_id = p.league_id
LEFT JOIN public.user_sleeper_links l ON l.user_id = p.user_id
CROSS JOIN LATERAL (VALUES
  (2026, p.paid_2026), (2027, p.paid_2027), (2028, p.paid_2028), (2029, p.paid_2029),
  (2030, p.paid_2030), (2031, p.paid_2031), (2032, p.paid_2032), (2033, p.paid_2033)
) AS y(season, paid)
WHERE y.paid
ON CONFLICT (user_id, chain_id, season, owner_id) DO NOTHING;

-- PostgREST picks up the new tables.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('128_league_money', 'league_payments (dues paid, in place of the paid_<year> columns), league_money (payout rules), league_season_money (winnings, payouts sent); site revamp R11')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
