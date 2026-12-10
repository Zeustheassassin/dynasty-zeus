import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { SLEEPER_BASE_URL, SLEEPER_DRAFT_TRADED_PICKS_REVALIDATE_S } from '@/lib/constants';
import { SLEEPER_ID_RE } from '@/lib/apiHelpers';
import { proxySleeper } from '@/lib/server/sleeperProxy';

// A draft's own traded picks (startup draft plan S1, 2026-12-09): a startup's trades during the draft live here, not in
// the league's traded picks once the league also has a rookie draft that season.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ draftId: string }> }
): Promise<NextResponse> {
  return proxySleeper({
    req,
    logNamespace: 'api/sleeper/draft/traded-picks',
    revalidate: SLEEPER_DRAFT_TRADED_PICKS_REVALIDATE_S,
    supportsBypass: true,
    resolve: async () => {
      const { draftId } = await ctx.params;
      if (!SLEEPER_ID_RE.test(draftId)) {
        return NextResponse.json({ error: 'Invalid draftId' }, { status: 400 });
      }
      return { upstream: `${SLEEPER_BASE_URL}/draft/${draftId}/traded_picks`, logFields: { draftId } };
    },
  });
}
