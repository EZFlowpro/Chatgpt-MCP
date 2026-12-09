import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  verifyCode: vi.fn(),
  setCookies: vi.fn(),
}));

vi.mock('@/lib/mcp/demo-trial', () => {
  class McpDemoTrialError extends Error {
    constructor(message: string, readonly status: number, readonly code: string) {
      super(message);
    }
  }
  return { McpDemoTrialError, verifyMcpDemoCode: mocks.verifyCode };
});
vi.mock('@/lib/mcp/oauth-session', () => ({ setMcpOAuthCookies: mocks.setCookies }));

import { POST } from './route';

beforeEach(() => {
  mocks.verifyCode.mockReset();
  mocks.setCookies.mockReset();
});

describe('MCP demo code verification route', () => {
  it('sets the isolated OAuth browser session after a valid six-digit code', async () => {
    const session = { access_token: 'access', refresh_token: 'refresh', expires_in: 3_600 };
    mocks.verifyCode.mockResolvedValue({
      expiresAt: '2026-08-11T18:00:00.000Z',
      session,
    });
    const response = await POST(new NextRequest('http://localhost:3000/api/oauth/demo/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        authorization_id: 'authorization_12345',
        email: 'Demo@Example.com',
        code: '123456',
      }),
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      mode: 'demo',
      expires_at: '2026-08-11T18:00:00.000Z',
    });
    expect(mocks.verifyCode).toHaveBeenCalledWith('demo@example.com', '123456');
    expect(mocks.setCookies).toHaveBeenCalledWith(response, session);
  });

  it('accepts the eight-digit code Supabase currently emails', async () => {
    const session = { access_token: 'access', refresh_token: 'refresh', expires_in: 3_600 };
    mocks.verifyCode.mockResolvedValue({
      expiresAt: '2026-08-11T18:00:00.000Z',
      session,
    });
    const response = await POST(new NextRequest('http://localhost:3000/api/oauth/demo/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        authorization_id: 'authorization_12345',
        email: 'demo@example.com',
        code: '12345678',
      }),
    }));

    expect(response.status).toBe(200);
    expect(mocks.verifyCode).toHaveBeenCalledWith('demo@example.com', '12345678');
    expect(mocks.setCookies).toHaveBeenCalledWith(response, session);
  });

  it('rejects malformed verification attempts without caching or checking a code', async () => {
    const response = await POST(new NextRequest('http://localhost:3000/api/oauth/demo/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authorization_id: 'authorization_12345',
        email: 'demo@example.com',
        code: '123',
      }),
    }));

    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    expect(mocks.verifyCode).not.toHaveBeenCalled();
    expect(mocks.setCookies).not.toHaveBeenCalled();
  });
});
