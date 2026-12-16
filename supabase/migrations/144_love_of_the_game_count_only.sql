-- ============================================================
-- DynastyZeus — Migration 144
-- Run in the Supabase SQL editor after migration 143. The code reads the
-- views with or without this change: until it's applied, WR Love of the Game
-- routes still sit in the view-side rates, cells and scores (the boards and
-- the TE / RB numbers, read from the plays, already leave them out).
-- ============================================================
-- The user, 2026-12-16: Love of the Game "is just a route on the guy's Route
-- count that doesn't effect anything ... it won't effect his zone man press
-- or double coverage success rates, won't effect the charts etc ... the same
-- as if i marked No Route Run for everything except the Route Count."
--
-- So a route whose sub-route is love_of_the_game (route_plays / te_plays
-- .route_variant) is read as No Route Run everywhere but the route count:
--   kept      prospect_route_stats.total_routes, prospect_game_route_counts
--             .routes, prospect_game_route_stats.routes, prospect_te_stats
--             .total_routes (and snaps, alignment shares: a No Route Run play
--             is a snap on the field too)
--   left out  open / success rate, target rate (over graded routes), the
--             route tree, every coverage split (man / zone / press / double),
--             alignment open rates, the route cells and tag cells behind
--             WR SAE / cSAE, the league baselines, TE coverage stats and
--             TE rated routes (prospect_sample_counts)
-- prospect_route_stats gets one new column on the end, graded_routes (routes
-- minus Love of the Game), which success_rate and target_rate now divide by.
-- lib/scouting/routeVariants.ts COUNT_ONLY_SUB_ROUTES is the same rule in
-- the app. QB throws aren't touched.
--
-- Checked read-only against the live data 2026-12-16 (each new body run as a
-- plain SELECT next to the view): route counts unchanged (WR 15,528 in the
-- sample, TE 1,244); graded WR routes 15,386 (the 142 Love of the Game
-- routes, 30 WRs); route cells and tag cells each 142 fewer; League Nine
-- baseline 3,350 → 3,208; TE coverage 1,244 → 1,230.
--
-- Purely additive: CREATE OR REPLACE VIEW with the same columns in the same
-- order (prospect_route_stats adds graded_routes at the end), so each view
-- keeps its grants; each stays security_invoker over the owner-only RLS on
-- the play tables. No table change. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE OR REPLACE VIEW public.league_route_baselines
WITH (security_invoker = on) AS
SELECT 'route'::text AS kind,
    route_plays.route_type AS key,
    count(*)::integer AS n,
    count(*) FILTER (WHERE route_plays.was_open)::integer AS open_n
   FROM route_plays
  WHERE route_plays.no_route_run = false AND route_plays.route_variant IS DISTINCT FROM 'love_of_the_game'::text
  GROUP BY route_plays.route_type
UNION ALL
 SELECT 'coverage'::text AS kind,
    route_plays.coverage AS key,
    count(*)::integer AS n,
    count(*) FILTER (WHERE route_plays.was_open)::integer AS open_n
   FROM route_plays
  WHERE route_plays.no_route_run = false AND route_plays.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND (route_plays.coverage = ANY (ARRAY['man'::text, 'zone'::text, 'double'::text, 'press'::text]))
  GROUP BY route_plays.coverage;

