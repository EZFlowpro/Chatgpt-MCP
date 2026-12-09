import 'server-only';

import { randomUUID } from 'node:crypto';
import { getAccountingSummary } from '@/lib/accounting-summary';
import { pushEventToGoogle } from '@/lib/calendar-sync';
import { crewTrackingEnabled } from '@/lib/crew-tracking-permission';
import { runWriteTool } from '@/lib/ez-chat/writes';
import {
  createAffiliate,
  createReferralParticipant,
  getReferralsOverview,
  saveReferralProgram,
  updateAffiliate,
  updateReferralParticipant,
  type ReferralContext,
} from '@/lib/referrals';
import { canAddSeat, countSeatsUsed } from '@/lib/seats';
import { supabaseAdmin } from '@/lib/supabase';
import { slugifyWebProjectName } from '@/lib/web-builder';
import { loadWebProject, webProjectPayload } from '@/lib/web-builder-store';
import type { McpAuthContext } from './auth';
import { McpDataError } from './data';

type Row = Record<string, unknown>;

const ADMIN_ROLES = new Set(['master_admin', 'owner', 'admin']);

function requireManager(context: McpAuthContext, area: string): void {
  if (!ADMIN_ROLES.has(context.user.role)) {
    throw new McpDataError(`Only an account owner or admin can change ${area}.`, 'FORBIDDEN');
  }
}

function requireDb(error: { message?: string } | null, fallback: string): void {
  if (error) throw new McpDataError(error.message || fallback, 'DATABASE_ERROR');
}

function pageSize(value: unknown, fallback = 20): number {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.min(50, Math.max(1, parsed)) : fallback;
}

function pageOffset(value: unknown): number {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.min(100_000, Math.max(0, parsed)) : 0;
}

function pageMeta(rows: unknown[], count: number | null, offset: number) {
  const total = count || 0;
  const next = offset + rows.length;
  const hasMore = next < total;
  return {
    count: total,
    returned_count: rows.length,
    offset,
    has_more: hasMore,
    next_offset: hasMore ? next : null,
  };
}

function rangeBounds(input: { start_date?: string; end_date?: string }) {
  const parse = (value: string, label: string) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)
      || Number.isNaN(date.getTime())
      || date.toISOString().slice(0, 10) !== value) {
      throw new McpDataError(`${label} must be a valid YYYY-MM-DD date.`, 'INVALID_DATE_RANGE');
    }
    return date;
  };
  const start = input.start_date ? parse(input.start_date, 'start_date') : null;
  const end = input.end_date ? parse(input.end_date, 'end_date') : null;
  if (start && end && start > end) {
    throw new McpDataError('start_date cannot be after end_date.', 'INVALID_DATE_RANGE');
  }
  return {
    start: start?.toISOString() || null,
    endExclusive: end ? new Date(end.getTime() + 86_400_000).toISOString() : null,
  };
}

function analyticsSince(period: 'week' | 'month' | 'year' | 'all', now = new Date()) {
  if (period === 'week') return new Date(now.getTime() - 7 * 86_400_000).toISOString();
  if (period === 'month') return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  if (period === 'year') return new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString();
  return null;
}

const numberValue = (value: unknown) => Number(value) || 0;

