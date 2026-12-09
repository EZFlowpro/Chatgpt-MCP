import 'server-only';

import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { NextRequest, NextResponse } from 'next/server';

export const MCP_OAUTH_ACCESS_COOKIE = 'ezfp_mcp_oauth_access';
export const MCP_OAUTH_REFRESH_COOKIE = 'ezfp_mcp_oauth_refresh';
const REFRESH_COOKIE_SECONDS = 60 * 60 * 24 * 30;

function oauthSupabaseClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error('Supabase public OAuth configuration is missing.');
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
}

export function setMcpOAuthCookies(response: NextResponse, session: Session): void {
  const secure = process.env.NODE_ENV === 'production';
  const accessMaxAge = Math.max(
    60,
    session.expires_at ? session.expires_at - Math.floor(Date.now() / 1000) : session.expires_in,
  );
  response.cookies.set(MCP_OAUTH_ACCESS_COOKIE, session.access_token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: accessMaxAge,
  });
  response.cookies.set(MCP_OAUTH_REFRESH_COOKIE, session.refresh_token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: REFRESH_COOKIE_SECONDS,
  });
}

export function clearMcpOAuthCookies(response: NextResponse): void {
  response.cookies.set(MCP_OAUTH_ACCESS_COOKIE, '', { path: '/', maxAge: 0 });
  response.cookies.set(MCP_OAUTH_REFRESH_COOKIE, '', { path: '/', maxAge: 0 });
}

export async function signInMcpOAuthBrowser(email: string, password: string) {
  const client = oauthSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user || !data.session) return null;
  return { client, user: data.user, session: data.session };
}

export async function verifyMcpOAuthEmailOtp(email: string, token: string) {
  const client = oauthSupabaseClient();
  const { data, error } = await client.auth.verifyOtp({ email, token, type: 'email' });
  if (error || !data.user || !data.session) return null;
  return { client, user: data.user, session: data.session };
}

export async function restoreMcpOAuthBrowser(request: NextRequest) {
  const accessToken = request.cookies.get(MCP_OAUTH_ACCESS_COOKIE)?.value;
  const refreshToken = request.cookies.get(MCP_OAUTH_REFRESH_COOKIE)?.value;
  if (!accessToken || !refreshToken) return null;

  const client = oauthSupabaseClient();
  const { data, error } = await client.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (error || !data.user || !data.session) return null;
  return { client, user: data.user, session: data.session };
}