CREATE OR REPLACE VIEW public.prospect_route_stats
WITH (security_invoker = on) AS
WITH per_game AS (
         SELECT sg.id AS game_id,
            sg.prospect_id,
            sg.count_in_sample AS counts,
                CASE
                    WHEN sg.summary_targets IS NOT NULL THEN sg.summary_targets
                    ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted)::integer
                END AS tgt,
                CASE
                    WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_catches, 0)
                    ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted AND rp.success = true)::integer
                END AS ctch,
                CASE
                    WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_drops, 0)
                    ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted AND rp.success = false)::integer
                END AS drops,
                CASE
                    WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_contested, 0)
                    ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.contested)::integer
                END AS contested,
                CASE
                    WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_contested_catches, 0)
                    ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.contested AND rp.success = true)::integer
                END AS contested_catches
           FROM scouting_games sg
             LEFT JOIN route_plays rp ON rp.game_id = sg.id
          GROUP BY sg.id, sg.prospect_id, sg.count_in_sample, sg.summary_targets, sg.summary_catches, sg.summary_drops, sg.summary_contested, sg.summary_contested_catches
        ), summary_agg AS (
         SELECT per_game.prospect_id,
            COALESCE(sum(per_game.tgt) FILTER (WHERE per_game.counts), 0::bigint)::integer AS targets,
            COALESCE(sum(per_game.ctch) FILTER (WHERE per_game.counts), 0::bigint)::integer AS catches,
            COALESCE(sum(per_game.drops) FILTER (WHERE per_game.counts), 0::bigint)::integer AS drops,
            COALESCE(sum(per_game.contested) FILTER (WHERE per_game.counts), 0::bigint)::integer AS contested,
            COALESCE(sum(per_game.contested_catches) FILTER (WHERE per_game.counts), 0::bigint)::integer AS contested_catches,
            count(*)::integer AS total_games
           FROM per_game
          GROUP BY per_game.prospect_id
        ), play_agg AS (
         SELECT sg.prospect_id,
            count(rp.id)::integer AS total_snaps,
            count(rp.id) FILTER (WHERE NOT rp.no_route_run)::integer AS total_routes,
            count(rp.id) FILTER (WHERE NOT rp.no_route_run AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text)::integer AS graded_routes,
            COALESCE(sum(rp.yards) FILTER (WHERE NOT rp.no_route_run), 0::bigint)::integer AS total_yards,
            count(rp.id) FILTER (WHERE rp.alignment = 'left'::text)::integer AS n_left,
            count(rp.id) FILTER (WHERE rp.alignment = 'right'::text)::integer AS n_right,
            count(rp.id) FILTER (WHERE rp.alignment = 'slot'::text)::integer AS n_slot,
            count(rp.id) FILTER (WHERE rp.alignment = 'backfield'::text)::integer AS n_backfield,
            count(rp.id) FILTER (WHERE rp.on_line)::integer AS n_on_line,
            count(rp.id) FILTER (WHERE NOT rp.no_route_run AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.was_open)::integer AS open_routes,
            count(rp.id) FILTER (WHERE NOT rp.no_route_run AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND NOT rp.on_line)::integer AS depth_behind_los,
            count(rp.id) FILTER (WHERE NOT rp.no_route_run AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.on_line)::integer AS depth_on_los,
            COALESCE(bool_or(NOT rp.no_route_run AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.was_open), false) OR COALESCE(bool_or(NOT rp.no_route_run AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted AND rp.success IS NOT NULL), false) AS has_charted_open_data
           FROM scouting_games sg
             LEFT JOIN route_plays rp ON rp.game_id = sg.id AND sg.count_in_sample
          GROUP BY sg.prospect_id
        ), route_type_agg AS (
         SELECT sg.prospect_id,
            rp.route_type,
            count(*)::integer AS cnt,
            count(*) FILTER (WHERE rp.was_open)::integer AS open_cnt,
            count(*) FILTER (WHERE rp.targeted)::integer AS tgt_cnt,
            count(*) FILTER (WHERE rp.targeted AND rp.success = true)::integer AS ctch_cnt
           FROM scouting_games sg
             JOIN route_plays rp ON rp.game_id = sg.id
          WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND sg.count_in_sample
          GROUP BY sg.prospect_id, rp.route_type
        ), route_stats_jsonb AS (
         SELECT route_type_agg.prospect_id,
            jsonb_object_agg(route_type_agg.route_type, jsonb_build_object('count', route_type_agg.cnt, 'open', route_type_agg.open_cnt, 'targets', route_type_agg.tgt_cnt, 'catches', route_type_agg.ctch_cnt)) AS route_stats_raw,
            jsonb_object_agg(route_type_agg.route_type, route_type_agg.cnt) AS route_type_counts
           FROM route_type_agg
          GROUP BY route_type_agg.prospect_id
        ), coverage_agg AS (
         SELECT sg.prospect_id,
            rp.coverage,
            count(*)::integer AS cnt,
            count(*) FILTER (WHERE rp.was_open)::integer AS open_cnt,
            count(*) FILTER (WHERE rp.targeted AND rp.success = true)::integer AS ctch_cnt
           FROM scouting_games sg
             JOIN route_plays rp ON rp.game_id = sg.id
          WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND (rp.coverage = ANY (ARRAY['man'::text, 'zone'::text, 'double'::text, 'press'::text])) AND sg.count_in_sample
          GROUP BY sg.prospect_id, rp.coverage
        ), coverage_jsonb AS (
         SELECT coverage_agg.prospect_id,
            jsonb_object_agg(coverage_agg.coverage, jsonb_build_object('count', coverage_agg.cnt, 'open', coverage_agg.open_cnt, 'catches', coverage_agg.ctch_cnt)) AS coverage_stats_raw,
            jsonb_object_agg(coverage_agg.coverage, coverage_agg.cnt) AS coverage_counts
           FROM coverage_agg
          GROUP BY coverage_agg.prospect_id
        ), align_charted AS (
         SELECT sg.prospect_id,
            rp.alignment,
            rp.on_line,
            rp.was_open
           FROM scouting_games sg
             JOIN route_plays rp ON rp.game_id = sg.id
          WHERE sg.summary_targets IS NULL AND rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND sg.count_in_sample
        ), align_agg AS (
         SELECT a.prospect_id,
            count(*) FILTER (WHERE a.alignment = 'slot'::text)::integer AS align_n_slot,
            count(*) FILTER (WHERE a.alignment = 'slot'::text AND a.on_line)::integer AS align_n_slot_on_line,
            count(*) FILTER (WHERE a.alignment = 'slot'::text AND NOT a.on_line)::integer AS align_n_slot_off_line,
            count(*) FILTER (WHERE a.alignment = 'right'::text)::integer AS align_n_right,
            count(*) FILTER (WHERE a.alignment = 'right'::text AND a.on_line)::integer AS align_n_right_on_line,
            count(*) FILTER (WHERE a.alignment = 'right'::text AND NOT a.on_line)::integer AS align_n_right_off_line,
            count(*) FILTER (WHERE a.alignment = 'left'::text)::integer AS align_n_left,
            count(*) FILTER (WHERE a.alignment = 'left'::text AND a.on_line)::integer AS align_n_left_on_line,
            count(*) FILTER (WHERE a.alignment = 'left'::text AND NOT a.on_line)::integer AS align_n_left_off_line,
            count(*) FILTER (WHERE a.alignment = 'backfield'::text)::integer AS align_n_backfield,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'slot'::text) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'slot'::text AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'slot'::text)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_slot,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'slot'::text AND a.on_line) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'slot'::text AND a.on_line AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'slot'::text AND a.on_line)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_slot_on_line,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'slot'::text AND NOT a.on_line) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'slot'::text AND NOT a.on_line AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'slot'::text AND NOT a.on_line)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_slot_off_line,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'right'::text) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'right'::text AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'right'::text)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_right,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'right'::text AND a.on_line) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'right'::text AND a.on_line AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'right'::text AND a.on_line)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_right_on_line,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'right'::text AND NOT a.on_line) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'right'::text AND NOT a.on_line AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'right'::text AND NOT a.on_line)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_right_off_line,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'left'::text) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'left'::text AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'left'::text)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_left,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'left'::text AND a.on_line) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'left'::text AND a.on_line AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'left'::text AND a.on_line)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_left_on_line,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'left'::text AND NOT a.on_line) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'left'::text AND NOT a.on_line AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'left'::text AND NOT a.on_line)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_left_off_line,
                CASE
                    WHEN count(*) FILTER (WHERE a.alignment = 'backfield'::text) > 0 THEN round(100.0 * count(*) FILTER (WHERE a.alignment = 'backfield'::text AND a.was_open)::numeric / count(*) FILTER (WHERE a.alignment = 'backfield'::text)::numeric, 1)
                    ELSE NULL::numeric
                END AS open_pct_backfield
           FROM align_charted a
          GROUP BY a.prospect_id
        )
 SELECT sa.prospect_id,
    sa.total_games,
    COALESCE(pa.total_snaps, 0) AS total_snaps,
    COALESCE(pa.total_routes, 0) AS total_routes,
    COALESCE(pa.total_yards, 0) AS total_yards,
    COALESCE(pa.open_routes, 0) AS open_routes,
    sa.targets,
    sa.catches,
    sa.drops,
    sa.contested,
    sa.contested_catches,
        CASE
            WHEN COALESCE(pa.has_charted_open_data, false) AND COALESCE(pa.graded_routes, 0) > 0 THEN round(100.0 * pa.open_routes::numeric / pa.graded_routes::numeric, 1)
            ELSE NULL::numeric
        END AS success_rate,
        CASE
            WHEN COALESCE(pa.graded_routes, 0) > 0 THEN round(100.0 * sa.targets::numeric / pa.graded_routes::numeric, 1)
            ELSE NULL::numeric
        END AS target_rate,
        CASE
            WHEN sa.catches > 0 THEN round(pa.total_yards::numeric / sa.catches::numeric, 1)
            ELSE NULL::numeric
        END AS avg_ypc,
        CASE
            WHEN COALESCE(pa.total_snaps, 0) > 0 THEN round(100.0 * pa.n_left::numeric / pa.total_snaps::numeric, 1)
            ELSE NULL::numeric
        END AS pct_left,
        CASE
            WHEN COALESCE(pa.total_snaps, 0) > 0 THEN round(100.0 * pa.n_right::numeric / pa.total_snaps::numeric, 1)
            ELSE NULL::numeric
        END AS pct_right,
        CASE
            WHEN COALESCE(pa.total_snaps, 0) > 0 THEN round(100.0 * pa.n_slot::numeric / pa.total_snaps::numeric, 1)
            ELSE NULL::numeric
        END AS pct_slot,
        CASE
            WHEN COALESCE(pa.total_snaps, 0) > 0 THEN round(100.0 * pa.n_backfield::numeric / pa.total_snaps::numeric, 1)
            ELSE NULL::numeric
        END AS pct_backfield,
        CASE
            WHEN COALESCE(pa.total_snaps, 0) > 0 THEN round(100.0 * pa.n_on_line::numeric / pa.total_snaps::numeric, 1)
            ELSE NULL::numeric
        END AS pct_on_line,
    COALESCE(pa.depth_behind_los, 0) AS depth_behind_los,
    COALESCE(pa.depth_on_los, 0) AS depth_on_los,
    COALESCE(pa.has_charted_open_data, false) AS has_charted_open_data,
    COALESCE(rs.route_stats_raw, '{}'::jsonb) AS route_stats_raw,
    COALESCE(rs.route_type_counts, '{}'::jsonb) AS route_type_counts,
    COALESCE(cv.coverage_stats_raw, '{}'::jsonb) AS coverage_stats_raw,
    COALESCE(cv.coverage_counts, '{}'::jsonb) AS coverage_counts,
    COALESCE(ag.align_n_slot, 0) AS align_n_slot,
    COALESCE(ag.align_n_slot_on_line, 0) AS align_n_slot_on_line,
    COALESCE(ag.align_n_slot_off_line, 0) AS align_n_slot_off_line,
    COALESCE(ag.align_n_right, 0) AS align_n_right,
    COALESCE(ag.align_n_right_on_line, 0) AS align_n_right_on_line,
    COALESCE(ag.align_n_right_off_line, 0) AS align_n_right_off_line,
    COALESCE(ag.align_n_left, 0) AS align_n_left,
    COALESCE(ag.align_n_left_on_line, 0) AS align_n_left_on_line,
    COALESCE(ag.align_n_left_off_line, 0) AS align_n_left_off_line,
    COALESCE(ag.align_n_backfield, 0) AS align_n_backfield,
    ag.open_pct_slot,
    ag.open_pct_slot_on_line,
    ag.open_pct_slot_off_line,
    ag.open_pct_right,
    ag.open_pct_right_on_line,
    ag.open_pct_right_off_line,
    ag.open_pct_left,
    ag.open_pct_left_on_line,
    ag.open_pct_left_off_line,
    ag.open_pct_backfield,
    COALESCE(pa.graded_routes, 0) AS graded_routes
   FROM summary_agg sa
     LEFT JOIN play_agg pa ON pa.prospect_id = sa.prospect_id
     LEFT JOIN route_stats_jsonb rs ON rs.prospect_id = sa.prospect_id
     LEFT JOIN coverage_jsonb cv ON cv.prospect_id = sa.prospect_id
     LEFT JOIN align_agg ag ON ag.prospect_id = sa.prospect_id;

