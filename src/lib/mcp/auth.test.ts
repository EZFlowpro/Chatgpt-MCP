import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignJWT } from 'jose';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getClient: vi.fn(),
  getActiveMcpDemoTrial: vi.fn(),
  getMcpConnectionGrant: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: () => ({
    auth: {
      getUser: mocks.getUser,
      admin: { oauth: { getClient: mocks.getClient } },
    },
    from: mocks.from,
  }),
}));
vi.mock('./demo-trial', () => ({ getActiveMcpDemoTrial: mocks.getActiveMcpDemoTrial }));
vi.mock('./grants', () => ({ getMcpConnectionGrant: mocks.getMcpConnectionGrant }));

import { requireMcpUser, validMcpOAuthClaims } from './auth';

const AUTH_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_ID = '33333333-3333-4333-8333-333333333333';
const ISSUER = 'https://project.supabase.co/auth/v1';

let bannedAt: string | null;
let trialEndsAt: string | null;
let accountStatus: 'active' | 'trialing';
let experienceMode: 'standard' | 'public_demo';
let hasWorkspaceUser: boolean;

function queryFor(table: string) {
  const filters: Record<string, unknown> = {};
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((key: string, value: unknown) => {
      filters[key] = value;
      return query;
    }),
    maybeSingle: vi.fn(async () => {
      if (table === 'ezf_users') {
        if (filters.auth_user_id !== AUTH_USER_ID) return { data: null, error: null };
        if (!hasWorkspaceUser) return { data: null, error: null };
        return {
          data: {
            id: USER_ID,
            account_id: ACCOUNT_ID,
            email: 'owner@example.com',
            full_name: 'Owner',
            role: 'owner',
            banned_at: bannedAt,
          },
          error: null,
        };
      }
      if (table === 'ezf_accounts') {
        if (filters.id !== ACCOUNT_ID) return { data: null, error: null };
        return {
          data: {
            id: ACCOUNT_ID,
            company_name: 'Example Co',
            plan: 'pro',
            status: accountStatus,
            trial_ends_at: trialEndsAt,
            experience_mode: experienceMode,
          },
          error: null,
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  };
  return query;
}

async function token(claims: Record<string, unknown>) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setSubject(AUTH_USER_ID)
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode('mcp-auth-test-secret'));
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co';
  bannedAt = null;
  trialEndsAt = null;
  accountStatus = 'active';
  experienceMode = 'standard';
  hasWorkspaceUser = true;
  mocks.getUser.mockReset();
  mocks.getClient.mockReset();
  mocks.from.mockReset();
  mocks.getActiveMcpDemoTrial.mockReset();
  mocks.getMcpConnectionGrant.mockReset();
  mocks.getActiveMcpDemoTrial.mockResolvedValue(null);
  mocks.getMcpConnectionGrant.mockResolvedValue(null);
  mocks.getUser.mockResolvedValue({ data: { user: { id: AUTH_USER_ID, email: 'demo@example.com' } }, error: null });
  mocks.getClient.mockResolvedValue({
    data: { client_id: CLIENT_ID, client_name: 'Chat client' },
    error: null,
  });
  mocks.from.mockImplementation(queryFor);
});

