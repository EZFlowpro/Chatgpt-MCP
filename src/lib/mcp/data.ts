import 'server-only';

import { allocateDocNumber } from '@/lib/doc-numbering';
import { normalizeLineItems, type LineItem } from '@/lib/ez-chat/write-tools';
import { upsertCustomerFromDoc } from '@/lib/crm-api';
import { supabaseAdmin } from '@/lib/supabase';
import { dispatchWebhook } from '@/lib/webhooks';
import type { McpAuthContext } from './auth';
import { hasMcpCapability, type McpCapability } from './capabilities';

const CUSTOMER_SELECT = [
  'id', 'name', 'first_name', 'last_name', 'email', 'phone', 'address', 'city', 'state',
  'zip', 'country', 'company', 'notes', 'tags', 'source', 'ltv', 'created_at', 'updated_at',
].join(',');

const CUSTOMER_MATCH_FIELDS = [
  'id', 'name', 'email', 'phone', 'address', 'city', 'state', 'zip', 'company',
] as const;

const ESTIMATE_SELECT = [
  'id', 'number', 'estimate_number', 'title', 'customer_id', 'customer_name', 'customer_email',
  'customer_phone', 'customer_address', 'customer_city', 'customer_state', 'customer_zip',
  'project_type', 'project_description', 'line_items', 'subtotal', 'discount', 'discount_type',
  'tax_rate', 'tax_amount', 'total', 'status', 'issue_date', 'valid_until', 'internal_notes',
  'sent_at', 'viewed_at', 'accepted_at', 'declined_at', 'email_opened_at', 'created_at', 'updated_at',
].join(',');

const ESTIMATE_LIST_SELECT = [
  'id', 'number', 'estimate_number', 'title', 'customer_id', 'customer_name', 'customer_email',
  'project_type', 'subtotal', 'tax_amount', 'total', 'status', 'issue_date', 'valid_until',
  'sent_at', 'viewed_at', 'accepted_at', 'declined_at', 'created_at', 'updated_at',
].join(',');

const INVOICE_SELECT = [
  'id', 'number', 'invoice_number', 'customer_id', 'customer_name', 'customer_email',
  'customer_phone', 'customer_address', 'customer_city', 'customer_state', 'customer_zip',
  'project_type', 'project_description', 'line_items', 'subtotal', 'discount', 'discount_type',
  'tax_rate', 'tax_amount', 'total', 'amount_paid', 'balance_due', 'status', 'issue_date',
  'due_date', 'internal_notes', 'sent_at', 'viewed_at', 'accepted_at', 'declined_at', 'paid_at',
  'email_opened_at', 'last_reminder_at', 'reminder_count', 'payment_method', 'accept_card',
  'accept_crypto', 'accept_metamask', 'created_at', 'updated_at',
].join(',');

const PROJECT_SELECT = [
  'id', 'project_number', 'title', 'status', 'project_type', 'scope_of_work', 'line_items',
  'customer_id', 'customer_name', 'customer_email', 'customer_phone', 'customer_address',
  'customer_city', 'customer_state', 'customer_zip', 'source_estimate_id', 'source_invoice_id',
  'revenue', 'actual_hours', 'scheduled_start', 'scheduled_end', 'notes', 'created_at', 'updated_at',
].join(',');

export class McpDataError extends Error {
  constructor(
    message: string,
    readonly code = 'MCP_DATA_ERROR',
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'McpDataError';
  }
}

export type McpLineItemInput = {
  name: string;
  description?: string;
  quantity: number;
  unit_price: number;
};

export type DocumentDraftInput = {
  customer_id?: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  customer_address?: string;
  customer_city?: string;
  customer_state?: string;
  customer_zip?: string;
  title?: string;
  project_type?: string;
  project_description?: string;
  internal_notes?: string;
  issue_date?: string;
  valid_until?: string;
  due_date?: string;
  line_items: McpLineItemInput[];
};

export type DocumentDraftPatch = {
  line_items?: McpLineItemInput[];
  title?: string;
  project_type?: string;
  project_description?: string;
  internal_notes?: string;
  valid_until?: string;
  due_date?: string;
};

function dbError(error: { message: string } | null, fallback: string): void {
  if (error) throw new McpDataError(error.message || fallback, 'DATABASE_ERROR');
}

export function safeMcpSearchTerm(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .replace(/[,%_()"'\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function limitValue(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 20;
  return Math.min(50, Math.max(1, Math.floor(number)));
}

function offsetValue(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100_000, Math.max(0, Math.floor(number)));
}

function pagedResult<T>(records: T[], exactCount: number | null, offset: number) {
  const count = exactCount || 0;
  const returnedCount = records.length;
  const nextOffset = offset + returnedCount;
  const hasMore = nextOffset < count;
  return {
    exact_matching_count: count,
    page_record_count: returnedCount,
    is_complete_result_set: !hasMore,
    count_guidance: hasMore
      ? `This page contains ${returnedCount} of ${count} matching records. Report ${count} as the exact total; ${returnedCount} is only the current page size.`
      : `This response contains all ${count} matching records.`,
    // Retain the original keys for existing MCP clients while making the
    // authoritative total impossible to confuse with a page-size limit.
    count,
    returned_count: returnedCount,
    offset,
    has_more: hasMore,
    next_offset: hasMore ? nextOffset : null,
  };
}

function utcDateStart(value: string, label: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new McpDataError(`${label} must use YYYY-MM-DD.`, 'INVALID_DATE_RANGE');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new McpDataError(`${label} is not a valid calendar date.`, 'INVALID_DATE_RANGE');
  }
  return parsed;
}

