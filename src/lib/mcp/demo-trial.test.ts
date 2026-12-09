import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  generateLink: vi.fn(),
  updateUserById: vi.fn(),
  sendEmail: vi.fn(),
  verifyOtp: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: () => ({
    from: mocks.from,
    auth: { admin: { generateLink: mocks.generateLink, updateUserById: mocks.updateUserById } },
  }),
}));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mocks.sendEmail };
  },
}));
vi.mock('./oauth-session', () => ({ verifyMcpOAuthEmailOtp: mocks.verifyOtp }));

import {
  McpDemoTrialError,
  mcpDemoEmailHash,
  mcpDemoRequestFingerprint,
  requestMcpDemoCode,
  upgradeMcpDemoIdentity,
  verifyMcpDemoCode,
} from './demo-trial';

const AUTH_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TRIAL_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function query(result: Record<string, unknown>) {
  const builder: Record<string, ReturnType<typeof vi.fn>> & { then?: unknown } = {};
  for (const method of ['select', 'eq', 'gte', 'gt', 'is', 'not', 'limit', 'update', 'upsert', 'delete']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(async () => result);
  builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
}

beforeEach(() => {
  process.env.JWT_SECRET = 'mcp-demo-test-secret';
  process.env.RESEND_API_KEY = 're_test';
  mocks.from.mockReset();
  mocks.generateLink.mockReset();
  mocks.updateUserById.mockReset();
  mocks.sendEmail.mockReset();
  mocks.verifyOtp.mockReset();
  mocks.sendEmail.mockResolvedValue({ data: { id: 'email-1' }, error: null });
});

describe('MCP sample-data trial', () => {
  it('normalizes and secret-keys email and request fingerprints', () => {
    expect(mcpDemoEmailHash(' Demo@Example.COM ')).toBe(mcpDemoEmailHash('demo@example.com'));
    expect(mcpDemoEmailHash('demo@example.com')).toMatch(/^[0-9a-f]{64}$/);
    expect(mcpDemoRequestFingerprint('203.0.113.10')).toMatch(/^[0-9a-f]{64}$/);
    expect(mcpDemoRequestFingerprint('203.0.113.10')).not.toBe(mcpDemoEmailHash('203.0.113.10'));
  });

  it('sends a Supabase-generated OTP through Resend without storing plaintext email', async () => {
    const trialRead = query({ data: null, error: null });
    const fingerprintCount = query({ count: 0, error: null });
    const accountRead = query({
      data: [{ id: ACCOUNT_ID, company_name: 'EZFlow Demo Contracting', plan: 'demo', status: 'active', experience_mode: 'public_demo' }],
      error: null,
    });
    const trialWrite = query({ error: null });
    mocks.from
      .mockReturnValueOnce(trialRead)
      .mockReturnValueOnce(fingerprintCount)
      .mockReturnValueOnce(accountRead)
      .mockReturnValueOnce(trialWrite);
    mocks.generateLink.mockResolvedValue({
      data: { user: { id: AUTH_USER_ID }, properties: { email_otp: '123456' } },
      error: null,
    });

    await expect(requestMcpDemoCode('Demo@Example.com', 'f'.repeat(64))).resolves.toEqual({ sent: true });
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'demo@example.com',
      subject: expect.stringContaining('123456'),
    }));
    expect(trialWrite.upsert).toHaveBeenCalledWith(expect.objectContaining({
      auth_user_id: AUTH_USER_ID,
      account_id: ACCOUNT_ID,
      email_hash: mcpDemoEmailHash('demo@example.com'),
    }), { onConflict: 'email_hash' });
    expect(JSON.stringify(trialWrite.upsert.mock.calls[0]?.[0])).not.toContain('demo@example.com');
  });

  it('does not issue another trial after the original five-day period expires', async () => {
    const expired = query({
      data: {
        id: TRIAL_ID,
        auth_user_id: AUTH_USER_ID,
        account_id: ACCOUNT_ID,
        email_hash: mcpDemoEmailHash('demo@example.com'),
        request_fingerprint: null,
        last_code_sent_at: null,
        activated_at: '2026-08-01T12:00:00.000Z',
        expires_at: '2026-08-06T12:00:00.000Z',
        revoked_at: null,
      },
      error: null,
    });
    mocks.from.mockReturnValueOnce(expired);

    await expect(requestMcpDemoCode('demo@example.com', 'f'.repeat(64)))
      .rejects.toMatchObject<McpDemoTrialError>({ code: 'TRIAL_ALREADY_USED', status: 403 });
    expect(mocks.generateLink).not.toHaveBeenCalled();
  });

  it('starts the five-day window only after the email code is verified', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-06T18:00:00.000Z'));
    const pendingRow = {
      id: TRIAL_ID,
      auth_user_id: AUTH_USER_ID,
      account_id: ACCOUNT_ID,
      email_hash: mcpDemoEmailHash('demo@example.com'),
      request_fingerprint: 'f'.repeat(64),
      last_code_sent_at: '2026-08-06T17:59:00.000Z',
      activated_at: null,
      expires_at: null,
      revoked_at: null,
    };
    const activeRow = {
      ...pendingRow,
      activated_at: '2026-08-06T18:00:00.000Z',
      expires_at: '2026-08-11T18:00:00.000Z',
    };
    mocks.from
      .mockReturnValueOnce(query({ data: pendingRow, error: null }))
      .mockReturnValueOnce(query({ data: null, error: null }))
      .mockReturnValueOnce(query({ data: activeRow, error: null }));
    const signOut = vi.fn();
    mocks.verifyOtp.mockResolvedValue({
      client: { auth: { signOut } },
      user: { id: AUTH_USER_ID },
      session: { access_token: 'access', refresh_token: 'refresh' },
    });

    const result = await verifyMcpDemoCode('demo@example.com', '123456');
    expect(result.expiresAt).toBe('2026-08-11T18:00:00.000Z');
    expect(signOut).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('upgrades a demo identity after paid signup and revokes sample access', async () => {
    const trialRead = query({ data: { id: TRIAL_ID, auth_user_id: AUTH_USER_ID }, error: null });
    const linkedUserRead = query({ data: null, error: null });
    const revokeWrite = query({ error: null });
    mocks.from
      .mockReturnValueOnce(trialRead)
      .mockReturnValueOnce(linkedUserRead)
      .mockReturnValueOnce(revokeWrite);
    mocks.updateUserById.mockResolvedValue({ data: { user: { id: AUTH_USER_ID } }, error: null });

    await expect(upgradeMcpDemoIdentity('demo@example.com', 'new-password', {
      full_name: 'Demo Owner',
    })).resolves.toBe(AUTH_USER_ID);
    expect(mocks.updateUserById).toHaveBeenCalledWith(AUTH_USER_ID, expect.objectContaining({
      password: 'new-password',
      email_confirm: true,
    }));
    expect(revokeWrite.update).toHaveBeenCalledWith({ revoked_at: expect.any(String) });
  });
});
