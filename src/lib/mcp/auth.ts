import 'server-only';

import { decodeJwt, type JWTPayload } from 'jose';
import { isAccountLocked } from '@/lib/account-access';
import { isDemoExperience, normalizeExperienceMode } from '@/lib/demo-accounts';
import { supabaseAdmin } from '@/lib/supabase';
import { supabaseOAuthIssuer } from './config';
import { getActiveMcpDemoTrial } from './demo-trial';
import {
  MCP_DEFAULT_WORKSPACE_CAPABILITIES,
  MCP_DEMO_CAPABILITIES,
  type McpCapability,
} from './capabilities';
import { getMcpConnectionGrant } from './grants';

export class McpAccessError extends Error {
  constructor(
    readonly code: 'subscription_required' | 'permissions_unavailable',
    readonly status: 403 | 503,
    message: string,
  ) {
    super(message);
    this.name = 'McpAccessError';
  }
}

export type McpAuthContext = {
  mode: 'workspace' | 'demo';
  accountId: string;
  authUserId: string;
  clientId: string;
  clientName: string;
  capabilities: readonly McpCapability[];
  demoTrialId: string | null;
  demoExpiresAt: string | null;
  user: {
    id: string;
    email: string;
    fullName: string | null;
    role: 'master_admin' | 'owner' | 'admin' | 'member' | 'demo';
  };
  account: {
    id: string;
    companyName: string;
    plan: string;
    status: string;
    trialEndsAt: string | null;
  };
};

export function bearerToken(request: Request): string | null {
  const authorization = request.headers.get('authorization') || '';
  const match = authorization.match(/^Bearer[\t ]+([^\s]+)$/i);
  return match?.[1] || null;
}

export function validMcpOAuthClaims(payload: JWTPayload, expectedIssuer: string): boolean {
  const clientId = payload.client_id;
  const issuer = typeof payload.iss === 'string' ? payload.iss.replace(/\/+$/, '') : '';
  return typeof clientId === 'string'
    && clientId.length >= 8
    && clientId.length <= 200
    && issuer === expectedIssuer.replace(/\/+$/, '')
    && typeof payload.sub === 'string'
    && payload.sub.length > 0;
}

/**
 * Authenticate an MCP bearer. A normal web/mobile Supabase access token is not
 * enough: MCP tokens must carry the OAuth client's signed `client_id` claim.
 */
export async function requireMcpUser(request: Request): Promise<McpAuthContext | null> {
  const token = bearerToken(request);
  if (!token) return null;

  const sb = supabaseAdmin();
  const { data: authData, error: authError } = await sb.auth.getUser(token);
  if (authError || !authData.user) return null;

  let claims: JWTPayload;
  try {
    claims = decodeJwt(token);
  } catch {
    return null;
  }
  if (!validMcpOAuthClaims(claims, supabaseOAuthIssuer())) return null;
  if (claims.sub !== authData.user.id) return null;
  const clientId = claims.client_id as string;

  // A deleted OAuth client loses access immediately, even if one of its access
  // tokens has not reached its natural expiry yet.
  const { data: oauthClient, error: clientError } = await sb.auth.admin.oauth.getClient(clientId);
  if (clientError || !oauthClient || oauthClient.client_id !== clientId) return null;

  const { data: user, error: userError } = await sb
    .from('ezf_users')
    .select('id, account_id, email, full_name, role, banned_at')
    .eq('auth_user_id', authData.user.id)
    .maybeSingle();
  if (userError) return null;

  if (!user) {
    const email = authData.user.email?.trim().toLowerCase();
    if (!email) return null;
    const trial = await getActiveMcpDemoTrial(authData.user.id, email);
    if (!trial) return null;
    return {
      mode: 'demo',
      accountId: trial.account.id,
      authUserId: authData.user.id,
      clientId,
      clientName: oauthClient.client_name || 'AI client',
      capabilities: MCP_DEMO_CAPABILITIES,
      demoTrialId: trial.id,
      demoExpiresAt: trial.expiresAt,
      user: {
        id: authData.user.id,
        email,
        fullName: null,
        role: 'demo',
      },
      account: {
        id: trial.account.id,
        companyName: trial.account.companyName,
        plan: trial.account.plan,
        status: trial.account.status,
        trialEndsAt: trial.expiresAt,
      },
    };
  }
  if (user.banned_at) return null;

  const { data: account, error: accountError } = await sb
    .from('ezf_accounts')
    .select('id, company_name, plan, status, trial_ends_at, experience_mode')
    .eq('id', user.account_id)
    .maybeSingle();
  if (accountError || !account) return null;
  if ((account.status === 'paused' || account.status === 'canceled') && user.role !== 'master_admin') {
    return null;
  }
  if (isAccountLocked(account, user.role)) {
    throw new McpAccessError(
      'subscription_required',
      403,
      `${account.company_name}'s EZFlow Pro trial has ended. Renew the subscription in EZFlow Pro Billing before using this connection.`,
    );
  }
  if (isDemoExperience(normalizeExperienceMode(account.experience_mode))) return null;

  let capabilities: readonly McpCapability[];
  try {
    capabilities = await getMcpConnectionGrant({
      accountId: account.id as string,
      userId: user.id as string,
      clientId,
    }) || MCP_DEFAULT_WORKSPACE_CAPABILITIES;
  } catch (error) {
    console.error('MCP grant lookup failed', error);
    throw new McpAccessError(
      'permissions_unavailable',
      503,
      'EZFlow could not verify this connection’s permissions. Try again shortly.',
    );
  }

  return {
    mode: 'workspace',
    accountId: account.id as string,
    authUserId: authData.user.id,
    clientId,
    clientName: oauthClient.client_name || 'AI client',
    capabilities,
    demoTrialId: null,
    demoExpiresAt: null,
    user: {
      id: user.id as string,
      email: user.email as string,
      fullName: (user.full_name as string | null) ?? null,
      role: user.role as McpAuthContext['user']['role'],
    },
    account: {
      id: account.id as string,
      companyName: account.company_name as string,
      plan: account.plan as string,
      status: account.status as string,
      trialEndsAt: (account.trial_ends_at as string | null) ?? null,
    },
  };
}
