import { NextRequest, NextResponse } from 'next/server';
import { validAuthorizationId } from '@/lib/mcp/oauth-next';
import {
  clearMcpOAuthCookies,
  setMcpOAuthCookies,
} from '@/lib/mcp/oauth-session';
import { resolveMcpOAuthPrincipal } from '@/lib/mcp/oauth-principal';
import {
  MCP_DEFAULT_WORKSPACE_CAPABILITIES,
  MCP_DEMO_CAPABILITIES,
} from '@/lib/mcp/capabilities';
import { getMcpConnectionGrant } from '@/lib/mcp/grants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const authorizationId = request.nextUrl.searchParams.get('authorization_id');
  if (!validAuthorizationId(authorizationId)) {
    return NextResponse.json({ error: 'Invalid authorization request.' }, { status: 400 });
  }

  const principal = await resolveMcpOAuthPrincipal(request);
  if (!principal) {
    const response = NextResponse.json({
      error: 'Choose an EZFlow account or the sample-data demo to continue.',
      code: 'CONNECTION_LOGIN_REQUIRED',
    }, {
      status: 401,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
    clearMcpOAuthCookies(response);
    return response;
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

  const { data, error } = await principal.oauth.client.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error || !data) {
    return NextResponse.json({ error: error?.message || 'Authorization request expired.' }, {
      status: error?.status || 400,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    });
  }

  let capabilities = [...MCP_DEMO_CAPABILITIES];
  if (principal.mode === 'workspace' && principal.workspace && 'authorization_id' in data) {
    try {
      capabilities = await getMcpConnectionGrant({
        accountId: principal.workspace.accountId,
        userId: principal.workspace.userId,
        clientId: data.client.id,
      }) || [...MCP_DEFAULT_WORKSPACE_CAPABILITIES];
    } catch (grantError) {
      console.error('MCP grant load failed', grantError);
      return NextResponse.json({ error: 'Could not load the connection permissions.' }, {
        status: 500,
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      });
    }
  }

  const response = NextResponse.json({
    data,
    connection: {
      mode: principal.mode,
      company_name: principal.companyName,
      trial_expires_at: principal.trialExpiresAt,
      capabilities,
    },
  }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  });
  setMcpOAuthCookies(response, principal.oauth.session);
  return response;
}