CREATE OR REPLACE VIEW public.prospect_route_cells
WITH (security_invoker = on) AS
WITH tagged AS (
         SELECT sg.prospect_id,
            (((((rp.route_type || '|'::text) || rp.coverage) || '|'::text) || rp.alignment) || '|'::text) ||
                CASE
                    WHEN rp.on_line THEN 'on'::text
                    ELSE 'off'::text
                END AS cell,
            rp.was_open
           FROM scouting_games sg
             JOIN route_plays rp ON rp.game_id = sg.id
          WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND sg.count_in_sample
        ), cell_counts AS (
         SELECT tagged.prospect_id,
            tagged.cell,
            count(*)::integer AS n,
            count(*) FILTER (WHERE tagged.was_open)::integer AS open_n
           FROM tagged
          GROUP BY tagged.prospect_id, tagged.cell
        )
 SELECT prospect_id,
    jsonb_object_agg(cell, jsonb_build_array(n, open_n)) AS cells
   FROM cell_counts
  GROUP BY prospect_id;

CREATE OR REPLACE VIEW public.prospect_game_route_cells
WITH (security_invoker = on) AS
WITH tagged AS (
         SELECT sg.prospect_id,
            sg.id AS game_id,
            (((((rp.route_type || '|'::text) || rp.coverage) || '|'::text) || rp.alignment) || '|'::text) ||
                CASE
                    WHEN rp.on_line THEN 'on'::text
                    ELSE 'off'::text
                END AS cell,
            rp.was_open
           FROM scouting_games sg
             JOIN route_plays rp ON rp.game_id = sg.id
          WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text
        ), cell_counts AS (
         SELECT tagged.prospect_id,
            tagged.game_id,
            tagged.cell,
            count(*)::integer AS n,
            count(*) FILTER (WHERE tagged.was_open)::integer AS open_n
           FROM tagged
          GROUP BY tagged.prospect_id, tagged.game_id, tagged.cell
        )
 SELECT prospect_id,
    game_id,
    jsonb_object_agg(cell, jsonb_build_array(n, open_n)) AS cells
   FROM cell_counts
  GROUP BY prospect_id, game_id;

