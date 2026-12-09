import 'server-only';

import { createHmac } from 'node:crypto';
import { Resend } from 'resend';
import { env } from '@/lib/env';
import { supabaseAdmin } from '@/lib/supabase';
import { verifyMcpOAuthEmailOtp } from './oauth-session';

const TABLE = 'ezf_mcp_demo_trials';
const TRIAL_MS = 5 * 24 * 60 * 60 * 1_000;
const CODE_COOLDOWN_MS = 60 * 1_000;
const REQUESTS_PER_FINGERPRINT_PER_HOUR = 5;

type TrialRow = {
  id: string;
  auth_user_id: string;
  account_id: string;
  email_hash: string;
  request_fingerprint: string | null;
  last_code_sent_at: string | null;
  activated_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
};

export type ActiveMcpDemoTrial = {
  id: string;
  authUserId: string;
  expiresAt: string;
  account: {
    id: string;
    companyName: string;
    plan: string;
    status: string;
  };
};

export class McpDemoTrialError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'McpDemoTrialError';
  }
}

export function normalizeMcpDemoEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function mcpDemoEmailHash(email: string): string {
  return createHmac('sha256', env.jwtSecret)
    .update(`mcp-demo-email:${normalizeMcpDemoEmail(email)}`)
    .digest('hex');
}