export async function getDashboardAnalytics(
  context: McpAuthContext,
  input: { period?: 'week' | 'month' | 'year' | 'all' },
) {
  const period = input.period || 'month';
  const since = analyticsSince(period);
  const sb = supabaseAdmin();
  const [invoiceResult, estimateResult, projectResult, leadResult, customerResult] = await Promise.all([
    sb.from('ezf_invoices')
      .select('status,total,amount_paid,balance_due,due_date,created_at,archived_at')
      .eq('account_id', context.accountId)
      .limit(5000),
    sb.from('ezf_estimates')
      .select('status,total,created_at,archived_at')
      .eq('account_id', context.accountId)
      .limit(5000),
    sb.from('ezf_projects')
      .select('status,revenue,created_at')
      .eq('account_id', context.accountId)
      .limit(5000),
    sb.from('ezf_leads')
      .select('status,estimated_value,created_at')
      .eq('account_id', context.accountId)
      .limit(5000),
    sb.from('ezf_customers')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', context.accountId),
  ]);
  requireDb(invoiceResult.error, 'Could not load invoice analytics.');
  requireDb(estimateResult.error, 'Could not load estimate analytics.');
  requireDb(projectResult.error, 'Could not load project analytics.');
  requireDb(leadResult.error, 'Could not load lead analytics.');
  requireDb(customerResult.error, 'Could not count customers.');

  const invoices = (invoiceResult.data || []).filter((row) => !row.archived_at);
  const estimates = (estimateResult.data || []).filter((row) => !row.archived_at);
  const projects = projectResult.data || [];
  const leads = leadResult.data || [];
  const inPeriod = (row: { created_at?: unknown }) => !since
    || (typeof row.created_at === 'string' && row.created_at >= since);
  const statusCounts = (rows: Array<{ status?: unknown }>) => rows.reduce<Record<string, number>>((out, row) => {
    const status = String(row.status || 'unknown');
    out[status] = (out[status] || 0) + 1;
    return out;
  }, {});
  const issuedInvoices = invoices.filter((row) => !['draft', 'void', 'voided', 'cancelled', 'canceled'].includes(String(row.status)));
  const openInvoices = issuedInvoices.filter((row) => row.status !== 'paid');
  const openEstimates = estimates.filter((row) => row.status === 'sent' || row.status === 'viewed');

  return {
    period,
    since,
    customers: { total: customerResult.count || 0 },
    leads: {
      total: leads.length,
      created_in_period: leads.filter(inPeriod).length,
      by_status: statusCounts(leads),
    },
    estimates: {
      total: estimates.length,
      created_in_period: estimates.filter(inPeriod).length,
      by_status: statusCounts(estimates),
      open_value: openEstimates.reduce((sum, row) => sum + numberValue(row.total), 0),
    },
    invoices: {
      total: invoices.length,
      created_in_period: invoices.filter(inPeriod).length,
      by_status: statusCounts(invoices),
      total_invoiced: issuedInvoices.reduce((sum, row) => sum + numberValue(row.total), 0),
      collected: invoices.reduce((sum, row) => sum + numberValue(row.amount_paid), 0),
      outstanding: openInvoices.reduce((sum, row) => {
        const balance = numberValue(row.balance_due)
          || Math.max(0, numberValue(row.total) - numberValue(row.amount_paid));
        return sum + balance;
      }, 0),
    },
    projects: {
      total: projects.length,
      created_in_period: projects.filter(inPeriod).length,
      by_status: statusCounts(projects),
      revenue: projects.reduce((sum, row) => sum + numberValue(row.revenue), 0),
    },
  };
}

export async function getAccounting(
  context: McpAuthContext,
  input: { period?: 'month' | 'quarter' | 'year' | 'all' },
) {
  return getAccountingSummary(context.accountId, input.period || 'all');
}