type EstimateStatusFilter =
  | 'open' | 'outstanding' | 'pending' | 'won' | 'lost'
  | 'draft' | 'sent' | 'viewed' | 'approved' | 'converted' | 'declined';

const ESTIMATE_STATUS_GROUPS: Record<EstimateStatusFilter, string[]> = {
  open: ['sent', 'viewed'],
  outstanding: ['sent', 'viewed'],
  pending: ['sent', 'viewed'],
  won: ['approved', 'converted'],
  lost: ['declined'],
  draft: ['draft'],
  sent: ['sent'],
  viewed: ['viewed'],
  approved: ['approved'],
  converted: ['converted'],
  declined: ['declined'],
};

function estimateStatusScope(value: string | undefined) {
  if (!value) return { requestedStatus: null, matchingStatuses: null };
  const requestedStatus = value.trim().toLowerCase() as EstimateStatusFilter;
  const matchingStatuses = ESTIMATE_STATUS_GROUPS[requestedStatus];
  if (!matchingStatuses) {
    throw new McpDataError(
      'Unknown estimate status. Use open/outstanding/pending, won, lost, draft, sent, viewed, approved, converted, or declined.',
      'INVALID_STATUS',
    );
  }
  return { requestedStatus, matchingStatuses };
}

function estimateActivityBounds(input: { start_date?: string; end_date?: string; year?: number }) {
  if (input.year !== undefined && (input.start_date || input.end_date)) {
    throw new McpDataError('Use either year or start_date/end_date, not both.', 'INVALID_DATE_RANGE');
  }
  if (input.year !== undefined && (!Number.isInteger(input.year) || input.year < 2000 || input.year > 2100)) {
    throw new McpDataError('year must be a whole number from 2000 through 2100.', 'INVALID_DATE_RANGE');
  }
  const startDate = input.year !== undefined ? `${input.year}-01-01` : input.start_date;
  const endDate = input.year !== undefined ? `${input.year}-12-31` : input.end_date;
  const start = startDate ? utcDateStart(startDate, 'start_date') : null;
  const end = endDate ? utcDateStart(endDate, 'end_date') : null;
  if (start && end && start > end) {
    throw new McpDataError('start_date cannot be after end_date.', 'INVALID_DATE_RANGE');
  }
  const endExclusive = end ? new Date(end.getTime() + 86_400_000) : null;
  return {
    startDate: startDate || null,
    endDate: endDate || null,
    startIso: start?.toISOString() || null,
    endExclusiveIso: endExclusive?.toISOString() || null,
  };
}

function documentLines(raw: McpLineItemInput[]): { items: LineItem[]; subtotal: number } {
  const normalized = normalizeLineItems(raw);
  if (!normalized.items.length) {
    throw new McpDataError('At least one valid line item is required.', 'INVALID_LINE_ITEMS');
  }
  return normalized;
}

type CustomerDocumentFields = {
  customer_id: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  customer_address: string;
  customer_city: string | null;
  customer_state: string | null;
  customer_zip: string | null;
};

async function resolveDocumentCustomer(
  accountId: string,
  input: DocumentDraftInput,
): Promise<CustomerDocumentFields> {
  if (input.customer_id) {
    const { data, error } = await supabaseAdmin()
      .from('ezf_customers')
      .select('id, name, email, phone, address, city, state, zip')
      .eq('id', input.customer_id)
      .eq('account_id', accountId)
      .maybeSingle();
    dbError(error, 'Could not load the customer.');
    if (!data) throw new McpDataError('Customer not found in this EZFlow workspace.', 'NOT_FOUND');
    const fullAddress = [data.address, data.city, data.state, data.zip].filter(Boolean).join(', ');
    if (!data.name || !data.email || !data.phone || !fullAddress) {
      throw new McpDataError(
        'That customer needs a name, email, phone, and address before a money document can be drafted.',
        'INCOMPLETE_CUSTOMER',
      );
    }
    return {
      customer_id: data.id,
      customer_name: data.name,
      customer_email: data.email,
      customer_phone: data.phone,
      customer_address: data.address || fullAddress,
      customer_city: data.city ?? null,
      customer_state: data.state ?? null,
      customer_zip: data.zip ?? null,
    };
  }

  const customerName = input.customer_name?.trim();
  const customerEmail = input.customer_email?.trim();
  const customerPhone = input.customer_phone?.trim();
  const customerAddress = input.customer_address?.trim();
  const missing = [
    !customerName && 'name',
    !customerEmail && 'email',
    !customerPhone && 'phone',
    !customerAddress && 'address',
  ].filter(Boolean);
  if (missing.length || !customerName || !customerEmail || !customerPhone || !customerAddress) {
    throw new McpDataError(
      `Customer ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required to draft this document.`,
      'INCOMPLETE_CUSTOMER',
    );
  }

  const document = {
    customer_name: customerName,
    customer_email: customerEmail,
    customer_phone: customerPhone,
    customer_address: customerAddress,
    customer_city: input.customer_city?.trim() || null,
    customer_state: input.customer_state?.trim() || null,
    customer_zip: input.customer_zip?.trim() || null,
  };
  const customerId = await upsertCustomerFromDoc(accountId, document);
  if (!customerId) throw new McpDataError('Could not save or match the customer.', 'CUSTOMER_LINK_FAILED');
  return { customer_id: customerId, ...document };
}

