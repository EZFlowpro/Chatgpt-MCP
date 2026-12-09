import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  dispatchWebhook: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/webhooks', () => ({ dispatchWebhook: mocks.dispatchWebhook }));
vi.mock('@/lib/doc-numbering', () => ({ allocateDocNumber: vi.fn() }));
vi.mock('@/lib/crm-api', () => ({ upsertCustomerFromDoc: vi.fn() }));

import {
  createCustomer,
  getCustomer,
  getWorkspaceOverview,
  McpDataError,
  safeMcpSearchTerm,
  searchCustomers,
  searchEstimates,
  searchInvoices,
  summarizeEstimates,
} from './data';
import type { McpAuthContext } from './auth';

const context = {
  mode: 'workspace',
  accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  authUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  clientId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  clientName: 'Test client',
  capabilities: ['customers', 'estimates', 'invoices', 'projects', 'dashboard_accounting', 'crew_dispatch', 'referrals_marketing', 'website_development', 'notifications'],
  demoTrialId: null,
  demoExpiresAt: null,
  user: { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', email: 'a@example.com', fullName: 'A', role: 'owner' },
  account: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', companyName: 'A Co', plan: 'pro', status: 'active', trialEndsAt: null },
} satisfies McpAuthContext;

beforeEach(() => {
  mocks.from.mockReset();
  mocks.dispatchWebhook.mockReset();
  mocks.dispatchWebhook.mockResolvedValue(undefined);
});

describe('MCP data boundary', () => {
  it('removes PostgREST filter control characters from search input', () => {
    expect(safeMcpSearchTerm('  Jane%),account_id.eq.attacker  ')).toBe('Jane account id.eq.attacker');
  });

  it('always scopes a record lookup to the OAuth account', async () => {
    const eqCalls: Array<[string, unknown]> = [];
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((key: string, value: unknown) => {
        eqCalls.push([key, value]);
        return query;
      }),
      maybeSingle: vi.fn(async () => ({
        data: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Jane' },
        error: null,
      })),
    };
    mocks.from.mockReturnValue(query);

    await getCustomer(context, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');

    expect(mocks.from).toHaveBeenCalledWith('ezf_customers');
    expect(eqCalls).toEqual([
      ['id', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'],
      ['account_id', context.accountId],
    ]);
  });

  it('searches customer contact and address fields for safe disambiguation', async () => {
    const result = { data: [], count: 0, error: null };
    const query: Record<string, ReturnType<typeof vi.fn>> & {
      then?: (resolve: (value: typeof result) => unknown) => unknown;
    } = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      order: vi.fn(() => query),
      range: vi.fn(() => query),
      or: vi.fn(() => query),
    };
    query.then = (resolve) => Promise.resolve(resolve(result));
    mocks.from.mockReturnValue(query);

    await searchCustomers(context, { query: '12 Main St' });

    expect(query.eq).toHaveBeenCalledWith('account_id', context.accountId);
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining('address.ilike.%12 Main St%'));
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining('city.ilike.%12 Main St%'));
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining('state.ilike.%12 Main St%'));
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining('zip.ilike.%12 Main St%'));
  });

  it('returns structured possible matches before creating a duplicate customer', async () => {
    const matchingCustomer = {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      name: 'Jane Smith',
      email: 'old-email@example.com',
      phone: '+1 (555) 123-4567',
      address: '12 Main Street',
      city: 'Boston',
      state: 'MA',
      zip: '02108',
      company: null,
    };
    const secondMatchingCustomer = {
      ...matchingCustomer,
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      email: 'jane.smith@example.com',
      phone: '555-999-0000',
      address: '44 Other Street',
    };
    const results = [
      { data: [], count: 0, error: null },
      { data: [matchingCustomer, secondMatchingCustomer], count: 2, error: null },
      { data: [matchingCustomer], count: 1, error: null },
      { data: [], count: 0, error: null },
    ];
    const builders: Array<Record<string, ReturnType<typeof vi.fn>>> = [];
    mocks.from.mockImplementation(() => {
      const result = results[builders.length];
      const query: Record<string, ReturnType<typeof vi.fn>> & {
        then?: (resolve: (value: typeof result) => unknown) => unknown;
      } = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        order: vi.fn(() => query),
        range: vi.fn(() => query),
        or: vi.fn(() => query),
      };
      query.then = (resolve) => Promise.resolve(resolve(result));
      builders.push(query);
      return query;
    });

    let failure: McpDataError | undefined;
    try {
      await createCustomer(context, {
        name: 'Jane Smith',
        email: 'jane.new@example.com',
        phone: '555-123-4567',
        address: '99 New Road',
      });
    } catch (error) {
      failure = error as McpDataError;
    }

    expect(failure).toMatchObject({
      code: 'CUSTOMER_MATCH_REQUIRES_CONFIRMATION',
      details: {
        match_count: 2,
        matches: [matchingCustomer, secondMatchingCustomer],
      },
    });
    expect(failure?.details?.required_action).toMatchObject({
      existing_customer: expect.stringContaining('Use the ID'),
      new_customer: expect.stringContaining('confirmed_new=true'),
    });
    expect(mocks.from).toHaveBeenCalledTimes(4);
  });

  it('creates a separately confirmed new customer without repeating the match check', async () => {
    const customer = {
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      name: 'Jane Smith',
      email: 'jane.new@example.com',
      phone: '555-123-4567',
      address: '99 New Road',
    };
    const query = {
      insert: vi.fn(() => query),
      select: vi.fn(() => query),
      single: vi.fn(async () => ({ data: customer, error: null })),
    };
    mocks.from.mockReturnValue(query);

    const result = await createCustomer(context, {
      name: 'Jane Smith',
      email: 'jane.new@example.com',
      phone: '555-123-4567',
      address: '99 New Road',
      confirmed_new: true,
    });

    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(query.insert).toHaveBeenCalledWith(expect.objectContaining({
      account_id: context.accountId,
      email: 'jane.new@example.com',
      source: 'mcp',
    }));
    expect(result).toEqual({ customer, created: true });
    expect(mocks.dispatchWebhook).toHaveBeenCalledWith(
      context.accountId,
      'customer.created',
      customer,
    );
  });

  it('does not disclose record counts from disabled consent areas', async () => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      then: (resolve: (value: { count: number; error: null }) => unknown) => (
        Promise.resolve(resolve({ count: 6, error: null }))
      ),
    };
    mocks.from.mockReturnValue(query);
    const restrictedContext = { ...context, capabilities: ['estimates'] } satisfies McpAuthContext;

    const result = await getWorkspaceOverview(restrictedContext);

    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith('ezf_estimates');
    expect(result.records).toEqual({ estimates: 6 });
    expect(result.safety.granted_areas).toEqual(['estimates']);
  });

  it('returns exact estimate activity counts and sent timestamps for an inclusive date range', async () => {
    const builders: Array<Record<string, ReturnType<typeof vi.fn>>> = [];
    const results = [
      { count: 36, data: null, error: null },
      { count: 6, data: null, error: null },
      { count: 8, data: null, error: null },
      {
        count: null,
        data: { estimate_number: 'EST-10068', sent_at: '2026-08-04T18:59:08.447Z' },
        error: null,
      },
    ];
    mocks.from.mockImplementation(() => {
      const result = results[builders.length];
      const query: Record<string, ReturnType<typeof vi.fn>> & {
        then?: (resolve: (value: typeof result) => unknown) => unknown;
      } = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        is: vi.fn(() => query),
        not: vi.fn(() => query),
        gte: vi.fn(() => query),
        lt: vi.fn(() => query),
        order: vi.fn(() => query),
        limit: vi.fn(() => query),
        maybeSingle: vi.fn(async () => result),
      };
      query.then = (resolve) => Promise.resolve(resolve(result));
      builders.push(query);
      return query;
    });

    const result = await summarizeEstimates(context, {
      start_date: '2026-08-01',
      end_date: '2026-08-31',
    });

    expect(result).toMatchObject({
      period: {
        start_date: '2026-08-01',
        end_date: '2026-08-31',
        all_time: false,
      },
      counts: { active_total: 36, created_in_period: 6, sent_in_period: 8 },
      latest_sent_estimate: { estimate_number: 'EST-10068' },
    });
    expect(builders[1].gte).toHaveBeenCalledWith('created_at', '2026-08-01T00:00:00.000Z');
    expect(builders[1].lt).toHaveBeenCalledWith('created_at', '2026-09-01T00:00:00.000Z');
    expect(builders[2].gte).toHaveBeenCalledWith('sent_at', '2026-08-01T00:00:00.000Z');
    expect(builders[2].lt).toHaveBeenCalledWith('sent_at', '2026-09-01T00:00:00.000Z');
    expect(builders[3].order).toHaveBeenCalledWith('sent_at', { ascending: false });
  });

  it('summarizes open estimates as sent plus viewed within a requested year', async () => {
    const builders: Array<Record<string, ReturnType<typeof vi.fn>>> = [];
    const results = [
      { count: 6, data: null, error: null },
      { count: 6, data: null, error: null },
      { count: 6, data: null, error: null },
      {
        count: null,
        data: { estimate_number: 'EST-10068', status: 'viewed', sent_at: '2026-08-04T18:59:08.447Z' },
        error: null,
      },
    ];
    mocks.from.mockImplementation(() => {
      const result = results[builders.length];
      const query: Record<string, ReturnType<typeof vi.fn>> & {
        then?: (resolve: (value: typeof result) => unknown) => unknown;
      } = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        in: vi.fn(() => query),
        is: vi.fn(() => query),
        not: vi.fn(() => query),
        gte: vi.fn(() => query),
        lt: vi.fn(() => query),
        order: vi.fn(() => query),
        limit: vi.fn(() => query),
        maybeSingle: vi.fn(async () => result),
      };
      query.then = (resolve) => Promise.resolve(resolve(result));
      builders.push(query);
      return query;
    });

    const summary = await summarizeEstimates(context, { year: 2026, status: 'open' });

    expect(summary).toMatchObject({
      period: {
        start_date: '2026-01-01',
        end_date: '2026-12-31',
        year: 2026,
        all_time: false,
      },
      status_scope: {
        requested_status: 'open',
        matching_current_statuses: ['sent', 'viewed'],
      },
      counts: { active_total: 6, created_in_period: 6, sent_in_period: 6 },
    });
    for (const builder of builders) {
      expect(builder.in).toHaveBeenCalledWith('status', ['sent', 'viewed']);
    }
    expect(builders[1].gte).toHaveBeenCalledWith('created_at', '2026-01-01T00:00:00.000Z');
    expect(builders[1].lt).toHaveBeenCalledWith('created_at', '2027-01-01T00:00:00.000Z');
  });

  it('returns a fixed compact estimate page while making the exact total authoritative', async () => {
    const records = Array.from({ length: 5 }, (_, index) => ({
      id: `estimate-${index + 1}`,
      estimate_number: `EST-${index + 1}`,
    }));
    const result = { data: records, count: 8, error: null };
    const query: Record<string, ReturnType<typeof vi.fn>> & {
      then?: (resolve: (value: typeof result) => unknown) => unknown;
    } = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      is: vi.fn(() => query),
      not: vi.fn(() => query),
      gte: vi.fn(() => query),
      lt: vi.fn(() => query),
      order: vi.fn(() => query),
      range: vi.fn(() => query),
      or: vi.fn(() => query),
    };
    query.then = (resolve) => Promise.resolve(resolve(result));
    mocks.from.mockReturnValue(query);

    const page = await searchEstimates(context, {
      activity: 'sent',
      start_date: '2026-08-01',
      end_date: '2026-08-31',
      limit: 5,
    });

    expect(query.range).toHaveBeenCalledWith(0, 49);
    expect(query.not).toHaveBeenCalledWith('sent_at', 'is', null);
    expect(query.gte).toHaveBeenCalledWith('sent_at', '2026-08-01T00:00:00.000Z');
    expect(query.lt).toHaveBeenCalledWith('sent_at', '2026-09-01T00:00:00.000Z');
    expect(page).toMatchObject({
      exact_matching_count: 8,
      page_record_count: 5,
      is_complete_result_set: false,
      count: 8,
      returned_count: 5,
      has_more: true,
      next_offset: 5,
      query_scope: {
        activity: 'sent',
        start_date: '2026-08-01',
        end_date: '2026-08-31',
      },
      estimates: records,
    });
    expect(page.count_guidance).toContain('Report 8 as the exact total');
  });

  it('matches past-due open invoices when searching by overdue status', async () => {
    const result = { data: [], count: 0, error: null };
    const query: Record<string, ReturnType<typeof vi.fn>> & {
      then?: (resolve: (value: typeof result) => unknown) => unknown;
    } = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      is: vi.fn(() => query),
      not: vi.fn(() => query),
      order: vi.fn(() => query),
      range: vi.fn(() => query),
      or: vi.fn(() => query),
    };
    query.then = (resolve) => Promise.resolve(resolve(result));
    mocks.from.mockReturnValue(query);

    await searchInvoices(context, { status: 'overdue' });

    const today = new Date().toISOString().slice(0, 10);
    // The stored status alone is not authoritative: an open invoice whose due
    // date has passed must match, exactly as the accounting rollup counts it.
    expect(query.not).toHaveBeenCalledWith('status', 'in', '(draft,void,voided,cancelled,canceled,paid)');
    expect(query.or).toHaveBeenCalledWith(`status.eq.overdue,due_date.lt.${today}`);
    expect(query.eq).not.toHaveBeenCalledWith('status', 'overdue');
  });

  it('still filters other invoice statuses by their stored status', async () => {
    const result = { data: [], count: 0, error: null };
    const query: Record<string, ReturnType<typeof vi.fn>> & {
      then?: (resolve: (value: typeof result) => unknown) => unknown;
    } = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      is: vi.fn(() => query),
      not: vi.fn(() => query),
      order: vi.fn(() => query),
      range: vi.fn(() => query),
      or: vi.fn(() => query),
    };
    query.then = (resolve) => Promise.resolve(resolve(result));
    mocks.from.mockReturnValue(query);

    await searchInvoices(context, { status: 'paid' });

    expect(query.eq).toHaveBeenCalledWith('status', 'paid');
    expect(query.or).not.toHaveBeenCalled();
  });

  it('maps open estimates to sent plus viewed and applies a whole calendar year', async () => {
    const result = { data: [], count: 6, error: null };
    const query: Record<string, ReturnType<typeof vi.fn>> & {
      then?: (resolve: (value: typeof result) => unknown) => unknown;
    } = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      in: vi.fn(() => query),
      is: vi.fn(() => query),
      not: vi.fn(() => query),
      gte: vi.fn(() => query),
      lt: vi.fn(() => query),
      order: vi.fn(() => query),
      range: vi.fn(() => query),
      or: vi.fn(() => query),
    };
    query.then = (resolve) => Promise.resolve(resolve(result));
    mocks.from.mockReturnValue(query);

    const page = await searchEstimates(context, { status: 'open', year: 2026 });

    expect(query.in).toHaveBeenCalledWith('status', ['sent', 'viewed']);
    expect(query.gte).toHaveBeenCalledWith('created_at', '2026-01-01T00:00:00.000Z');
    expect(query.lt).toHaveBeenCalledWith('created_at', '2027-01-01T00:00:00.000Z');
    expect(page).toMatchObject({
      exact_matching_count: 6,
      page_record_count: 0,
      query_scope: {
        requested_status: 'open',
        matching_current_statuses: ['sent', 'viewed'],
        start_date: '2026-01-01',
        end_date: '2026-12-31',
        year: 2026,
      },
    });
  });
});