export async function searchAccountingExpenses(
  context: McpAuthContext,
  input: {
    project_id?: string;
    category?: string;
    start_date?: string;
    end_date?: string;
    limit?: number;
    offset?: number;
  },
) {
  const limit = pageSize(input.limit);
  const offset = pageOffset(input.offset);
  const { start, endExclusive } = rangeBounds(input);
  let query = supabaseAdmin().from('ezf_project_expenses')
    .select('id,project_id,estimate_id,invoice_id,label,category,amount,spent_at,vendor,source,assignment_kind,assignment_note,created_at', { count: 'exact' })
    .eq('account_id', context.accountId)
    .order('spent_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (input.project_id) query = query.eq('project_id', input.project_id);
  if (input.category) query = query.eq('category', input.category);
  if (start) query = query.gte('spent_at', start);
  if (endExclusive) query = query.lt('spent_at', endExclusive);
  const { data, error, count } = await query;
  requireDb(error, 'Could not load accounting expenses.');
  const expenses = data || [];
  return { expenses, ...pageMeta(expenses, count, offset) };
}

async function requireProject(context: McpAuthContext, projectId?: string) {
  if (!projectId) return;
  const { data, error } = await supabaseAdmin().from('ezf_projects')
    .select('id')
    .eq('account_id', context.accountId)
    .eq('id', projectId)
    .maybeSingle();
  requireDb(error, 'Could not validate the project.');
  if (!data) throw new McpDataError('Project not found in this EZFlow workspace.', 'NOT_FOUND');
}

export async function recordAccountingExpense(
  context: McpAuthContext,
  input: {
    project_id?: string;
    label: string;
    category?: string;
    amount: number;
    spent_at?: string;
    vendor?: string;
    note?: string;
  },
) {
  requireManager(context, 'accounting');
  await requireProject(context, input.project_id);
  const { data, error } = await supabaseAdmin().from('ezf_project_expenses').insert({
    account_id: context.accountId,
    project_id: input.project_id || null,
    label: input.label.trim(),
    category: input.category?.trim() || 'other',
    amount: input.amount,
    spent_at: input.spent_at || new Date().toISOString(),
    vendor: input.vendor?.trim() || null,
    assignment_note: input.note?.trim() || null,
    assignment_kind: 'job_cost',
    source: 'manual',
    assigned_by: context.user.id,
  }).select('id,project_id,label,category,amount,spent_at,vendor,assignment_note,created_at').single();
  requireDb(error, 'Could not record the expense.');
  return { expense: data, created: true };
}

export async function updateAccountingExpense(
  context: McpAuthContext,
  id: string,
  input: Partial<{
    project_id: string;
    label: string;
    category: string;
    amount: number;
    spent_at: string;
    vendor: string;
    note: string;
  }>,
) {
  requireManager(context, 'accounting');
  await requireProject(context, input.project_id);
  const patch: Row = {};
  for (const key of ['project_id', 'label', 'category', 'amount', 'spent_at', 'vendor'] as const) {
    const value = input[key];
    if (value !== undefined) patch[key] = typeof value === 'string' ? value.trim() : value;
  }
  if (input.note !== undefined) patch.assignment_note = input.note.trim();
  if (!Object.keys(patch).length) throw new McpDataError('No expense changes were provided.', 'EMPTY_UPDATE');
  const { data, error } = await supabaseAdmin().from('ezf_project_expenses')
    .update(patch)
    .eq('account_id', context.accountId)
    .eq('id', id)
    .select('id,project_id,label,category,amount,spent_at,vendor,assignment_note,created_at')
    .maybeSingle();
  requireDb(error, 'Could not update the expense.');
  if (!data) throw new McpDataError('Expense not found in this EZFlow workspace.', 'NOT_FOUND');
  return { expense: data, updated: true };
}

function referralContext(context: McpAuthContext): ReferralContext {
  return {
    user: {
      id: context.user.id,
      role: context.user.role === 'demo' ? 'member' : context.user.role,
    },
    account: {
      id: context.accountId,
      company_name: context.account.companyName,
      experience_mode: context.mode === 'demo' ? 'public_demo' : 'standard',
    },
  };
}

export const getReferrals = (context: McpAuthContext) => getReferralsOverview(referralContext(context));

export const updateReferralProgram = (context: McpAuthContext, input: Row) =>
  saveReferralProgram(referralContext(context), input);

export async function saveReferralPartner(
  context: McpAuthContext,
  input: Row & { kind: 'referrer' | 'affiliate'; id?: string },
) {
  const ctx = referralContext(context);
  if (input.kind === 'referrer') {
    return input.id
      ? updateReferralParticipant(ctx, input.id, input)
      : createReferralParticipant(ctx, input);
  }
  const affiliateInput = input.id ? input : {
    commission_type: 'percentage',
    commission_value: 10,
    qualification_trigger: 'invoice_paid',
    attribution_window_days: 30,
    ...input,
  };
  return input.id
    ? updateAffiliate(ctx, input.id, affiliateInput)
    : createAffiliate(ctx, affiliateInput);
}

async function executeDraftWrite(context: McpAuthContext, name: string, input: Row) {
  const result = await runWriteTool(context.accountId, name, input);
  if (!result.ok) throw new McpDataError(result.error, 'WRITE_FAILED');
  return result.data;
}

export async function listMarketingContent(
  context: McpAuthContext,
  input: { limit?: number; offset?: number },
) {
  const limit = pageSize(input.limit, 20);
  const offset = pageOffset(input.offset);
  const [posts, campaigns] = await Promise.all([
    supabaseAdmin().from('ezf_social_posts')
      .select('id,platform,status,body,media_url,scheduled_for,published_at,metrics,external_url,created_at', { count: 'exact' })
      .eq('account_id', context.accountId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1),
    supabaseAdmin().from('ezf_email_blasts')
      .select('id,subject,body,audience,status,recipient_count,sent_count,failed_count,created_at', { count: 'exact' })
      .eq('account_id', context.accountId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1),
  ]);
  requireDb(posts.error, 'Could not load social marketing content.');
  requireDb(campaigns.error, 'Could not load email marketing content.');
  const socialPosts = posts.data || [];
  const emailCampaigns = campaigns.data || [];
  return {
    social_posts: socialPosts,
    social_pagination: pageMeta(socialPosts, posts.count, offset),
    email_campaigns: emailCampaigns,
    email_pagination: pageMeta(emailCampaigns, campaigns.count, offset),
  };
}

export const createEmailCampaignDraft = (context: McpAuthContext, input: Row) =>
  executeDraftWrite(context, 'draft_email_campaign', input);

export const createSocialPostDraft = (context: McpAuthContext, input: Row) =>
  executeDraftWrite(context, 'draft_social_post', input);

export async function getWebProjects(
  context: McpAuthContext,
  input: { limit?: number; offset?: number },
) {
  const limit = pageSize(input.limit, 20);
  const offset = pageOffset(input.offset);
  const { data, error, count } = await supabaseAdmin().from('ezf_web_projects')
    .select('id,kind,name,status,template_id,current_version,deployment_state,deployment_url,custom_domain,domain_verified,published_at,updated_at', { count: 'exact' })
    .eq('account_id', context.accountId)
    .neq('status', 'archived')
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit - 1);
  requireDb(error, 'Could not load website projects.');
  const projects = data || [];
  return {
    projects,
    ...pageMeta(projects, count, offset),
  };
}