export function mcpDemoRequestFingerprint(ip: string): string {
  return createHmac('sha256', env.jwtSecret)
    .update(`mcp-demo-request:${ip || 'unknown'}`)
    .digest('hex');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function publicDemoAccount() {
  const sb = supabaseAdmin();
  let query = sb
    .from('ezf_accounts')
    .select('id, company_name, plan, status, experience_mode')
    .eq('experience_mode', 'public_demo')
    .eq('status', 'active')
    .limit(2);
  const configuredId = process.env.MCP_DEMO_ACCOUNT_ID?.trim();
  if (configuredId) query = query.eq('id', configuredId);
  const { data, error } = await query;
  if (error || !data || data.length !== 1) {
    throw new McpDemoTrialError(
      'The sample workspace is temporarily unavailable.',
      503,
      'DEMO_UNAVAILABLE',
    );
  }
  return data[0] as {
    id: string;
    company_name: string;
    plan: string;
    status: string;
    experience_mode: string;
  };
}

function trialAlreadyUsed(row: TrialRow, now = Date.now()): boolean {
  return Boolean(
    row.revoked_at
      || (row.expires_at && new Date(row.expires_at).getTime() <= now),
  );
}

async function sendDemoCode(email: string, code: string): Promise<void> {
  const resend = new Resend(env.resendApiKey);
  const safeCode = escapeHtml(code);
  const { error } = await resend.emails.send({
    from: env.fromEmail,
    to: email,
    subject: `Your EZFlow Pro MCP demo code: ${code}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;color:#172033;line-height:1.55">
        <div style="font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#64748b">EZFlow Pro MCP</div>
        <h1 style="font-size:25px;margin:10px 0 10px">Confirm your demo connection</h1>
        <p style="font-size:14px;color:#475569">Enter this one-time code in the secure connection window. Your five-day, read-only sample-data trial starts after the code is verified.</p>
        <div style="font-family:'SF Mono','Menlo',monospace;font-size:34px;font-weight:700;letter-spacing:8px;background:#f1f5f9;padding:18px;border-radius:12px;text-align:center;border:1px solid #dbe3ed;margin:24px 0">${safeCode}</div>
        <p style="font-size:12px;color:#64748b">The demo cannot access a real EZFlow workspace or change any records. If you did not request this code, you can ignore this email.</p>
      </div>
    `,
    text: `Your EZFlow Pro MCP demo code is ${code}. Your five-day read-only sample-data trial starts after verification. If you did not request this, ignore this email.`,
    tags: [{ name: 'message_type', value: 'mcp_demo_code' }],
  });
  if (error) {
    throw new McpDemoTrialError(
      'The verification email could not be sent. Please try again.',
      502,
      'EMAIL_SEND_FAILED',
    );
  }
}

export async function requestMcpDemoCode(
  emailValue: string,
  requestFingerprint: string,
): Promise<{ sent: true; retryAfterSeconds?: number }> {
  const email = normalizeMcpDemoEmail(emailValue);
  const emailHash = mcpDemoEmailHash(email);
  const sb = supabaseAdmin();
  const now = Date.now();

  const { data: existingData, error: existingError } = await sb
    .from(TABLE)
    .select('id, auth_user_id, account_id, email_hash, request_fingerprint, last_code_sent_at, activated_at, expires_at, revoked_at')
    .eq('email_hash', emailHash)
    .maybeSingle();
  if (existingError) {
    throw new McpDemoTrialError('Could not start the demo.', 500, 'DEMO_START_FAILED');
  }
  const existing = existingData as TrialRow | null;
  if (existing && trialAlreadyUsed(existing, now)) {
    throw new McpDemoTrialError(
      'This email has already used its five-day MCP demo. Sign in with an EZFlow Pro account to continue.',
      403,
      'TRIAL_ALREADY_USED',
    );
  }

  if (existing?.last_code_sent_at) {
    const elapsed = now - new Date(existing.last_code_sent_at).getTime();
    if (elapsed >= 0 && elapsed < CODE_COOLDOWN_MS) {
      return { sent: true, retryAfterSeconds: Math.ceil((CODE_COOLDOWN_MS - elapsed) / 1_000) };
    }
  }

  const hourAgo = new Date(now - 60 * 60 * 1_000).toISOString();
  const { count, error: countError } = await sb
    .from(TABLE)
    .select('id', { count: 'exact', head: true })
    .eq('request_fingerprint', requestFingerprint)
    .gte('last_code_sent_at', hourAgo);
  if (countError) {
    throw new McpDemoTrialError('Could not start the demo.', 500, 'DEMO_START_FAILED');
  }
  if ((count || 0) >= REQUESTS_PER_FINGERPRINT_PER_HOUR && !existing) {
    throw new McpDemoTrialError(
      'Too many demo codes were requested. Please try again later.',
      429,
      'DEMO_RATE_LIMITED',
    );
  }

  const account = await publicDemoAccount();
  const { data: linkData, error: linkError } = await sb.auth.admin.generateLink({
    type: 'magiclink',
    email,
    options: { data: { connection: 'ezflow_mcp_demo' } },
  });
  const authUserId = linkData?.user?.id;
  const code = linkData?.properties?.email_otp;
  if (linkError || !authUserId || !code) {
    throw new McpDemoTrialError(
      'Could not create a verification code. Please try again.',
      502,
      'OTP_CREATE_FAILED',
    );
  }
  if (existing && existing.auth_user_id !== authUserId) {
    throw new McpDemoTrialError('Could not verify this demo identity.', 409, 'DEMO_IDENTITY_MISMATCH');
  }

  const sentAt = new Date().toISOString();
  const trial = {
    auth_user_id: authUserId,
    account_id: existing?.account_id || account.id,
    email_hash: emailHash,
    request_fingerprint: requestFingerprint,
    last_code_sent_at: sentAt,
  };
  const { error: upsertError } = await sb.from(TABLE).upsert(trial, { onConflict: 'email_hash' });
  if (upsertError) {
    throw new McpDemoTrialError('Could not start the demo.', 500, 'DEMO_START_FAILED');
  }

  try {
    await sendDemoCode(email, code);
  } catch (error) {
    await sb.from(TABLE)
      .update({ last_code_sent_at: null })
      .eq('email_hash', emailHash)
      .eq('last_code_sent_at', sentAt);
    throw error;
  }
  return { sent: true };
}

export async function verifyMcpDemoCode(emailValue: string, code: string) {
  const email = normalizeMcpDemoEmail(emailValue);
  const emailHash = mcpDemoEmailHash(email);
  const sb = supabaseAdmin();
  const now = Date.now();
  const { data, error } = await sb
    .from(TABLE)
    .select('id, auth_user_id, account_id, email_hash, request_fingerprint, last_code_sent_at, activated_at, expires_at, revoked_at')
    .eq('email_hash', emailHash)
    .maybeSingle();
  if (error || !data) {
    throw new McpDemoTrialError('Request a new verification code first.', 400, 'DEMO_CODE_REQUIRED');
  }
  let trial = data as TrialRow;
  if (trialAlreadyUsed(trial, now)) {
    throw new McpDemoTrialError(
      'This email has already used its five-day MCP demo. Sign in with an EZFlow Pro account to continue.',
      403,
      'TRIAL_ALREADY_USED',
    );
  }

  const verified = await verifyMcpOAuthEmailOtp(email, code);
  if (!verified || verified.user.id !== trial.auth_user_id) {
    throw new McpDemoTrialError('That verification code is invalid or expired.', 401, 'INVALID_DEMO_CODE');
  }

  const { data: workspaceUser } = await sb
    .from('ezf_users')
    .select('id')
    .eq('auth_user_id', verified.user.id)
    .maybeSingle();
  if (workspaceUser) {
    await verified.client.auth.signOut().catch(() => null);
    await sb.from(TABLE).delete().eq('id', trial.id).is('activated_at', null);
    throw new McpDemoTrialError(
      'This email belongs to an EZFlow Pro account. Choose “I use EZFlow Pro” to connect your workspace.',
      409,
      'ACCOUNT_LOGIN_REQUIRED',
    );
  }

  if (!trial.activated_at || !trial.expires_at) {
    const activatedAt = new Date();
    const expiresAt = new Date(activatedAt.getTime() + TRIAL_MS);
    const { data: activated, error: activateError } = await sb
      .from(TABLE)
      .update({ activated_at: activatedAt.toISOString(), expires_at: expiresAt.toISOString() })
      .eq('id', trial.id)
      .is('activated_at', null)
      .select('id, auth_user_id, account_id, email_hash, request_fingerprint, last_code_sent_at, activated_at, expires_at, revoked_at')
      .maybeSingle();
    if (activateError) {
      await verified.client.auth.signOut().catch(() => null);
      throw new McpDemoTrialError('Could not activate the demo.', 500, 'DEMO_ACTIVATION_FAILED');
    }
    if (activated) {
      trial = activated as TrialRow;
    } else {
      const { data: current } = await sb
        .from(TABLE)
        .select('id, auth_user_id, account_id, email_hash, request_fingerprint, last_code_sent_at, activated_at, expires_at, revoked_at')
        .eq('id', trial.id)
        .maybeSingle();
      if (!current) {
        await verified.client.auth.signOut().catch(() => null);
        throw new McpDemoTrialError('Could not activate the demo.', 500, 'DEMO_ACTIVATION_FAILED');
      }
      trial = current as TrialRow;
    }
  }

  if (!trial.expires_at || trialAlreadyUsed(trial)) {
    await verified.client.auth.signOut().catch(() => null);
    throw new McpDemoTrialError(
      'This email has already used its five-day MCP demo.',
      403,
      'TRIAL_ALREADY_USED',
    );
  }
  return { ...verified, trialId: trial.id, expiresAt: trial.expires_at };
}

export async function getActiveMcpDemoTrial(
  authUserId: string,
  email: string,
): Promise<ActiveMcpDemoTrial | null> {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from(TABLE)
    .select('id, auth_user_id, account_id, expires_at')
    .eq('auth_user_id', authUserId)
    .eq('email_hash', mcpDemoEmailHash(email))
    .is('revoked_at', null)
    .not('activated_at', 'is', null)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();
  if (error || !data?.expires_at) return null;

  const { data: account, error: accountError } = await sb
    .from('ezf_accounts')
    .select('id, company_name, plan, status, experience_mode')
    .eq('id', data.account_id)
    .eq('experience_mode', 'public_demo')
    .eq('status', 'active')
    .maybeSingle();
  if (accountError || !account) return null;
  return {
    id: data.id as string,
    authUserId: data.auth_user_id as string,
    expiresAt: data.expires_at as string,
    account: {
      id: account.id as string,
      companyName: account.company_name as string,
      plan: account.plan as string,
      status: account.status as string,
    },
  };
}

/**
 * Convert a passwordless MCP demo identity into the paid signup identity after
 * Stripe checkout succeeds. Demo access is revoked rather than extended, and
 * an identity already attached to an EZFlow user is never modified here.
 */
export async function upgradeMcpDemoIdentity(
  emailValue: string,
  password: string,
  userMetadata: Record<string, unknown>,
): Promise<string | null> {
  const sb = supabaseAdmin();
  const { data: trial, error } = await sb
    .from(TABLE)
    .select('id, auth_user_id')
    .eq('email_hash', mcpDemoEmailHash(emailValue))
    .maybeSingle();
  if (error || !trial) return null;

  const { data: linkedUser } = await sb
    .from('ezf_users')
    .select('id')
    .eq('auth_user_id', trial.auth_user_id)
    .maybeSingle();
  if (linkedUser) return null;

  const { error: updateError } = await sb.auth.admin.updateUserById(trial.auth_user_id, {
    password,
    email_confirm: true,
    user_metadata: userMetadata,
  });
  if (updateError) return null;

  const { error: revokeError } = await sb
    .from(TABLE)
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', trial.id)
    .is('revoked_at', null);
  if (revokeError) {
    console.error('MCP demo trial revocation after signup failed', revokeError.message);
  }
  return trial.auth_user_id as string;
}