export async function getWorkspaceOverview(context: McpAuthContext) {
  const sb = supabaseAdmin();
  const recordAreas = [
    { capability: 'customers', table: 'ezf_customers' },
    { capability: 'estimates', table: 'ezf_estimates' },
    { capability: 'invoices', table: 'ezf_invoices' },
    { capability: 'projects', table: 'ezf_projects' },
  ] as const satisfies ReadonlyArray<{
    capability: McpCapability;
    table: 'ezf_customers' | 'ezf_estimates' | 'ezf_invoices' | 'ezf_projects';
  }>;
  const enabledRecordAreas = recordAreas.filter(({ capability }) => (
    hasMcpCapability(context, capability)
  ));
  const counts = await Promise.all(enabledRecordAreas.map(async ({ table }) => {
    const { count, error } = await sb
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('account_id', context.accountId);
    dbError(error, `Could not count ${table}.`);
    return count || 0;
  }));
  const records = Object.fromEntries(enabledRecordAreas.map(({ capability }, index) => (
    [capability, counts[index]]
  )));
  return {
    workspace: {
      id: context.account.id,
      company_name: context.account.companyName,
      plan: context.account.plan,
      status: context.account.status,
    },
    connected_user: {
      id: context.user.id,
      name: context.user.fullName,
      email: context.user.email,
      role: context.user.role,
    },
    records,
    safety: {
      access_mode: context.mode === 'demo' ? 'read_only_sample_data' : 'workspace',
      read_only: context.mode === 'demo',
      sample_data_only: context.mode === 'demo',
      trial_expires_at: context.demoExpiresAt,
      draft_only_documents: true,
      can_send_documents: false,
      can_delete_records: false,
      can_collect_payments: false,
      granted_areas: context.capabilities,
    },
  };
}

export async function searchCustomers(
  context: McpAuthContext,
  input: { query?: string; limit?: number; offset?: number },
) {
  const term = safeMcpSearchTerm(input.query);
  const limit = limitValue(input.limit);
  const offset = offsetValue(input.offset);
  let query = supabaseAdmin()
    .from('ezf_customers')
    .select(CUSTOMER_SELECT, { count: 'exact' })
    .eq('account_id', context.accountId)
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (term) {
    query = query.or(
      ['name', 'email', 'phone', 'company', 'address', 'city', 'state', 'zip']
        .map((field) => `${field}.ilike.%${term}%`)
        .join(','),
    );
  }
  const { data, error, count } = await query;
  dbError(error, 'Could not search customers.');
  const customers = data || [];
  return { customers, ...pagedResult(customers, count, offset) };
}

type CustomerMatch = Record<(typeof CUSTOMER_MATCH_FIELDS)[number], string | null>;

function normalizedCustomerText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizedCustomerPhone(value: unknown): string {
  if (typeof value !== 'string') return '';
  const digits = value.replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
}

function customerMatchesIdentity(
  customer: CustomerMatch,
  input: { name?: string; email?: string; phone?: string; address?: string },
): boolean {
  const name = normalizedCustomerText(input.name);
  const email = input.email?.trim().toLowerCase() || '';
  const phone = normalizedCustomerPhone(input.phone);
  const address = normalizedCustomerText(input.address);
  return Boolean(
    (name && normalizedCustomerText(customer.name) === name)
      || (email && customer.email?.trim().toLowerCase() === email)
      || (phone.length >= 7 && normalizedCustomerPhone(customer.phone) === phone)
      || (address && normalizedCustomerText(customer.address) === address),
  );
}

function customerMatchView(customer: Record<string, unknown>): CustomerMatch {
  return Object.fromEntries(CUSTOMER_MATCH_FIELDS.map((field) => [
    field,
    typeof customer[field] === 'string' ? customer[field] : null,
  ])) as CustomerMatch;
}