export async function getWebProject(context: McpAuthContext, id: string) {
  const payload = await webProjectPayload(context.accountId, id);
  if (!payload) throw new McpDataError('Website project not found in this EZFlow workspace.', 'NOT_FOUND');
  return payload;
}

export async function createWebProject(
  context: McpAuthContext,
  input: { kind: 'website' | 'funnel'; name: string; template_id?: string; brief?: Row },
) {
  requireManager(context, 'website projects');
  const baseSlug = slugifyWebProjectName(input.name);
  const sb = supabaseAdmin();
  const { data: collision, error: collisionError } = await sb.from('ezf_web_projects')
    .select('id')
    .eq('account_id', context.accountId)
    .eq('slug', baseSlug)
    .maybeSingle();
  requireDb(collisionError, 'Could not validate the website name.');
  const slug = collision ? `${baseSlug.slice(0, 70)}-${randomUUID().slice(0, 8)}` : baseSlug;
  const { data, error } = await sb.from('ezf_web_projects').insert({
    account_id: context.accountId,
    created_by: context.user.id,
    kind: input.kind,
    name: input.name.trim(),
    slug,
    template_id: input.template_id?.trim() || 'from-scratch',
    brief: input.brief || {},
  }).select('id').single();
  requireDb(error, 'Could not create the website project.');
  if (!data) throw new McpDataError('Website project could not be reloaded.', 'DATABASE_ERROR');
  return getWebProject(context, String(data.id));
}

export async function updateWebProject(
  context: McpAuthContext,
  id: string,
  input: { name?: string; brief?: Row },
) {
  requireManager(context, 'website projects');
  const project = await loadWebProject(context.accountId, id);
  if (!project) throw new McpDataError('Website project not found in this EZFlow workspace.', 'NOT_FOUND');
  const patch: Row = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.brief !== undefined) patch.brief = { ...project.brief, ...input.brief };
  if (Object.keys(patch).length === 1) throw new McpDataError('No website changes were provided.', 'EMPTY_UPDATE');
  const { error } = await supabaseAdmin().from('ezf_web_projects')
    .update(patch)
    .eq('account_id', context.accountId)
    .eq('id', id);
  requireDb(error, 'Could not update the website project.');
  return getWebProject(context, id);
}

