import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isTrustedBrowserOrigin } from '@/lib/mcp/config';
import { setMcpOAuthCookies } from '@/lib/mcp/oauth-session';
import { resolveMcpOAuthPrincipal } from '@/lib/mcp/oauth-principal';
import { MCP_CAPABILITIES } from '@/lib/mcp/capabilities';
import { saveMcpConnectionGrant } from '@/lib/mcp/grants';

export const runtime = 'nodejs';

const Body = z.object({
  authorization_id: z.string().regex(/^[A-Za-z0-9_-]{8,200}$/),
  action: z.enum(['approve', 'deny']),
  capabilities: z.array(z.enum(MCP_CAPABILITIES)).min(1).max(MCP_CAPABILITIES.length).optional(),
});

export async function POST(request: NextRequest) {
  if (!isTrustedBrowserOrigin(request)) {
    return NextResponse.json({ error: 'Untrusted request origin.' }, { status: 403 });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid consent decision.' }, { status: 400 });
  }

  const principal = await resolveMcpOAuthPrincipal(request);
  if (!principal) {
    return NextResponse.json({ error: 'Your login expired. Sign in again.' }, { status: 401 });
  }
  if (principal.mode === 'workspace' && principal.workspace?.accessLocked) {
    return NextResponse.json({
      error: `${principal.companyName}'s free trial has ended. Renew in EZFlow Pro Billing before connecting an AI assistant.`,
      code: 'SUBSCRIPTION_REQUIRED',
      billing_url: 'https://ezflowpro.com/billing',
    }, {
      status: 403,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  }

  if (parsed.data.action === 'approve' && principal.mode === 'workspace') {
    if (!principal.workspace || !parsed.data.capabilities) {
      return NextResponse.json({ error: 'Select at least one EZFlow area to connect.' }, { status: 400 });
    }
    const authorization = await principal.oauth.client.auth.oauth.getAuthorizationDetails(
      parsed.data.authorization_id,
    );
    if (authorization.error || !authorization.data || !('authorization_id' in authorization.data)) {
      return NextResponse.json({
        error: authorization.error?.message || 'Authorization request expired.',
      }, {
        status: authorization.error?.status || 400,
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      });
    }
    try {
      await saveMcpConnectionGrant({
        accountId: principal.workspace.accountId,
        userId: principal.workspace.userId,
        clientId: authorization.data.client.id,
      }, parsed.data.capabilities);
    } catch (grantError) {
      console.error('MCP grant save failed', grantError);
      return NextResponse.json({ error: 'Could not save the selected permissions.' }, {
        status: 500,
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      });
    }
  }

  const result = parsed.data.action === 'approve'
    ? await principal.oauth.client.auth.oauth.approveAuthorization(
        parsed.data.authorization_id,
        { skipBrowserRedirect: true },
      )
    : await principal.oauth.client.auth.oauth.denyAuthorization(
        parsed.data.authorization_id,
        { skipBrowserRedirect: true },
      );
  if (result.error || !result.data?.redirect_url) {
    return NextResponse.json({ error: result.error?.message || 'Could not finish authorization.' }, {
      status: result.error?.status || 400,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  }

  const response = NextResponse.json({ redirect_url: result.data.redirect_url }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  });
  setMcpOAuthCookies(response, principal.oauth.session);
  return response;
}
