import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  resolvePrincipal: vi.fn(),
  getAuthorizationDetails: vi.fn(),
  approveAuthorization: vi.fn(),
  denyAuthorization: vi.fn(),
  saveGrant: vi.fn(),
  setCookies: vi.fn(),
}));

vi.mock('@/lib/mcp/config', () => ({ isTrustedBrowserOrigin: () => true }));
vi.mock('@/lib/mcp/oauth-principal', () => ({
  resolveMcpOAuthPrincipal: mocks.resolvePrincipal,
}));
vi.mock('@/lib/mcp/grants', () => ({ saveMcpConnectionGrant: mocks.saveGrant }));
vi.mock('@/lib/mcp/oauth-session', () => ({ setMcpOAuthCookies: mocks.setCookies }));

import { POST } from './route';

const AUTHORIZATION_ID = 'authorization_12345';

function request(body: Record<string, unknown>) {
  return new NextRequest('http://localhost:3000/api/oauth/decision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.getAuthorizationDetails.mockResolvedValue({
    data: {
      authorization_id: AUTHORIZATION_ID,
      client: { id: 'chatgpt-client', name: 'ChatGPT' },
    },
    error: null,
  });
  mocks.approveAuthorization.mockResolvedValue({
    data: { redirect_url: 'https://chatgpt.com/oauth/callback?code=approved' },
    error: null,
  });
  mocks.denyAuthorization.mockResolvedValue({
    data: { redirect_url: 'https://chatgpt.com/oauth/callback?error=access_denied' },
    error: null,
  });
  mocks.saveGrant.mockResolvedValue(['estimates', 'projects']);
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
      client: {
        auth: { oauth: {
          getAuthorizationDetails: mocks.getAuthorizationDetails,
          approveAuthorization: mocks.approveAuthorization,
          denyAuthorization: mocks.denyAuthorization,
        } },
      },
      session: { access_token: 'access', refresh_token: 'refresh' },
    },
  });
});

describe('MCP OAuth consent decision', () => {
  it('stores the selected areas against the authenticated user and requested client before approval', async () => {
    const response = await POST(request({
      authorization_id: AUTHORIZATION_ID,
      action: 'approve',
      capabilities: ['projects', 'estimates'],
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      redirect_url: 'https://chatgpt.com/oauth/callback?code=approved',
    });
    expect(mocks.saveGrant).toHaveBeenCalledWith({
      accountId: 'account-1',
      userId: 'user-1',
      clientId: 'chatgpt-client',
    }, ['projects', 'estimates']);
    expect(mocks.saveGrant.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.approveAuthorization.mock.invocationCallOrder[0]);
  });

  it('refuses an all-off workspace selection', async () => {
    const response = await POST(request({
      authorization_id: AUTHORIZATION_ID,
      action: 'approve',
      capabilities: [],
    }));

    expect(response.status).toBe(400);
    expect(mocks.saveGrant).not.toHaveBeenCalled();
    expect(mocks.approveAuthorization).not.toHaveBeenCalled();
  });

  it('rechecks subscription access when the user submits consent', async () => {
    const principal = await mocks.resolvePrincipal();
    mocks.resolvePrincipal.mockResolvedValue({
      ...principal,
      workspace: { ...principal.workspace, accessLocked: true },
    });

    const response = await POST(request({
      authorization_id: AUTHORIZATION_ID,
      action: 'approve',
      capabilities: ['estimates'],
    }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'SUBSCRIPTION_REQUIRED' });
    expect(mocks.saveGrant).not.toHaveBeenCalled();
    expect(mocks.approveAuthorization).not.toHaveBeenCalled();
  });

  it('does not write a capability grant when the user denies access', async () => {
    const response = await POST(request({
      authorization_id: AUTHORIZATION_ID,
      action: 'deny',
    }));

    expect(response.status).toBe(200);
    expect(mocks.saveGrant).not.toHaveBeenCalled();
    expect(mocks.denyAuthorization).toHaveBeenCalled();
  });
});