export async function getNotifications(context: McpAuthContext) {
  const sb = supabaseAdmin();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [user, messages, estimates, invoices, leads] = await Promise.all([
    sb.from('ezf_users').select('notifications_seen_at')
      .eq('id', context.user.id).eq('account_id', context.accountId).maybeSingle(),
    sb.from('ezf_messages').select('id,customer_name,customer_phone,email_address,body,created_at')
      .eq('account_id', context.accountId).eq('direction', 'in').gte('created_at', since)
      .order('created_at', { ascending: false }).limit(15),
    sb.from('ezf_estimates').select('id,estimate_number,number,customer_name,status,accepted_at,declined_at,viewed_at,email_opened_at')
      .eq('account_id', context.accountId)
      .or(`accepted_at.gte.${since},declined_at.gte.${since},viewed_at.gte.${since},email_opened_at.gte.${since}`)
      .limit(30),
    sb.from('ezf_invoices').select('id,invoice_number,number,customer_name,status,total,paid_at,viewed_at,email_opened_at')
      .eq('account_id', context.accountId)
      .or(`paid_at.gte.${since},viewed_at.gte.${since},email_opened_at.gte.${since}`)
      .limit(30),
    sb.from('ezf_leads').select('id,name,first_name,last_name,created_at')
      .eq('account_id', context.accountId).gte('created_at', since).neq('status', 'converted')
      .order('created_at', { ascending: false }).limit(15),
  ]);
  requireDb(user.error, 'Could not load notification status.');
  requireDb(messages.error, 'Could not load message notifications.');
  requireDb(estimates.error, 'Could not load estimate notifications.');
  requireDb(invoices.error, 'Could not load invoice notifications.');
  requireDb(leads.error, 'Could not load lead notifications.');

  const items: Array<{ id: string; type: string; title: string; body: string; at: string; link: string }> = [];
  for (const row of messages.data || []) {
    const who = row.customer_name || row.customer_phone || row.email_address || 'A customer';
    items.push({ id: `msg-${row.id}`, type: 'message', title: 'New message', body: `${who}: ${String(row.body || '').slice(0, 70)}`, at: row.created_at, link: 'inbox' });
  }
  for (const row of estimates.data || []) {
    const number = row.estimate_number || row.number || '';
    const candidates = [
      row.accepted_at && { type: 'estimate_approved', title: 'Estimate approved', at: row.accepted_at },
      row.declined_at && { type: 'estimate_declined', title: 'Estimate declined', at: row.declined_at },
      row.email_opened_at && { type: 'estimate_opened', title: 'Estimate opened', at: row.email_opened_at },
      row.viewed_at && { type: 'estimate_viewed', title: 'Estimate viewed', at: row.viewed_at },
    ].filter(Boolean) as Array<{ type: string; title: string; at: string }>;
    for (const item of candidates) items.push({
      id: `${item.type}-${row.id}`,
      type: item.type,
      title: item.title,
      body: `${row.customer_name || 'A customer'} — ${number}`,
      at: item.at,
      link: 'estimates',
    });
  }
  for (const row of invoices.data || []) {
    const number = row.invoice_number || row.number || '';
    const candidates = [
      row.paid_at && { type: 'invoice_paid', title: 'Invoice paid', at: row.paid_at },
      row.email_opened_at && { type: 'invoice_opened', title: 'Invoice opened', at: row.email_opened_at },
      row.viewed_at && { type: 'invoice_viewed', title: 'Invoice viewed', at: row.viewed_at },
    ].filter(Boolean) as Array<{ type: string; title: string; at: string }>;
    for (const item of candidates) items.push({
      id: `${item.type}-${row.id}`,
      type: item.type,
      title: item.title,
      body: `${number}${row.customer_name ? ` — ${row.customer_name}` : ''}`,
      at: item.at,
      link: 'invoices',
    });
  }
  for (const row of leads.data || []) {
    const name = [row.first_name, row.last_name].filter(Boolean).join(' ').trim() || row.name || 'New lead';
    items.push({ id: `lead-${row.id}`, type: 'lead', title: 'New lead', body: name, at: row.created_at, link: 'leads' });
  }
  items.sort((a, b) => b.at.localeCompare(a.at));
  const recent = items.slice(0, 50);
  const seenAt = user.data?.notifications_seen_at || null;
  const unread = seenAt ? recent.filter((item) => item.at > seenAt).length : recent.length;
  return { notifications: recent, unread, seen_at: seenAt };
}

