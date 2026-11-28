import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { SLEEPER_BASE_URL, SLEEPER_USER_DRAFTS_REVALIDATE_S } from '@/lib/constants';
import { SLEEPER_ID_RE } from '@/lib/apiHelpers';
import { proxySleeper } from '@/lib/server/sleeperProxy';

const SEASON_RE = /^[0-9]{4}$/;

// Every draft a user is in for one season, in one call: status, last pick time and settings for
// each. The Draft Hub's All My Drafts tab (stage 5 of the 2026-11-27 positional value plan) reads
// it every 2 minutes instead of asking every league for its drafts.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ userId: string; season: string }> }
): Promise<NextResponse> {
  return proxySleeper({
    req,
    logNamespace: 'api/sleeper/user-drafts',
    revalidate: SLEEPER_USER_DRAFTS_REVALIDATE_S,
    supportsBypass: true,
    resolve: async () => {
      const { userId, season } = await ctx.params;
      if (!SLEEPER_ID_RE.test(userId)) {
        return NextResponse.json({ error: 'Invalid userId' }, { status: 400 });
      }
      if (!SEASON_RE.test(season)) {
        return NextResponse.json({ error: 'Invalid season' }, { status: 400 });
      }
      return { upstream: `${SLEEPER_BASE_URL}/user/${userId}/drafts/nfl/${season}`, logFields: { userId, season } };
    },
  });
}