async function findCustomerMatches(
  context: McpAuthContext,
  input: { name?: string; email?: string; phone?: string; address?: string },
): Promise<CustomerMatch[]> {
  const phone = normalizedCustomerPhone(input.phone);
  const probes = [
    input.email?.trim(),
    phone.length >= 7 ? phone.slice(-4) : undefined,
    input.name?.trim(),
    input.address?.trim(),
  ].filter((value): value is string => Boolean(value && value.length >= 2));
  const uniqueProbes = [...new Set(probes)];
  if (!uniqueProbes.length) return [];

  const pages = await Promise.all(uniqueProbes.map((query) => (
    searchCustomers(context, { query, limit: 50, offset: 0 })
  )));
  const possible = new Map<string, CustomerMatch>();
  for (const page of pages) {
    for (const customer of page.customers as unknown as Array<Record<string, unknown>>) {
      const match = customerMatchView(customer);
      if (customerMatchesIdentity(match, input) && match.id) {
        possible.set(match.id, match);
      }
    }
  }
  return [...possible.values()].slice(0, 20);
}

export async function getCustomer(context: McpAuthContext, id: string) {
  const { data, error } = await supabaseAdmin()
    .from('ezf_customers')
    .select(CUSTOMER_SELECT)
    .eq('id', id)
    .eq('account_id', context.accountId)
    .maybeSingle();
  dbError(error, 'Could not load the customer.');
  if (!data) throw new McpDataError('Customer not found in this EZFlow workspace.', 'NOT_FOUND');
  return { customer: data };
}

export async function createCustomer(
  context: McpAuthContext,
  input: {
    name: string;
    email: string;
    phone: string;
    address: string;
    city?: string;
    state?: string;
    zip?: string;
    country?: string;
    company?: string;
    notes?: string;
    tags?: string[];
    confirmed_new?: boolean;
  },
) {
  const sb = supabaseAdmin();
  if (!input.confirmed_new) {
    const matches = await findCustomerMatches(context, input);
    if (matches.length) {
      throw new McpDataError(
        'Possible existing customer records were found. Ask the user which customer they mean, or whether this is a genuinely new customer.',
        'CUSTOMER_MATCH_REQUIRES_CONFIRMATION',
        {
          match_count: matches.length,
          matches,
          required_action: {
            existing_customer: 'Use the ID of the customer the user selects; do not create another record.',
            new_customer: 'Only after the user explicitly confirms this is a new customer, retry create_customer with confirmed_new=true.',
          },
        },
      );
    }
  }

  const insert = {
    account_id: context.accountId,
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    phone: input.phone.trim(),
    address: input.address.trim(),
    city: input.city?.trim() || null,
    state: input.state?.trim() || null,
    zip: input.zip?.trim() || null,
    country: input.country?.trim() || null,
    company: input.company?.trim() || null,
    notes: input.notes?.trim() || null,
    tags: input.tags || [],
    source: 'mcp',
  };
  const { data, error } = await sb
    .from('ezf_customers')
    .insert(insert)
    .select(CUSTOMER_SELECT)
    .single();
  dbError(error, 'Could not create the customer.');
  await dispatchWebhook(
    context.accountId,
    'customer.created',
    (data || {}) as Record<string, unknown>,
  ).catch(() => null);
  return { customer: data, created: true };
}

export async function updateCustomer(
  context: McpAuthContext,
  id: string,
  input: Partial<{
    name: string;
    email: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    zip: string;
    country: string;
    company: string;
    notes: string;
    tags: string[];
  }>,
) {
  const allowed = [
    'name', 'email', 'phone', 'address', 'city', 'state', 'zip', 'country', 'company', 'notes', 'tags',
  ] as const;
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    const value = input[key];
    if (value !== undefined) patch[key] = typeof value === 'string' ? value.trim() : value;
  }
  if (!Object.keys(patch).length) throw new McpDataError('No customer changes were provided.', 'EMPTY_UPDATE');

  const { data, error } = await supabaseAdmin()
    .from('ezf_customers')
    .update(patch)
    .eq('id', id)
    .eq('account_id', context.accountId)
    .select(CUSTOMER_SELECT)
    .maybeSingle();
  dbError(error, 'Could not update the customer.');
  if (!data) throw new McpDataError('Customer not found in this EZFlow workspace.', 'NOT_FOUND');
  return { customer: data, updated: true };
}

