import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit } from '../../../../lib/rateLimit';
import { loadEspnInjuries } from '../../../../lib/server/espnInjuries';

// ESPN's public NFL injury report, trimmed to skill positions (lib/server/espnInjuries.ts, shared with the Sunday
// lineup-holes push). A failed fetch serves the last good copy rather than nothing.

export async function GET(req: NextRequest): Promise<NextResponse> {
  const rl = await checkRateLimit(req, 20, 60_000, 'espn-injuries');
  if (!rl.allowed) return rl.response;
  const { players } = await loadEspnInjuries();
  return NextResponse.json({ players });
}