export async function markNotificationsSeen(context: McpAuthContext) {
  const seenAt = new Date().toISOString();
  const { data, error } = await supabaseAdmin().from('ezf_users')
    .update({ notifications_seen_at: seenAt })
    .eq('id', context.user.id)
    .eq('account_id', context.accountId)
    .select('id')
    .maybeSingle();
  requireDb(error, 'Could not mark notifications as seen.');
  if (!data) throw new McpDataError('Connected user not found.', 'NOT_FOUND');
  return { seen_at: seenAt, updated: true };
}

export async function getCrew(
  context: McpAuthContext,
  input: { limit?: number; offset?: number },
) {
  const limit = pageSize(input.limit, 30);
  const offset = pageOffset(input.offset);
  const sb = supabaseAdmin();
  const members = await sb.from('ezf_crew_members')
    .select('id,name,email,phone,role,employment_type,pay_rate_type,hourly_rate,active,notes,hired_at,pin_color,permissions,created_at,updated_at', { count: 'exact' })
    .eq('account_id', context.accountId)
    .order('name', { ascending: true })
    .range(offset, offset + limit - 1);
  requireDb(members.error, 'Could not load crew members.');
  const memberRows = members.data || [];
  const memberIds = memberRows.map((member) => member.id);
  const locations = memberIds.length
    ? await sb.from('ezf_crew_locations')
      .select('member_id,lat,lng,status,accuracy_m,speed_mps,heading_deg,updated_at')
      .eq('account_id', context.accountId)
      .in('member_id', memberIds)
    : { data: [], error: null };
  requireDb(locations.error, 'Could not load crew locations.');
  const byMember = new Map((locations.data || []).map((row) => [row.member_id, row]));
  return {
    crew: memberRows.map((member) => ({ ...member, location: byMember.get(member.id) || null })),
    ...pageMeta(memberRows, members.count, offset),
  };
}

export async function createCrewMember(
  context: McpAuthContext,
  input: {
    name: string;
    email?: string;
    phone?: string;
    role?: string;
    employment_type?: string;
    pay_rate_type?: string;
    hourly_rate?: number;
    notes?: string;
    hired_at?: string;
    permissions?: Row;
  },
) {
  requireManager(context, 'crew members');
  const { data: account, error: accountError } = await supabaseAdmin().from('ezf_accounts')
    .select('plan,extra_seats')
    .eq('id', context.accountId)
    .maybeSingle();
  requireDb(accountError, 'Could not validate available seats.');
  const { used } = await countSeatsUsed(context.accountId);
  if (!canAddSeat({
    role: context.user.role,
    plan: (account?.plan || context.account.plan) as 'solo' | 'crew' | 'pro',
    extraSeats: Number(account?.extra_seats) || 0,
    used,
  })) {
    throw new McpDataError('Seat limit reached. Add a seat in Settings → Billing before adding this crew member.', 'SEAT_LIMIT');
  }
  const { data, error } = await supabaseAdmin().from('ezf_crew_members').insert({
    account_id: context.accountId,
    name: input.name.trim(),
    email: input.email?.trim().toLowerCase() || null,
    phone: input.phone?.trim() || null,
    role: input.role?.trim() || 'crew',
    employment_type: input.employment_type?.trim() || null,
    pay_rate_type: input.pay_rate_type?.trim() || null,
    hourly_rate: input.hourly_rate ?? 0,
    notes: input.notes?.trim() || null,
    hired_at: input.hired_at || null,
    permissions: input.permissions || {},
    active: true,
  }).select('id,name,email,phone,role,employment_type,pay_rate_type,hourly_rate,active,notes,hired_at,permissions').single();
  requireDb(error, 'Could not add the crew member.');
  return { crew_member: data, created: true, login_created: false };
}

