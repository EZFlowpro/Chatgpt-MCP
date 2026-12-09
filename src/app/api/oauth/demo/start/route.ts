import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  McpDemoTrialError,
  mcpDemoRequestFingerprint,
  requestMcpDemoCode,
} from '@/lib/mcp/demo-trial';
import { isTrustedBrowserOrigin } from '@/lib/mcp/config';
import { validAuthorizationId } from '@/lib/mcp/oauth-next';
import { clientIp, verifyTurnstile } from '@/lib/turnstile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' } as const;

const Body = z.object({
  authorization_id: z.string().refine(validAuthorizationId),
  email: z.string().email().max(254).transform((value) => value.trim().toLowerCase()),
  turnstile_token: z.string().max(2_000).optional().nullable(),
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
    return NextResponse.json({ error: 'Enter a valid email address.' }, {
      status: 400,
      headers: NO_STORE_HEADERS,
    });
  }
  const ip = clientIp(request);
  if (process.env.TURNSTILE_SECRET) {
    const human = await verifyTurnstile(parsed.data.turnstile_token, ip);
    if (!human) {
      return NextResponse.json({ error: 'Complete the verification and try again.' }, {
        status: 400,
        headers: NO_STORE_HEADERS,
      });
    }
  }

  try {
    const result = await requestMcpDemoCode(
      parsed.data.email,
      mcpDemoRequestFingerprint(ip),
    );
    return NextResponse.json({ ok: true, ...result }, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    const known = error instanceof McpDemoTrialError;
    return NextResponse.json({
      error: known ? error.message : 'Could not start the demo. Please try again.',
      code: known ? error.code : 'DEMO_START_FAILED',
    }, {
      status: known ? error.status : 500,
      headers: NO_STORE_HEADERS,
    });
  }
}