describe('MCP OAuth bearer authentication', () => {
  it('requires the signed OAuth client_id claim', async () => {
    const normalMobileToken = await token({ role: 'authenticated' });
    const result = await requireMcpUser(new Request('https://mcp.ezflowpro.com', {
      headers: { Authorization: `Bearer ${normalMobileToken}` },
    }));

    expect(result).toBeNull();
    expect(mocks.getClient).not.toHaveBeenCalled();
  });

  it('binds the OAuth identity, registered client, user, and account', async () => {
    const oauthToken = await token({ client_id: CLIENT_ID, role: 'authenticated' });
    const result = await requireMcpUser(new Request('https://mcp.ezflowpro.com', {
      headers: { Authorization: `Bearer ${oauthToken}` },
    }));

    expect(result).toMatchObject({
      accountId: ACCOUNT_ID,
      clientId: CLIENT_ID,
      clientName: 'Chat client',
      capabilities: ['customers', 'estimates', 'invoices', 'projects', 'dashboard_accounting', 'crew_dispatch', 'referrals_marketing', 'website_development', 'notifications'],
      user: { id: USER_ID, email: 'owner@example.com' },
      account: { id: ACCOUNT_ID, companyName: 'Example Co' },
    });
    expect(mocks.getClient).toHaveBeenCalledWith(CLIENT_ID);
  });

  it('loads the exact per-client capability grant when one exists', async () => {
    mocks.getMcpConnectionGrant.mockResolvedValue(['estimates', 'projects']);
    const oauthToken = await token({ client_id: CLIENT_ID, role: 'authenticated' });
    const result = await requireMcpUser(new Request('https://mcp.ezflowpro.com', {
      headers: { Authorization: `Bearer ${oauthToken}` },
    }));

    expect(result?.capabilities).toEqual(['estimates', 'projects']);
    expect(mocks.getMcpConnectionGrant).toHaveBeenCalledWith({
      accountId: ACCOUNT_ID,
      userId: USER_ID,
      clientId: CLIENT_ID,
    });
  });

  it('rejects an expired trial before exposing any MCP tool', async () => {
    accountStatus = 'trialing';
    trialEndsAt = '2020-01-01T00:00:00.000Z';
    const oauthToken = await token({ client_id: CLIENT_ID, role: 'authenticated' });

    await expect(requireMcpUser(new Request('https://mcp.ezflowpro.com', {
      headers: { Authorization: `Bearer ${oauthToken}` },
    }))).rejects.toMatchObject({
      code: 'subscription_required',
      status: 403,
    });
    expect(mocks.getMcpConnectionGrant).not.toHaveBeenCalled();
  });

  it('rejects banned users and demo workspaces even with a valid OAuth token', async () => {
    const oauthToken = await token({ client_id: CLIENT_ID });
    bannedAt = '2026-08-06T12:00:00.000Z';
    await expect(requireMcpUser(new Request('https://mcp.ezflowpro.com', {
      headers: { Authorization: `Bearer ${oauthToken}` },
    }))).resolves.toBeNull();

    bannedAt = null;
    experienceMode = 'public_demo';
    await expect(requireMcpUser(new Request('https://mcp.ezflowpro.com', {
      headers: { Authorization: `Bearer ${oauthToken}` },
    }))).resolves.toBeNull();
  });

  it('maps an unlinked OAuth identity to an active read-only sample trial', async () => {
    hasWorkspaceUser = false;
    mocks.getActiveMcpDemoTrial.mockResolvedValue({
      id: '44444444-4444-4444-8444-444444444444',
      authUserId: AUTH_USER_ID,
      expiresAt: '2026-08-11T18:00:00.000Z',
      account: {
        id: ACCOUNT_ID,
        companyName: 'EZFlow Demo Contracting',
        plan: 'demo',
        status: 'active',
      },
    });
    const oauthToken = await token({ client_id: CLIENT_ID, role: 'authenticated' });
    const result = await requireMcpUser(new Request('https://mcp.ezflowpro.com', {
      headers: { Authorization: `Bearer ${oauthToken}` },
    }));

    expect(result).toMatchObject({
      mode: 'demo',
      accountId: ACCOUNT_ID,
      demoTrialId: '44444444-4444-4444-8444-444444444444',
      demoExpiresAt: '2026-08-11T18:00:00.000Z',
      user: { email: 'demo@example.com', role: 'demo' },
    });
  });

  it('validates issuer, subject, and client id shape', () => {
    expect(validMcpOAuthClaims({ iss: ISSUER, sub: AUTH_USER_ID, client_id: CLIENT_ID }, ISSUER)).toBe(true);
    expect(validMcpOAuthClaims({ iss: 'https://evil.example', sub: AUTH_USER_ID, client_id: CLIENT_ID }, ISSUER)).toBe(false);
    expect(validMcpOAuthClaims({ iss: ISSUER, sub: AUTH_USER_ID }, ISSUER)).toBe(false);
  });
});