CREATE OR REPLACE VIEW public.prospect_game_route_counts
WITH (security_invoker = on) AS
SELECT sg.id AS game_id,
    sg.prospect_id,
    count(rp.id) FILTER (WHERE rp.no_route_run = false)::integer AS routes,
        CASE
            WHEN sg.summary_targets IS NOT NULL THEN sg.summary_targets
            ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted)::integer
        END AS targets,
        CASE
            WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_catches, 0)
            ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted AND rp.success = true)::integer
        END AS catches,
        CASE
            WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_drops, 0)
            ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted AND rp.success = false)::integer
        END AS drops,
        CASE
            WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_contested, 0)
            ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.contested)::integer
        END AS contested,
        CASE
            WHEN sg.summary_targets IS NOT NULL THEN COALESCE(sg.summary_contested_catches, 0)
            ELSE count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.contested AND rp.success = true)::integer
        END AS contested_catches
   FROM scouting_games sg
     JOIN route_plays rp ON rp.game_id = sg.id
  GROUP BY sg.id, sg.prospect_id, sg.summary_targets, sg.summary_catches, sg.summary_drops, sg.summary_contested, sg.summary_contested_catches;

CREATE OR REPLACE VIEW public.prospect_game_route_stats
WITH (security_invoker = on) AS
WITH per_game AS (
         SELECT sg.id AS game_id,
            sg.prospect_id,
            sg.summary_targets,
            sg.summary_catches,
            count(rp.id) FILTER (WHERE rp.no_route_run = false)::integer AS routes,
            count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted)::integer AS computed_targets,
            count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.targeted AND rp.success)::integer AS computed_catches,
            count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.coverage = 'man'::text)::integer AS man_n,
            count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.coverage = 'man'::text AND rp.was_open)::integer AS man_open_n,
            count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.coverage = 'zone'::text)::integer AS zone_n,
            count(rp.id) FILTER (WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.coverage = 'zone'::text AND rp.was_open)::integer AS zone_open_n
           FROM scouting_games sg
             LEFT JOIN route_plays rp ON rp.game_id = sg.id
          GROUP BY sg.id, sg.prospect_id, sg.summary_targets, sg.summary_catches
        )
 SELECT game_id,
    prospect_id,
    routes,
    COALESCE(summary_targets, computed_targets) AS targets,
    COALESCE(summary_catches, computed_catches) AS catches,
        CASE
            WHEN man_n > 0 THEN round(100.0 * man_open_n::numeric / man_n::numeric)::integer
            ELSE NULL::integer
        END AS man_open_pct,
        CASE
            WHEN zone_n > 0 THEN round(100.0 * zone_open_n::numeric / zone_n::numeric)::integer
            ELSE NULL::integer
        END AS zone_open_pct
   FROM per_game;

