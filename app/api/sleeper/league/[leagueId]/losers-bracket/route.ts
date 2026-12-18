import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { SLEEPER_BASE_URL, SLEEPER_LEAGUE_INFO_REVALIDATE_S } from '@/lib/constants';
import { SLEEPER_ID_RE } from '@/lib/apiHelpers';
import { proxySleeper } from '@/lib/server/sleeperProxy';

// A league's losers bracket (the toilet bowl), in the winners bracket's shape. Read only for the leagues where it
// counts (AppSettings.losersBracketLeagues): whether the user's lineup still matters in a playoff week
// (lib/helpers/playoffBracket.ts playoffLineupWeek, 2026-12-18). It changes only
// as playoff weeks finish, so an hour's cache is plenty.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
): Promise<NextResponse> {
  return proxySleeper({
    req,
    logNamespace: 'api/sleeper/league/losers-bracket',
    revalidate: SLEEPER_LEAGUE_INFO_REVALIDATE_S,
    supportsBypass: true,
    resolve: async () => {
      const { leagueId } = await ctx.params;
      if (!SLEEPER_ID_RE.test(leagueId)) {
        return NextResponse.json({ error: 'Invalid leagueId' }, { status: 400 });
      }
      return { upstream: `${SLEEPER_BASE_URL}/league/${leagueId}/losers_bracket`, logFields: { leagueId } };
    },
  });
}