async function searchDocuments(
  context: McpAuthContext,
  kind: 'estimate' | 'invoice',
  input: {
    query?: string;
    status?: string;
    activity?: 'created' | 'sent';
    start_date?: string;
    end_date?: string;
    year?: number;
    limit?: number;
    offset?: number;
  },
) {
  const isEstimate = kind === 'estimate';
  const table = isEstimate ? 'ezf_estimates' : 'ezf_invoices';
  const select = isEstimate ? ESTIMATE_LIST_SELECT : INVOICE_SELECT;
  const term = safeMcpSearchTerm(input.query);
  // Estimate browsing always uses one compact 50-record page. This prevents
  // an AI client from turning a self-selected five-row preview into "5 total."
  const limit = isEstimate ? 50 : limitValue(input.limit);
  const offset = offsetValue(input.offset);
  const activity = isEstimate ? input.activity : undefined;
  const statusScope = isEstimate
    ? estimateStatusScope(input.status)
    : { requestedStatus: input.status || null, matchingStatuses: null };
  const bounds = isEstimate && (input.start_date || input.end_date || input.year !== undefined)
    ? estimateActivityBounds(input)
    : { startDate: null, endDate: null, startIso: null, endExclusiveIso: null };
  let query = supabaseAdmin()
    .from(table)
    .select(select, { count: 'exact' })
    .eq('account_id', context.accountId)
    .is('archived_at', null)
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (isEstimate && statusScope.matchingStatuses) {
    query = query.in('status', statusScope.matchingStatuses);
  } else if (!isEstimate && input.status === 'overdue') {
    // Match the accounting rollup: an open invoice is overdue once its due
    // date has passed, even when its stored status was never flipped to
    // 'overdue'. A bill due today stays current through the end of today.
    const today = new Date().toISOString().slice(0, 10);
    query = query
      .not('status', 'in', '(draft,void,voided,cancelled,canceled,paid)')
      .or(`status.eq.overdue,due_date.lt.${today}`);
  } else if (!isEstimate && input.status) {
    query = query.eq('status', input.status);
  }
  if (activity === 'sent') query = query.not('sent_at', 'is', null);
  const activityDateField = activity === 'sent' ? 'sent_at' : 'created_at';
  if (bounds.startIso) query = query.gte(activityDateField, bounds.startIso);
  if (bounds.endExclusiveIso) query = query.lt(activityDateField, bounds.endExclusiveIso);
  if (term) {
    const fields = isEstimate
      ? ['number', 'estimate_number', 'title', 'customer_name', 'project_type']
      : ['number', 'invoice_number', 'customer_name', 'project_type'];
    query = query.or(fields.map((field) => `${field}.ilike.%${term}%`).join(','));
  }
  const { data, error, count } = await query;
  dbError(error, `Could not search ${kind}s.`);
  const records = data || [];
  return {
    ...pagedResult(records, count, offset),
    query_scope: {
      requested_status: statusScope.requestedStatus,
      matching_current_statuses: statusScope.matchingStatuses,
      activity: activity || null,
      start_date: bounds.startDate,
      end_date: bounds.endDate,
      year: input.year || null,
    },
    [`${kind}s`]: records,
  };
}

export const searchEstimates = (
  context: McpAuthContext,
  input: {
    query?: string;
    status?: string;
    activity?: 'created' | 'sent';
    start_date?: string;
    end_date?: string;
    year?: number;
    limit?: number;
    offset?: number;
  },
) => searchDocuments(context, 'estimate', input);

export async function summarizeEstimates(
  context: McpAuthContext,
  input: { start_date?: string; end_date?: string; year?: number; status?: string },
) {
  const { startDate, endDate, startIso, endExclusiveIso } = estimateActivityBounds(input);
  const statusScope = estimateStatusScope(input.status);
  const sb = supabaseAdmin();
  const countQuery = () => sb
    .from('ezf_estimates')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', context.accountId)
    .is('archived_at', null);

  let activeTotalQuery = countQuery();
  let createdInPeriodQuery = countQuery();
  let sentInPeriodQuery = countQuery().not('sent_at', 'is', null);
  let latestSentQuery = sb
    .from('ezf_estimates')
    .select(ESTIMATE_SELECT)
    .eq('account_id', context.accountId)
    .is('archived_at', null)
    .not('sent_at', 'is', null)
    .order('sent_at', { ascending: false })
    .limit(1);

  if (statusScope.matchingStatuses) {
    activeTotalQuery = activeTotalQuery.in('status', statusScope.matchingStatuses);
    createdInPeriodQuery = createdInPeriodQuery.in('status', statusScope.matchingStatuses);
    sentInPeriodQuery = sentInPeriodQuery.in('status', statusScope.matchingStatuses);
    latestSentQuery = latestSentQuery.in('status', statusScope.matchingStatuses);
  }

  if (startIso) {
    createdInPeriodQuery = createdInPeriodQuery.gte('created_at', startIso);
    sentInPeriodQuery = sentInPeriodQuery.gte('sent_at', startIso);
    latestSentQuery = latestSentQuery.gte('sent_at', startIso);
  }
  if (endExclusiveIso) {
    createdInPeriodQuery = createdInPeriodQuery.lt('created_at', endExclusiveIso);
    sentInPeriodQuery = sentInPeriodQuery.lt('sent_at', endExclusiveIso);
    latestSentQuery = latestSentQuery.lt('sent_at', endExclusiveIso);
  }

  const [activeTotal, createdInPeriod, sentInPeriod, latestSent] = await Promise.all([
    activeTotalQuery,
    createdInPeriodQuery,
    sentInPeriodQuery,
    latestSentQuery.maybeSingle(),
  ]);
  dbError(activeTotal.error, 'Could not count estimates.');
  dbError(createdInPeriod.error, 'Could not count estimates created in the requested period.');
  dbError(sentInPeriod.error, 'Could not count estimates sent in the requested period.');
  dbError(latestSent.error, 'Could not load the most recently sent estimate.');

  return {
    period: {
      start_date: startDate,
      end_date: endDate,
      year: input.year || null,
      all_time: !startDate && !endDate,
      timezone: 'UTC',
    },
    status_scope: {
      requested_status: statusScope.requestedStatus,
      matching_current_statuses: statusScope.matchingStatuses,
    },
    counts: {
      active_total: activeTotal.count || 0,
      created_in_period: createdInPeriod.count || 0,
      sent_in_period: sentInPeriod.count || 0,
    },
    latest_sent_estimate: latestSent.data || null,
  };
}

