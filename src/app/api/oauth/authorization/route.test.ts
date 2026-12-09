import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  resolvePrincipal: vi.fn(),
  clearCookies: vi.fn(),
  setCookies: vi.fn(),
  getAuthorizationDetails: vi.fn(),
  getGrant: vi.fn(),
}));

vi.mock('@/lib/mcp/oauth-principal', () => ({
  resolveMcpOAuthPrincipal: mocks.resolvePrincipal,
}));
vi.mock('@/lib/mcp/oauth-session', () => ({
  clearMcpOAuthCookies: mocks.clearCookies,
  setMcpOAuthCookies: mocks.setCookies,
}));
vi.mock('@/lib/mcp/grants', () => ({ getMcpConnectionGrant: mocks.getGrant }));

import { GET } from './route';

const AUTHORIZATION_ID = 'authorization_12345';

beforeEach(() => {
  mocks.resolvePrincipal.mockReset();
  mocks.clearCookies.mockReset();
  mocks.setCookies.mockReset();
  mocks.getAuthorizationDetails.mockReset();
  mocks.getGrant.mockReset();
  mocks.getGrant.mockResolvedValue(null);
});

describe('MCP OAuth authorization details', () => {
  it('offers the connection chooser before a workspace or demo identity is verified', async () => {
    mocks.resolvePrincipal.mockResolvedValue(null);
    const response = await GET(new NextRequest(
      `http://localhost:3000/api/oauth/authorization?authorization_id=${AUTHORIZATION_ID}`,
    ));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: 'CONNECTION_LOGIN_REQUIRED' });
    expect(mocks.clearCookies).toHaveBeenCalledOnce();
  });

  it('returns the exact client plus read-only demo connection metadata', async () => {
    mocks.getAuthorizationDetails.mockResolvedValue({
      data: {
        authorization_id: AUTHORIZATION_ID,
        client: { id: 'client-1', name: 'Example Assistant' },
        user: { id: 'user-1', email: 'demo@example.com' },
        redirect_uri: 'https://assistant.example.com/callback',
        scope: 'openid email',
      },
      error: null,
    });
    mocks.resolvePrincipal.mockResolvedValue({
      mode: 'demo',
      companyName: 'EZFlow Demo Contracting',
      trialExpiresAt: '2026-08-11T18:00:00.000Z',
      oauth: {
        client: { auth: { oauth: { getAuthorizationDetails: mocks.getAuthorizationDetails } } },
        session: { access_token: 'access', refresh_token: 'refresh' },
      },
    });

    const response = await GET(new NextRequest(
      `http://localhost:3000/api/oauth/authorization?authorization_id=${AUTHORIZATION_ID}`,
    ));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { client: { name: 'Example Assistant' }, user: { email: 'demo@example.com' } },
      connection: {
        mode: 'demo',
        company_name: 'EZFlow Demo Contracting',
        trial_expires_at: '2026-08-11T18:00:00.000Z',
        capabilities: ['customers', 'estimates', 'invoices', 'projects'],
      },
    });
    expect(mocks.setCookies).toHaveBeenCalledOnce();
  });

  it('returns the saved per-client workspace areas for the consent switches', async () => {
    mocks.getAuthorizationDetails.mockResolvedValue({
      data: {
        authorization_id: AUTHORIZATION_ID,
        client: { id: 'client-1', name: 'ChatGPT' },
        user: { id: 'auth-user-1', email: 'owner@example.com' },
        redirect_uri: 'https://chatgpt.com/callback',
        scope: 'openid email',
      },
      error: null,
    });
    mocks.getGrant.mockResolvedValue(['estimates', 'projects']);
    mocks.resolvePrincipal.mockResolvedValue({
      mode: 'workspace',
      companyName: 'Example Company',
      trialExpiresAt: null,
      workspace: {
        accountId: 'account-1',
        userId: 'user-1',
        accessLocked: false,
        trialEndsAt: null,
      },
      oauth: {
        client: { auth: { oauth: { getAuthorizationDetails: mocks.getAuthorizationDetails } } },
        session: { access_token: 'access', refresh_token: 'refresh' },
      },
    });

    const response = await GET(new NextRequest(
      `http://localhost:3000/api/oauth/authorization?authorization_id=${AUTHORIZATION_ID}`,
    ));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      connection: { capabilities: ['estimates', 'projects'] },
    });
    expect(mocks.getGrant).toHaveBeenCalledWith({
      accountId: 'account-1',
      userId: 'user-1',
      clientId: 'client-1',
    });
  });

  it('blocks an expired workspace before OAuth consent can be approved', async () => {
    mocks.resolvePrincipal.mockResolvedValue({
      mode: 'workspace',
      companyName: 'Expired Company',
      trialExpiresAt: null,
      workspace: {
        accountId: 'account-1',
        userId: 'user-1',
        accessLocked: true,
        trialEndsAt: '2026-05-20T00:00:00.000Z',
      },
      oauth: {
        client: { auth: { oauth: { getAuthorizationDetails: mocks.getAuthorizationDetails } } },
        session: { access_token: 'access', refresh_token: 'refresh' },
      },
    });

    const response = await GET(new NextRequest(
      `http://localhost:3000/api/oauth/authorization?authorization_id=${AUTHORIZATION_ID}`,
    ));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'SUBSCRIPTION_REQUIRED' });
    expect(mocks.getAuthorizationDetails).not.toHaveBeenCalled();
  });
});