CREATE OR REPLACE VIEW public.prospect_game_route_tag_cells
WITH (security_invoker = on) AS
WITH tagged AS (
         SELECT sg.prospect_id,
            sg.id AS game_id,
            (((((((((((((((((((((((rp.route_type || '|'::text) || rp.coverage) || '|'::text) || rp.alignment) || '|'::text) ||
                CASE
                    WHEN rp.on_line THEN 'on'::text
                    ELSE 'off'::text
                END) || '|'::text) ||
                CASE
                    WHEN rp.red_zone THEN '1'::text
                    ELSE '0'::text
                END) || '|'::text) ||
                CASE
                    WHEN rp.third_fourth_down THEN '1'::text
                    ELSE '0'::text
                END) || '|'::text) ||
                CASE
                    WHEN rp.short_yardage THEN '1'::text
                    ELSE '0'::text
                END) || '|'::text) ||
                CASE
                    WHEN rp.garbage_time THEN '1'::text
                    ELSE '0'::text
                END) || '|'::text) || COALESCE(rp.press_release, '-'::text)) || '|'::text) ||
                CASE
                    WHEN rp.broken_tackle_after_catch IS NULL THEN '-'::text
                    WHEN rp.broken_tackle_after_catch THEN '1'::text
                    ELSE '0'::text
                END) || '|'::text) ||
                CASE
                    WHEN rp.double_coverage THEN '1'::text
                    ELSE '0'::text
                END) || '|'::text) ||
                CASE
                    WHEN rp.targeted AND rp.success IS TRUE THEN '1'::text
                    ELSE '0'::text
                END) || '|'::text) || COALESCE(rp.route_variant, '-'::text) AS cell,
            rp.was_open
           FROM scouting_games sg
             JOIN route_plays rp ON rp.game_id = sg.id
          WHERE rp.no_route_run = false AND rp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND rp.red_zone IS NOT NULL
        ), cell_counts AS (
         SELECT tagged.prospect_id,
            tagged.game_id,
            tagged.cell,
            count(*)::integer AS n,
            count(*) FILTER (WHERE tagged.was_open)::integer AS open_n
           FROM tagged
          GROUP BY tagged.prospect_id, tagged.game_id, tagged.cell
        )
 SELECT prospect_id,
    game_id,
    jsonb_object_agg(cell, jsonb_build_array(n, open_n)) AS cells
   FROM cell_counts
  GROUP BY prospect_id, game_id;

