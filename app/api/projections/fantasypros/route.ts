import { NextRequest, NextResponse } from 'next/server';
import { FANTASYPROS_BASE_URL, FANTASYPROS_REVALIDATE_S } from '../../../../lib/constants';
import { checkRateLimit } from '../../../../lib/rateLimit';
import { parseFantasyProsPage } from '../../../../lib/projections/sourceRows';

const POSITIONS = ['qb', 'rb', 'wr', 'te'] as const;

/** FantasyPros' week (or season) projections for one position page, as {name, position, fpts}.
 *  Since FantasyPros' redesign (noticed 2026-11-29) the page carries its table as JSON and shows
 *  anonymous visitors only the top 10 per position; the old <tr class="mpb-player-…"> rows are
 *  gone, so the previous parser found nothing. parseFantasyProsPage reads the JSON. */
function parseFPProjections(html: string, position: string): Array<{ name: string; position: string; fpts: number }> {
  return parseFantasyProsPage(html, position).flatMap((row) =>
    row.fpts != null && row.fpts > 0 ? [{ name: row.name, position: row.position, fpts: row.fpts }] : []
  );
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const rl = await checkRateLimit(req, 20, 60_000, 'fantasypros');
  if (!rl.allowed) return rl.response;

  const { searchParams } = new URL(req.url);
  // week=draft → full-season projections; week=1-18 → specific week
  const rawWeek = searchParams.get('week') ?? 'draft';
  // Validate: only "draft" or an integer 1–18 are valid
  const weekNum = rawWeek === 'draft' ? null : parseInt(rawWeek, 10);
  if (rawWeek !== 'draft' && (isNaN(weekNum!) || weekNum! < 1 || weekNum! > 18)) {
    return NextResponse.json([]);
  }
  const week = rawWeek;
  // ?bypass=1: client wants post-inactives data — skip the 1h server cache
  // (same pattern as the Sleeper rosters proxy; rate limit above bounds upstream load).
  const fresh = searchParams.get('bypass') === '1';

  const allProjections: Array<{ name: string; position: string; fpts: number }> = [];

  await Promise.all(
    POSITIONS.map(async (pos) => {
      try {
        // PPR scoring for all positions. TE premium (extra 0.5/rec) is applied
        // in the client after combining sources, using the rec stat from Sleeper.
        const url = `${FANTASYPROS_BASE_URL}/nfl/projections/${pos}.php?week=${week}&scoring=PPR`;
        const res = await fetch(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: 'https://www.fantasypros.com/',
          },
          // Cache for 1 hour server-side — projections don't change minute-to-minute
          ...(fresh ? { cache: 'no-store' as const } : { next: { revalidate: FANTASYPROS_REVALIDATE_S } }),
        });

        if (!res.ok) return;
        const html = await res.text();
        allProjections.push(...parseFPProjections(html, pos));
      } catch {
        // silently skip; caller handles partial results
      }
    })
  );

  return NextResponse.json(allProjections);
}
