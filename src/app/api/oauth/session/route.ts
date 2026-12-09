import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { isTrustedBrowserOrigin } from '@/lib/mcp/config';
import { setMcpOAuthCookies, signInMcpOAuthBrowser } from '@/lib/mcp/oauth-session';
import { supabaseAdmin } from '@/lib/supabase';

export const runtime = 'nodejs';

const Body = z.object({
  email: z.string().email().max(254).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(1).max(200),
});

export async function POST(request: NextRequest) {
  if (!isTrustedBrowserOrigin(request)) {
    return NextResponse.json({ error: 'Untrusted request origin.' }, { status: 403 });
  }

  const appSession = await requireUser(request);
  if (!appSession) {
    return NextResponse.json({ error: 'Sign in to EZFlow Pro first.' }, { status: 401 });
  }

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
  }

  const oauthSession = await signInMcpOAuthBrowser(parsed.data.email, parsed.data.password);
  if (!oauthSession) {
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
  }

  // The Supabase browser session used for OAuth consent must belong to the same
  // EZFlow user who just passed the normal login and any configured MFA.
  const { data: link } = await supabaseAdmin()
    .from('ezf_users')
    .select('id, account_id, banned_at')
    .eq('id', appSession.user.id)
    .eq('auth_user_id', oauthSession.user.id)
    .maybeSingle();
  if (!link || link.banned_at || link.account_id !== appSession.account.id) {
    await oauthSession.client.auth.signOut().catch(() => null);
    return NextResponse.json({ error: 'That login does not match the signed-in EZFlow user.' }, { status: 403 });
  }

  const response = NextResponse.json({ ok: true }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  });
  setMcpOAuthCookies(response, oauthSession.session);
  return response;
}