export const searchInvoices = (
  context: McpAuthContext,
  input: { query?: string; status?: string; limit?: number; offset?: number },
) => searchDocuments(context, 'invoice', input);

export async function summarizeInvoices(
  context: McpAuthContext,
  input: { start_date?: string; end_date?: string },
) {
  const { startIso, endExclusiveIso } = estimateActivityBounds(input);
  const sb = supabaseAdmin();
  const countQuery = () => sb
    .from('ezf_invoices')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', context.accountId)
    .is('archived_at', null);

  const activeTotalQuery = countQuery();
  let createdInPeriodQuery = countQuery();
  let sentInPeriodQuery = countQuery().not('sent_at', 'is', null);
  let paidInPeriodQuery = countQuery().not('paid_at', 'is', null);
  let latestSentQuery = sb
    .from('ezf_invoices')
    .select(INVOICE_SELECT)
    .eq('account_id', context.accountId)
    .is('archived_at', null)
    .not('sent_at', 'is', null)
    .order('sent_at', { ascending: false })
    .limit(1);
  let latestPaidQuery = sb
    .from('ezf_invoices')
    .select(INVOICE_SELECT)
    .eq('account_id', context.accountId)
    .is('archived_at', null)
    .not('paid_at', 'is', null)
    .order('paid_at', { ascending: false })
    .limit(1);

  if (startIso) {
    createdInPeriodQuery = createdInPeriodQuery.gte('created_at', startIso);
    sentInPeriodQuery = sentInPeriodQuery.gte('sent_at', startIso);
    paidInPeriodQuery = paidInPeriodQuery.gte('paid_at', startIso);
    latestSentQuery = latestSentQuery.gte('sent_at', startIso);
    latestPaidQuery = latestPaidQuery.gte('paid_at', startIso);
  }
  if (endExclusiveIso) {
    createdInPeriodQuery = createdInPeriodQuery.lt('created_at', endExclusiveIso);
    sentInPeriodQuery = sentInPeriodQuery.lt('sent_at', endExclusiveIso);
    paidInPeriodQuery = paidInPeriodQuery.lt('paid_at', endExclusiveIso);
    latestSentQuery = latestSentQuery.lt('sent_at', endExclusiveIso);
    latestPaidQuery = latestPaidQuery.lt('paid_at', endExclusiveIso);
  }

  const [activeTotal, createdInPeriod, sentInPeriod, paidInPeriod, latestSent, latestPaid] =
    await Promise.all([
      activeTotalQuery,
      createdInPeriodQuery,
      sentInPeriodQuery,
      paidInPeriodQuery,
      latestSentQuery.maybeSingle(),
      latestPaidQuery.maybeSingle(),
    ]);
  dbError(activeTotal.error, 'Could not count invoices.');
  dbError(createdInPeriod.error, 'Could not count invoices created in the requested period.');
  dbError(sentInPeriod.error, 'Could not count invoices sent in the requested period.');
  dbError(paidInPeriod.error, 'Could not count invoices paid in the requested period.');
  dbError(latestSent.error, 'Could not load the most recently sent invoice.');
  dbError(latestPaid.error, 'Could not load the most recently paid invoice.');

  return {
    period: {
      start_date: input.start_date || null,
      end_date: input.end_date || null,
      all_time: !input.start_date && !input.end_date,
      timezone: 'UTC',
    },
    counts: {
      active_total: activeTotal.count || 0,
      created_in_period: createdInPeriod.count || 0,
      sent_in_period: sentInPeriod.count || 0,
      paid_in_period: paidInPeriod.count || 0,
    },
    latest_sent_invoice: latestSent.data || null,
    latest_paid_invoice: latestPaid.data || null,
  };
}

async function getDocument(context: McpAuthContext, kind: 'estimate' | 'invoice', id: string) {
  const isEstimate = kind === 'estimate';
  const { data, error } = await supabaseAdmin()
    .from(isEstimate ? 'ezf_estimates' : 'ezf_invoices')
    .select(isEstimate ? ESTIMATE_SELECT : INVOICE_SELECT)
    .eq('id', id)
    .eq('account_id', context.accountId)
    .maybeSingle();
  dbError(error, `Could not load the ${kind}.`);
  if (!data) throw new McpDataError(`${kind[0].toUpperCase()}${kind.slice(1)} not found in this EZFlow workspace.`, 'NOT_FOUND');
  return { [kind]: data };
}