export async function updateCrewMember(
  context: McpAuthContext,
  id: string,
  input: Partial<{
    name: string;
    email: string;
    phone: string;
    role: string;
    employment_type: string;
    pay_rate_type: string;
    hourly_rate: number;
    active: boolean;
    notes: string;
    hired_at: string;
    permissions: Row;
  }>,
) {
  requireManager(context, 'crew members');
  const patch: Row = {};
  for (const key of ['name', 'email', 'phone', 'role', 'employment_type', 'pay_rate_type', 'hourly_rate', 'active', 'notes', 'hired_at', 'permissions'] as const) {
    const value = input[key];
    if (value !== undefined) patch[key] = typeof value === 'string' ? value.trim() : value;
  }
  if (!Object.keys(patch).length) throw new McpDataError('No crew changes were provided.', 'EMPTY_UPDATE');
  const { data, error } = await supabaseAdmin().from('ezf_crew_members')
    .update(patch)
    .eq('account_id', context.accountId)
    .eq('id', id)
    .select('id,name,email,phone,role,employment_type,pay_rate_type,hourly_rate,active,notes,hired_at,permissions')
    .maybeSingle();
  requireDb(error, 'Could not update the crew member.');
  if (!data) throw new McpDataError('Crew member not found in this EZFlow workspace.', 'NOT_FOUND');
  if (!crewTrackingEnabled(data.permissions)) {
    await supabaseAdmin().from('ezf_crew_locations')
      .update({ status: 'offline', updated_at: new Date().toISOString() })
      .eq('account_id', context.accountId)
      .eq('member_id', id);
  }
  return { crew_member: data, updated: true };
}

export async function getDispatchEvents(
  context: McpAuthContext,
  input: { start_at?: string; end_at?: string; limit?: number; offset?: number },
) {
  const limit = pageSize(input.limit, 30);
  const offset = pageOffset(input.offset);
  let query = supabaseAdmin().from('ezf_events')
    .select('id,title,description,starts_at,ends_at,customer_id,lead_id,assigned_to,color,location,type,phone,source,created_at', { count: 'exact' })
    .eq('account_id', context.accountId)
    .order('starts_at', { ascending: true })
    .range(offset, offset + limit - 1);
  if (input.start_at) query = query.gte('starts_at', input.start_at);
  if (input.end_at) query = query.lte('starts_at', input.end_at);
  const { data, error, count } = await query;
  requireDb(error, 'Could not load dispatch events.');
  const events = data || [];
  return { events, ...pageMeta(events, count, offset) };
}

async function requireCrewMember(context: McpAuthContext, id?: string) {
  if (!id) return;
  const { data, error } = await supabaseAdmin().from('ezf_crew_members')
    .select('id')
    .eq('account_id', context.accountId)
    .eq('id', id)
    .maybeSingle();
  requireDb(error, 'Could not validate the assigned crew member.');
  if (!data) throw new McpDataError('Assigned crew member not found in this EZFlow workspace.', 'NOT_FOUND');
}

async function requireDispatchLink(
  context: McpAuthContext,
  table: 'ezf_customers' | 'ezf_leads',
  id: string | undefined,
  label: string,
) {
  if (!id) return;
  const { data, error } = await supabaseAdmin().from(table)
    .select('id')
    .eq('account_id', context.accountId)
    .eq('id', id)
    .maybeSingle();
  requireDb(error, `Could not validate the ${label}.`);
  if (!data) throw new McpDataError(`${label} not found in this EZFlow workspace.`, 'NOT_FOUND');
}

