import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  requestCode: vi.fn(),
  fingerprint: vi.fn(() => 'f'.repeat(64)),
  verifyTurnstile: vi.fn(),
}));

vi.mock('@/lib/mcp/demo-trial', () => {
  class McpDemoTrialError extends Error {
    constructor(message: string, readonly status: number, readonly code: string) {
      super(message);
    }
  }
  return {
    McpDemoTrialError,
    mcpDemoRequestFingerprint: mocks.fingerprint,
    requestMcpDemoCode: mocks.requestCode,
  };
});
vi.mock('@/lib/turnstile', () => ({
  clientIp: () => '203.0.113.10',
  verifyTurnstile: mocks.verifyTurnstile,
}));

import { POST } from './route';

beforeEach(() => {
  delete process.env.TURNSTILE_SECRET;
  mocks.requestCode.mockReset();
  mocks.fingerprint.mockClear();
  mocks.verifyTurnstile.mockReset();
});

describe('MCP demo code request route', () => {
  it('normalizes a valid request and starts the email-code flow', async () => {
    mocks.requestCode.mockResolvedValue({ sent: true });
    const response = await POST(new NextRequest('http://localhost:3000/api/oauth/demo/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        authorization_id: 'authorization_12345',
        email: 'Demo@Example.com',
      }),
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    await expect(response.json()).resolves.toMatchObject({ ok: true, sent: true });
    expect(mocks.requestCode).toHaveBeenCalledWith('demo@example.com', 'f'.repeat(64));
  });

  it('rejects malformed authorization requests before sending email', async () => {
    const response = await POST(new NextRequest('http://localhost:3000/api/oauth/demo/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authorization_id: 'short', email: 'demo@example.com' }),
    }));

    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    expect(mocks.requestCode).not.toHaveBeenCalled();
  });
});