export const getEstimate = (context: McpAuthContext, id: string) => getDocument(context, 'estimate', id);
export const getInvoice = (context: McpAuthContext, id: string) => getDocument(context, 'invoice', id);

async function createDocumentDraft(
  context: McpAuthContext,
  kind: 'estimate' | 'invoice',
  input: DocumentDraftInput,
) {
  const customer = await resolveDocumentCustomer(context.accountId, input);
  const { items, subtotal } = documentLines(input.line_items);
  const { number } = await allocateDocNumber(context.accountId, kind);
  const isEstimate = kind === 'estimate';
  const insert: Record<string, unknown> = {
    account_id: context.accountId,
    ...customer,
    number,
    line_items: items,
    subtotal,
    total: subtotal,
    status: 'draft',
    project_type: input.project_type?.trim() || null,
    project_description: input.project_description?.trim() || null,
    internal_notes: input.internal_notes?.trim() || null,
    issue_date: input.issue_date || null,
  };
  if (isEstimate) {
    insert.estimate_number = number;
    insert.title = input.title?.trim() || null;
    insert.valid_until = input.valid_until || null;
  } else {
    insert.invoice_number = number;
    insert.due_date = input.due_date || null;
    insert.amount_paid = 0;
    insert.balance_due = subtotal;
  }

  const { data, error } = await supabaseAdmin()
    .from(isEstimate ? 'ezf_estimates' : 'ezf_invoices')
    .insert(insert)
    .select(isEstimate ? ESTIMATE_SELECT : INVOICE_SELECT)
    .single();
  dbError(error, `Could not create the draft ${kind}.`);
  await dispatchWebhook(
    context.accountId,
    isEstimate ? 'estimate.created' : 'invoice.created',
    (data || {}) as Record<string, unknown>,
  ).catch(() => null);
  return { [kind]: data, created: true, draft_only: true };
}

export const createEstimateDraft = (context: McpAuthContext, input: DocumentDraftInput) =>
  createDocumentDraft(context, 'estimate', input);
export const createInvoiceDraft = (context: McpAuthContext, input: DocumentDraftInput) =>
  createDocumentDraft(context, 'invoice', input);

async function updateDocumentDraft(
  context: McpAuthContext,
  kind: 'estimate' | 'invoice',
  id: string,
  input: DocumentDraftPatch,
) {
  const isEstimate = kind === 'estimate';
  const table = isEstimate ? 'ezf_estimates' : 'ezf_invoices';
  const { data: current, error: currentError } = await supabaseAdmin()
    .from(table)
    .select('id, status, amount_paid')
    .eq('id', id)
    .eq('account_id', context.accountId)
    .maybeSingle();
  dbError(currentError, `Could not load the ${kind}.`);
  if (!current) throw new McpDataError(`${kind[0].toUpperCase()}${kind.slice(1)} not found in this EZFlow workspace.`, 'NOT_FOUND');
  if (current.status !== 'draft') {
    throw new McpDataError(
      `Only draft ${kind}s can be changed through an AI connection. Open EZFlow to edit this ${kind}.`,
      'NOT_DRAFT',
    );
  }

  const patch: Record<string, unknown> = {};
  if (input.line_items) {
    const { items, subtotal } = documentLines(input.line_items);
    patch.line_items = items;
    patch.subtotal = subtotal;
    patch.total = subtotal;
    if (!isEstimate) {
      const paid = Number(current.amount_paid) || 0;
      patch.balance_due = Math.max(0, subtotal - paid);
    }
  }
  if (isEstimate && input.title !== undefined) patch.title = input.title.trim();
  if (input.project_type !== undefined) patch.project_type = input.project_type.trim();
  if (input.project_description !== undefined) patch.project_description = input.project_description.trim();
  if (input.internal_notes !== undefined) patch.internal_notes = input.internal_notes.trim();
  if (isEstimate && input.valid_until !== undefined) patch.valid_until = input.valid_until;
  if (!isEstimate && input.due_date !== undefined) patch.due_date = input.due_date;
  if (!Object.keys(patch).length) throw new McpDataError('No document changes were provided.', 'EMPTY_UPDATE');

  const { data, error } = await supabaseAdmin()
    .from(table)
    .update(patch)
    .eq('id', id)
    .eq('account_id', context.accountId)
    .eq('status', 'draft')
    .select(isEstimate ? ESTIMATE_SELECT : INVOICE_SELECT)
    .maybeSingle();
  dbError(error, `Could not update the draft ${kind}.`);
  if (!data) throw new McpDataError(`The draft ${kind} changed before this update could be saved.`, 'STALE_DOCUMENT');
  return { [kind]: data, updated: true, draft_only: true };
}

export const updateEstimateDraft = (
  context: McpAuthContext,
  id: string,
  input: DocumentDraftPatch,
) => updateDocumentDraft(context, 'estimate', id, input);
export const updateInvoiceDraft = (
  context: McpAuthContext,
  id: string,
  input: DocumentDraftPatch,
) => updateDocumentDraft(context, 'invoice', id, input);