export async function createDispatchEvent(
  context: McpAuthContext,
  input: {
    title: string;
    starts_at: string;
    ends_at?: string;
    description?: string;
    customer_id?: string;
    lead_id?: string;
    assigned_to?: string;
    location?: string;
    type?: string;
    phone?: string;
  },
) {
  await Promise.all([
    requireCrewMember(context, input.assigned_to),
    requireDispatchLink(context, 'ezf_customers', input.customer_id, 'Customer'),
    requireDispatchLink(context, 'ezf_leads', input.lead_id, 'Lead'),
  ]);
  const start = new Date(input.starts_at);
  if (Number.isNaN(start.getTime())) throw new McpDataError('starts_at is invalid.', 'INVALID_DATE');
  const end = input.ends_at ? new Date(input.ends_at) : new Date(start.getTime() + 3_600_000);
  if (Number.isNaN(end.getTime()) || end <= start) {
    throw new McpDataError('ends_at must be after starts_at.', 'INVALID_DATE');
  }
  const { data, error } = await supabaseAdmin().from('ezf_events').insert({
    account_id: context.accountId,
    title: input.title.trim(),
    starts_at: start.toISOString(),
    ends_at: end.toISOString(),
    description: input.description?.trim() || null,
    customer_id: input.customer_id || null,
    lead_id: input.lead_id || null,
    assigned_to: input.assigned_to || null,
    location: input.location?.trim() || null,
    type: input.type?.trim() || 'appointment',
    phone: input.phone?.trim() || null,
    source: 'manual',
  }).select('*').single();
  requireDb(error, 'Could not create the dispatch event.');
  const googleId = await pushEventToGoogle(context.accountId, data).catch(() => null);
  if (googleId) {
    await supabaseAdmin().from('ezf_events').update({
      external_event_id: googleId,
      external_provider: 'google',
    }).eq('account_id', context.accountId).eq('id', data.id);
  }
  return { event: data, created: true };
}

export async function updateDispatchEvent(
  context: McpAuthContext,
  id: string,
  input: Partial<{
    title: string;
    starts_at: string;
    ends_at: string;
    description: string;
    customer_id: string;
    lead_id: string;
    assigned_to: string;
    location: string;
    type: string;
    phone: string;
  }>,
) {
  await Promise.all([
    requireCrewMember(context, input.assigned_to),
    requireDispatchLink(context, 'ezf_customers', input.customer_id, 'Customer'),
    requireDispatchLink(context, 'ezf_leads', input.lead_id, 'Lead'),
  ]);
  const { data: current, error: currentError } = await supabaseAdmin().from('ezf_events')
    .select('id,starts_at,ends_at')
    .eq('account_id', context.accountId)
    .eq('id', id)
    .maybeSingle();
  requireDb(currentError, 'Could not load the dispatch event.');
  if (!current) throw new McpDataError('Dispatch event not found in this EZFlow workspace.', 'NOT_FOUND');
  const patch: Row = {};
  for (const key of ['title', 'starts_at', 'ends_at', 'description', 'customer_id', 'lead_id', 'assigned_to', 'location', 'type', 'phone'] as const) {
    const value = input[key];
    if (value !== undefined) patch[key] = typeof value === 'string' ? value.trim() : value;
  }
  if (!Object.keys(patch).length) throw new McpDataError('No dispatch changes were provided.', 'EMPTY_UPDATE');
  const start = new Date(input.starts_at || current.starts_at);
  const end = new Date(input.ends_at || current.ends_at || new Date(start.getTime() + 3_600_000).toISOString());
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new McpDataError('ends_at must be after starts_at.', 'INVALID_DATE');
  }
  if (input.starts_at) patch.starts_at = start.toISOString();
  if (input.ends_at) patch.ends_at = end.toISOString();
  const { data, error } = await supabaseAdmin().from('ezf_events')
    .update(patch)
    .eq('account_id', context.accountId)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  requireDb(error, 'Could not update the dispatch event.');
  if (!data) throw new McpDataError('Dispatch event not found in this EZFlow workspace.', 'NOT_FOUND');
  const googleId = await pushEventToGoogle(context.accountId, data).catch(() => null);
  if (googleId && googleId !== data.external_event_id) {
    await supabaseAdmin().from('ezf_events').update({
      external_event_id: googleId,
      external_provider: 'google',
    }).eq('account_id', context.accountId).eq('id', id);
  }
  return { event: data, updated: true };
}
