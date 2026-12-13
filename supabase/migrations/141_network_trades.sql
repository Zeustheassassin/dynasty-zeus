-- ============================================================
-- DynastyZeus — Migration 141
-- Run in the Supabase SQL editor after migration 140. The code that uses it
-- can deploy first: until this runs the network-trades cron stops at its first
-- read (500, "network_leagues read failed", nothing written, no Sleeper
-- call) and the player card's "Trades in other leagues" says
-- they aren't being kept yet.
-- ============================================================
-- Trades in other leagues (stage W10 of the 2026-12-12 competitor sweep):
-- real trades of a player in dynasty leagues the user isn't in, read by the
-- app from Sleeper's public API (lib/helpers/networkTrades.ts,
-- lib/server/networkTrades.ts, app/api/cron/network-trades).
--
-- 1. network_leagues: the leagues read. A fixed sample of the leaguemates'
--    dynasty superflex / 2QB leagues (no IDP), found again once a week.
--    in_sample = read on the next runs (a league that leaves the sample keeps
--    its row and its trades, and is no longer read); legs_read = the season's
--    transaction legs read through; the league's format (teams, SF or 2QB,
--    PPR, TE premium). No league name, no owner.
--
-- 2. network_trades: each completed trade once (Sleeper's transaction id),
--    its sides (roster number → players, picks by season / round / original
--    roster, FAAB got), every player id in it (GIN index: the card's read is
--    player_ids @> {id}), when it went through, and its league's format.
--    ~25,000 rows a season at ~0.5 KB.
--
-- Access: the cron writes with the service role. Signed-in users read
-- network_trades (public Sleeper data, no names); network_leagues is
-- server-only. No anon access. No DELETE for anyone but the service role's
-- own grant (none given: rows are never removed by the app).
--
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, policies created only
-- when missing, explicit grants, ledger row. No DROP, DELETE or TRUNCATE.
--
-- Quick look:
--   SELECT in_sample, count(*), sum((legs_read > 0)::int) FROM public.network_leagues GROUP BY in_sample;
--   SELECT season, count(*), max(completed_at), pg_size_pretty(sum(pg_column_size(sides)))
--   FROM public.network_trades GROUP BY season;
-- ============================================================

-- ── 1. The leagues read ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.network_leagues (
  league_id     text        PRIMARY KEY,
  season        text        NOT NULL CHECK (season ~ '^[0-9]{4}$'),
  teams         smallint    NOT NULL,
  qb            text        NOT NULL CHECK (qb IN ('SF', '2QB')),
  ppr           numeric     NOT NULL DEFAULT 1,
  tep           numeric     NOT NULL DEFAULT 0,
  in_sample     boolean     NOT NULL DEFAULT true,
  legs_read     smallint    NOT NULL DEFAULT 0,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  read_at       timestamptz
);

CREATE INDEX IF NOT EXISTS network_leagues_in_sample_idx ON public.network_leagues (in_sample) WHERE in_sample;

COMMENT ON TABLE public.network_leagues IS
  'Leagues read for Trades in other leagues (migration 141): a fixed sample of the leaguemates'' dynasty SF / 2QB leagues. Server-only — app/api/cron/network-trades.';

-- ── 2. The trades ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.network_trades (
  transaction_id text        PRIMARY KEY,
  league_id      text        NOT NULL,
  season         text        NOT NULL CHECK (season ~ '^[0-9]{4}$'),
  completed_at   timestamptz NOT NULL,
  player_ids     text[]      NOT NULL,
  sides          jsonb       NOT NULL CHECK (jsonb_typeof(sides) = 'array'),
  teams          smallint    NOT NULL,
  qb             text        NOT NULL CHECK (qb IN ('SF', '2QB')),
  ppr            numeric     NOT NULL DEFAULT 1,
  tep            numeric     NOT NULL DEFAULT 0,
  saved_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS network_trades_player_ids_idx ON public.network_trades USING gin (player_ids);
CREATE INDEX IF NOT EXISTS network_trades_completed_at_idx ON public.network_trades (completed_at DESC);

COMMENT ON TABLE public.network_trades IS
  'Completed trades in leagues the users are not in (migration 141): sides only (roster number → players, picks, FAAB) and the league''s format; no names. Written by app/api/cron/network-trades; read on the player card.';
COMMENT ON COLUMN public.network_trades.sides IS
  '[{ roster, players: [sleeper ids], picks: [{ season, round, from }], faab }] — what each team GOT.';

-- ── 3. Access ────────────────────────────────────────────────
ALTER TABLE public.network_leagues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.network_trades  ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'network_leagues' AND policyname = 'network_leagues_service') THEN
    CREATE POLICY network_leagues_service ON public.network_leagues FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'network_trades' AND policyname = 'network_trades_service') THEN
    CREATE POLICY network_trades_service ON public.network_trades FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'network_trades' AND policyname = 'network_trades_read') THEN
    CREATE POLICY network_trades_read ON public.network_trades FOR SELECT TO authenticated USING (true);
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants on new objects).
-- The revokes undo any default privileges the project still hands new tables.
REVOKE ALL ON public.network_leagues FROM anon, authenticated;
REVOKE ALL ON public.network_trades  FROM anon, authenticated;
GRANT SELECT ON public.network_trades TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.network_leagues TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.network_trades  TO service_role;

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
    VALUES ('141_network_trades', 'network_leagues + network_trades (Trades in other leagues, competitor sweep W10)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