export async function searchProjects(
  context: McpAuthContext,
  input: { query?: string; status?: string; limit?: number; offset?: number },
) {
  const term = safeMcpSearchTerm(input.query);
  const limit = limitValue(input.limit);
  const offset = offsetValue(input.offset);
  let query = supabaseAdmin()
    .from('ezf_projects')
    .select(PROJECT_SELECT, { count: 'exact' })
    .eq('account_id', context.accountId)
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (input.status) query = query.eq('status', input.status);
  if (term) {
    query = query.or(
      ['project_number', 'title', 'customer_name', 'project_type']
        .map((field) => `${field}.ilike.%${term}%`)
        .join(','),
    );
  }
  const { data, error, count } = await query;
  dbError(error, 'Could not search projects.');
  const projects = data || [];
  return { projects, ...pagedResult(projects, count, offset) };
}

export async function getProject(context: McpAuthContext, id: string) {
  const { data, error } = await supabaseAdmin()
    .from('ezf_projects')
    .select(PROJECT_SELECT)
    .eq('id', id)
    .eq('account_id', context.accountId)
    .maybeSingle();
  dbError(error, 'Could not load the project.');
  if (!data) throw new McpDataError('Project not found in this EZFlow workspace.', 'NOT_FOUND');
  return { project: data };
}

async function projectCustomer(accountId: string, customerId?: string) {
  if (!customerId) return {};
  const { data, error } = await supabaseAdmin()
    .from('ezf_customers')
    .select('id, name, email, phone, address, city, state, zip')
    .eq('id', customerId)
    .eq('account_id', accountId)
    .maybeSingle();
  dbError(error, 'Could not load the project customer.');
  if (!data) throw new McpDataError('Customer not found in this EZFlow workspace.', 'NOT_FOUND');
  return {
    customer_id: data.id,
    customer_name: data.name,
    customer_email: data.email,
    customer_phone: data.phone,
    customer_address: data.address,
    customer_city: data.city,
    customer_state: data.state,
    customer_zip: data.zip,
  };
}

export type ProjectInput = {
  title: string;
  customer_id?: string;
  project_type?: string;
  scope_of_work?: string;
  notes?: string;
  revenue?: number;
  actual_hours?: number;
  scheduled_start?: string;
  scheduled_end?: string;
  line_items?: McpLineItemInput[];
};

export async function createProject(context: McpAuthContext, input: ProjectInput) {
  const customer = await projectCustomer(context.accountId, input.customer_id);
  const { count, error: countError } = await supabaseAdmin()
    .from('ezf_projects')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', context.accountId);
  dbError(countError, 'Could not allocate a project number.');
  const insert: Record<string, unknown> = {
    account_id: context.accountId,
    project_number: `PRJ-${1001 + (count || 0)}`,
    title: input.title.trim(),
    status: 'active',
    project_type: input.project_type?.trim() || null,
    scope_of_work: input.scope_of_work?.trim() || null,
    notes: input.notes?.trim() || null,
    revenue: input.revenue ?? 0,
    actual_hours: input.actual_hours ?? null,
    scheduled_start: input.scheduled_start || null,
    scheduled_end: input.scheduled_end || null,
    line_items: input.line_items ? normalizeLineItems(input.line_items).items : [],
    ...customer,
  };
  const { data, error } = await supabaseAdmin()
    .from('ezf_projects')
    .insert(insert)
    .select(PROJECT_SELECT)
    .single();
  dbError(error, 'Could not create the project.');
  await dispatchWebhook(
    context.accountId,
    'project.created',
    (data || {}) as Record<string, unknown>,
  ).catch(() => null);
  return { project: data, created: true };
}

export async function updateProject(
  context: McpAuthContext,
  id: string,
  input: Partial<ProjectInput>,
) {
  const allowed = [
    'title', 'project_type', 'scope_of_work', 'notes', 'revenue', 'actual_hours',
    'scheduled_start', 'scheduled_end',
  ] as const;
  const patch: Record<string, unknown> = {};
  for (const key of allowed) {
    const value = input[key];
    if (value !== undefined) patch[key] = typeof value === 'string' ? value.trim() : value;
  }
  if (input.line_items !== undefined) patch.line_items = normalizeLineItems(input.line_items).items;
  if (input.customer_id !== undefined) {
    Object.assign(patch, await projectCustomer(context.accountId, input.customer_id));
  }
  if (!Object.keys(patch).length) throw new McpDataError('No project changes were provided.', 'EMPTY_UPDATE');

  const { data, error } = await supabaseAdmin()
    .from('ezf_projects')
    .update(patch)
    .eq('id', id)
    .eq('account_id', context.accountId)
    .select(PROJECT_SELECT)
    .maybeSingle();
  dbError(error, 'Could not update the project.');
  if (!data) throw new McpDataError('Project not found in this EZFlow workspace.', 'NOT_FOUND');
  return { project: data, updated: true };
}