CREATE OR REPLACE VIEW public.prospect_te_stats
WITH (security_invoker = on) AS
WITH coverage_agg AS (
         SELECT sg_1.prospect_id,
            tp_1.coverage,
            count(*)::integer AS cnt,
            count(*) FILTER (WHERE tp_1.was_open)::integer AS open_cnt,
            count(*) FILTER (WHERE tp_1.targeted AND tp_1.caught = true)::integer AS ctch_cnt
           FROM scouting_games sg_1
             JOIN te_plays tp_1 ON tp_1.game_id = sg_1.id
          WHERE tp_1.play_type = 'route_run'::text AND tp_1.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND (tp_1.coverage = ANY (ARRAY['man'::text, 'zone'::text, 'press'::text, 'double'::text])) AND sg_1.count_in_sample
          GROUP BY sg_1.prospect_id, tp_1.coverage
        ), coverage_jsonb AS (
         SELECT coverage_agg.prospect_id,
            jsonb_object_agg(coverage_agg.coverage, jsonb_build_object('count', coverage_agg.cnt, 'open', coverage_agg.open_cnt, 'catches', coverage_agg.ctch_cnt)) AS coverage_stats_raw
           FROM coverage_agg
          GROUP BY coverage_agg.prospect_id
        ), block_agg AS (
         SELECT sg_1.prospect_id,
            tp_1.block_type,
            count(*)::integer AS cnt,
            count(*) FILTER (WHERE tp_1.block_success = true)::integer AS success_cnt
           FROM scouting_games sg_1
             JOIN te_plays tp_1 ON tp_1.game_id = sg_1.id
          WHERE (tp_1.play_type = ANY (ARRAY['run_block'::text, 'pass_block'::text])) AND tp_1.block_type IS NOT NULL AND sg_1.count_in_sample
          GROUP BY sg_1.prospect_id, tp_1.block_type
        ), block_jsonb AS (
         SELECT block_agg.prospect_id,
            jsonb_object_agg(block_agg.block_type, jsonb_build_object('count', block_agg.cnt, 'success', block_agg.success_cnt)) AS block_stats_raw
           FROM block_agg
          GROUP BY block_agg.prospect_id
        )
 SELECT sg.prospect_id,
    count(tp.id)::integer AS total_snaps,
    count(DISTINCT sg.id)::integer AS total_games,
    count(tp.id) FILTER (WHERE tp.play_type = 'route_run'::text)::integer AS total_routes,
    COALESCE(cv.coverage_stats_raw, '{}'::jsonb) AS coverage_stats_raw,
    COALESCE(bl.block_stats_raw, '{}'::jsonb) AS block_stats_raw
   FROM scouting_games sg
     LEFT JOIN te_plays tp ON tp.game_id = sg.id AND sg.count_in_sample
     LEFT JOIN coverage_jsonb cv ON cv.prospect_id = sg.prospect_id
     LEFT JOIN block_jsonb bl ON bl.prospect_id = sg.prospect_id
  GROUP BY sg.prospect_id, cv.coverage_stats_raw, bl.block_stats_raw;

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
          WHERE tp.play_type = 'route_run'::text AND tp.route_variant IS DISTINCT FROM 'love_of_the_game'::text AND tp.was_open IS NOT NULL AND sg.count_in_sample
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
    VALUES ('144_love_of_the_game_count_only', 'Love of the Game routes count toward the route count only: left out of every rate, coverage split, route tree, cell and score view; prospect_route_stats.graded_routes added')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
