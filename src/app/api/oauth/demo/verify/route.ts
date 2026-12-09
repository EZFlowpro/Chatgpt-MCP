import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { McpDemoTrialError, verifyMcpDemoCode } from '@/lib/mcp/demo-trial';
import { isTrustedBrowserOrigin } from '@/lib/mcp/config';
import { validAuthorizationId } from '@/lib/mcp/oauth-next';
import { setMcpOAuthCookies } from '@/lib/mcp/oauth-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' } as const;

const Body = z.object({
  authorization_id: z.string().refine(validAuthorizationId),
  email: z.string().email().max(254).transform((value) => value.trim().toLowerCase()),
  // Supabase issues the emailed one-time code and its configured length can be
  // six or eight digits; accept the full range so the emailed code always fits.
  code: z.string().trim().regex(/^\d{6,8}$/),
});

export async function POST(request: NextRequest) {
  if (!isTrustedBrowserOrigin(request)) {
    return NextResponse.json({ error: 'Untrusted request origin.' }, {
      status: 403,
      headers: NO_STORE_HEADERS,
    });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Enter the verification code from your email.' }, {
      status: 400,
      headers: NO_STORE_HEADERS,
    });
  }

  try {
    const verified = await verifyMcpDemoCode(parsed.data.email, parsed.data.code);
    const response = NextResponse.json({
      ok: true,
      mode: 'demo',
      expires_at: verified.expiresAt,
    }, {
      headers: NO_STORE_HEADERS,
    });
    setMcpOAuthCookies(response, verified.session);
    return response;
  } catch (error) {
    const known = error instanceof McpDemoTrialError;
    return NextResponse.json({
      error: known ? error.message : 'Could not verify the demo code.',
      code: known ? error.code : 'DEMO_VERIFY_FAILED',
    }, {
      status: known ? error.status : 500,
      headers: NO_STORE_HEADERS,
    });
  }
}
