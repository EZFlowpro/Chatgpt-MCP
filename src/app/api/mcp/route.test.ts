import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ requireMcpUser: vi.fn() }));
vi.mock('@/lib/mcp/auth', () => {
  class McpAccessError extends Error {
    constructor(readonly code: string, readonly status: number, message: string) {
      super(message);
    }
  }
  return { requireMcpUser: mocks.requireMcpUser, McpAccessError };
});
vi.mock('@/lib/mcp/audit', () => ({ recordMcpToolCall: vi.fn() }));

import { OPTIONS, POST } from './route';
import { McpAccessError } from '@/lib/mcp/auth';

const context = {
  mode: 'workspace',
  accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  authUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  clientId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  clientName: 'Test client',
  capabilities: ['estimates'],
  demoTrialId: null,
  demoExpiresAt: null,
  user: { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', email: 'a@example.com', fullName: 'A', role: 'owner' },
  account: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', companyName: 'A Co', plan: 'pro', status: 'active', trialEndsAt: null },
};

beforeEach(() => {
  mocks.requireMcpUser.mockReset();
});

describe('Streamable HTTP MCP endpoint', () => {
  it('returns OAuth protected-resource discovery on an unauthorized request', async () => {
    mocks.requireMcpUser.mockResolvedValue(null);
    const response = await POST(new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    }));

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain(
      'https://mcp.ezflowpro.com/.well-known/oauth-protected-resource',
    );
  });

  it('completes the MCP initialize handshake for an OAuth user', async () => {
    mocks.requireMcpUser.mockResolvedValue(context);
    const response = await POST(new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer oauth-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'route-test', version: '1.0.0' },
        },
      }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { serverInfo: { name: 'ezflow_pro', version: '1.2.0' } },
    });
  });

  it('returns a clear subscription error instead of serving tools to an expired workspace', async () => {
    mocks.requireMcpUser.mockRejectedValue(new McpAccessError(
      'subscription_required',
      403,
      "Kevin Company's EZFlow Pro trial has ended. Renew in EZFlow Pro Billing before using this connection.",
    ));
    const response = await POST(new NextRequest('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer expired-workspace-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    }));

    expect(response.status).toBe(403);
    expect(response.headers.get('www-authenticate')).toContain('insufficient_scope');
    await expect(response.json()).resolves.toMatchObject({
      error: 'subscription_required',
      error_description: expect.stringContaining('trial has ended'),
    });
  });

  it('does not grant browser CORS to an untrusted origin', () => {
    const response = OPTIONS(new NextRequest('http://localhost:3000/api/mcp', {
      method: 'OPTIONS',
      headers: { Origin: 'https://attacker.example' },
    }));
    expect(response.status).toBe(403);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
});
