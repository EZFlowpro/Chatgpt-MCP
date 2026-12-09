import 'server-only';

import type { NextRequest } from 'next/server';
import { isAccountLocked } from '@/lib/account-access';
import { requireUser } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { getActiveMcpDemoTrial } from './demo-trial';
import { restoreMcpOAuthBrowser } from './oauth-session';

type OAuthBrowserSession = NonNullable<Awaited<ReturnType<typeof restoreMcpOAuthBrowser>>>;

export type McpOAuthPrincipal = {
  mode: 'workspace' | 'demo';
  companyName: string;
  trialExpiresAt: string | null;
  workspace: {
    accountId: string;
    userId: string;
    accessLocked: boolean;
    trialEndsAt: string | null;
  } | null;
  oauth: OAuthBrowserSession;
};

/**
 * Bind the Supabase OAuth browser session either to the already authenticated
 * EZFlow workspace or to one active, email-verified MCP sample trial.
 */
export async function resolveMcpOAuthPrincipal(
  request: NextRequest,
): Promise<McpOAuthPrincipal | null> {
  const oauth = await restoreMcpOAuthBrowser(request);
  if (!oauth) return null;

  const appSession = await requireUser(request);
  if (appSession) {
    const { data: link } = await supabaseAdmin()
      .from('ezf_users')
      .select('id, account_id, banned_at')
      .eq('id', appSession.user.id)
      .eq('auth_user_id', oauth.user.id)
      .maybeSingle();
    if (link && !link.banned_at && link.account_id === appSession.account.id) {
      return {
        mode: 'workspace',
        companyName: appSession.account.company_name,
        trialExpiresAt: null,
        workspace: {
          accountId: link.account_id,
          userId: link.id,
          accessLocked: isAccountLocked(appSession.account, appSession.user.role),
          trialEndsAt: appSession.account.trial_ends_at,
        },
        oauth,
      };
    }
  }

  if (!oauth.user.email) return null;
  const trial = await getActiveMcpDemoTrial(oauth.user.id, oauth.user.email);
  if (!trial) return null;
  return {
    mode: 'demo',
    companyName: trial.account.companyName,
    trialExpiresAt: trial.expiresAt,
    workspace: null,
    oauth,
  };
}
