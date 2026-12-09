import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const mocks = vi.hoisted(() => ({
  getWorkspaceOverview: vi.fn(),
  searchEstimates: vi.fn(),
  summarizeEstimates: vi.fn(),
  summarizeInvoices: vi.fn(),
  createCustomer: vi.fn(),
  recordMcpToolCall: vi.fn(),
}));

vi.mock('./audit', () => ({ recordMcpToolCall: mocks.recordMcpToolCall }));
vi.mock('./data', () => {
  class McpDataError extends Error {
    constructor(
      message: string,
      readonly code = 'MCP_DATA_ERROR',
      readonly details?: Record<string, unknown>,
    ) { super(message); }
  }
  const empty = vi.fn(async () => ({}));
  return {
    McpDataError,
    getWorkspaceOverview: mocks.getWorkspaceOverview,
    searchCustomers: empty,
    getCustomer: empty,
    createCustomer: mocks.createCustomer,
    updateCustomer: empty,
    searchEstimates: mocks.searchEstimates,
    summarizeEstimates: mocks.summarizeEstimates,
    summarizeInvoices: mocks.summarizeInvoices,
    getEstimate: empty,
    createEstimateDraft: empty,
    updateEstimateDraft: empty,
    searchInvoices: empty,
    getInvoice: empty,
    createInvoiceDraft: empty,
    updateInvoiceDraft: empty,
    searchProjects: empty,
    getProject: empty,
    createProject: empty,
    updateProject: empty,
  };
});

import { createEzflowMcpServer } from './server';
import { McpDataError } from './data';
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

let client: Client;
let server: ReturnType<typeof createEzflowMcpServer>;

beforeEach(async () => {
  mocks.getWorkspaceOverview.mockReset();
  mocks.searchEstimates.mockReset();
  mocks.summarizeEstimates.mockReset();
  mocks.summarizeInvoices.mockReset();
  mocks.createCustomer.mockReset();
  mocks.recordMcpToolCall.mockReset();
  mocks.recordMcpToolCall.mockResolvedValue(undefined);
  mocks.getWorkspaceOverview.mockResolvedValue({ workspace: { company_name: 'A Co' } });
  mocks.createCustomer.mockResolvedValue({
    customer: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Jane Smith' },
    created: true,
  });
  mocks.searchEstimates.mockResolvedValue({
    exact_matching_count: 8,
    page_record_count: 8,
    is_complete_result_set: true,
    estimates: [],
  });
  mocks.summarizeEstimates.mockResolvedValue({
    period: { start_date: null, end_date: null, all_time: true, timezone: 'UTC' },
    counts: { active_total: 36, created_in_period: 36, sent_in_period: 12 },
    latest_sent_estimate: { estimate_number: 'EST-10068', sent_at: '2026-08-04T18:59:08.447Z' },
  });
  mocks.summarizeInvoices.mockResolvedValue({
    period: { start_date: null, end_date: null, all_time: true, timezone: 'UTC' },
    counts: { active_total: 20, created_in_period: 20, sent_in_period: 14, paid_in_period: 8 },
    latest_sent_invoice: { invoice_number: 'INV-10042', sent_at: '2026-08-05T13:00:00.000Z' },
    latest_paid_invoice: { invoice_number: 'INV-10040', paid_at: '2026-08-04T16:00:00.000Z' },
  });
  server = createEzflowMcpServer(context);
  client = new Client({ name: 'mcp-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  await server.close();
});

describe('EZFlow MCP server', () => {
  it('publishes the complete tenant-scoped operating tool surface for workspace users', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      'get_workspace',
      'get_dashboard_analytics',
      'get_accounting_summary',
      'search_accounting_expenses',
      'record_accounting_expense',
      'update_accounting_expense',
      'get_referrals',
      'update_referral_program',
      'create_referral_partner',
      'update_referral_partner',
      'list_marketing_content',
      'create_email_campaign_draft',
      'create_social_post_draft',
      'list_web_projects',
      'get_web_project',
      'create_web_project_draft',
      'update_web_project_draft',
      'list_notifications',
      'mark_notifications_seen',
      'list_crew',
      'create_crew_member',
      'update_crew_member',
      'list_dispatch_events',
      'create_dispatch_event',
      'update_dispatch_event',
      'search_customers',
      'get_customer',
      'create_customer',
      'update_customer',
      'summarize_estimates',
      'search_estimates',
      'get_estimate',
      'create_estimate_draft',
      'update_estimate_draft',
      'summarize_invoices',
      'search_invoices',
      'get_invoice',
      'create_invoice_draft',
      'update_invoice_draft',
      'search_projects',
      'get_project',
      'create_project',
      'update_project',
    ]);
    expect(tools.find((tool) => tool.name === 'get_invoice')?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((tool) => tool.name === 'create_invoice_draft')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
      expect(tools.some((tool) => /delete|send|payment|paid/.test(tool.name))).toBe(false);
    expect(tools.find((tool) => tool.name === 'update_estimate_draft')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(tools.find((tool) => tool.name === 'create_web_project_draft')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(tools.find((tool) => tool.name === 'get_accounting_summary')?.annotations?.readOnlyHint).toBe(true);
    for (const tool of tools) {
      expect(tool.annotations?.title, tool.name).toBe(tool.title);
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe('boolean');
      expect(typeof tool.annotations?.destructiveHint, tool.name).toBe('boolean');
      // Directory policy: descriptions state what a tool does, never how the model should behave.
      for (const other of tools) {
        if (other.name !== tool.name) expect(tool.description, tool.name).not.toContain(other.name);
      }
      expect(tool.description, tool.name).not.toMatch(
        /always use|never infer|do not count|first use|use this|after explicit user approval|\bask (the user|which|whether)\b/i,
      );
    }
  });

  it('declares OAuth on every tool and advertises customer writes as approved account-scoped actions', async () => {
    const { tools } = await client.listTools();
    const createCustomer = tools.find((tool) => tool.name === 'create_customer');
    const updateCustomer = tools.find((tool) => tool.name === 'update_customer');
    const searchCustomers = tools.find((tool) => tool.name === 'search_customers');
    const createDescriptor = createCustomer as typeof createCustomer & { _meta?: Record<string, unknown> };

    expect(tools.every((tool) => (
      JSON.stringify((tool as typeof tool & { _meta?: Record<string, unknown> })._meta?.securitySchemes)
        === JSON.stringify([{ type: 'oauth2', scopes: ['openid'] }])
    ))).toBe(true);
    expect(createDescriptor?._meta?.securitySchemes).toEqual([
      { type: 'oauth2', scopes: ['openid'] },
    ]);
    expect(createCustomer?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(createCustomer?.description).toContain('account-scoped write');
    expect(updateCustomer?.description).toContain('name, phone, email, or address');
    expect(searchCustomers?.description).toContain('street address');
    expect((createCustomer?.inputSchema?.properties as Record<string, unknown>)).toHaveProperty('confirmed_new');
  });

  it('forwards an explicit new-customer confirmation to the customer write', async () => {
    await client.callTool({
      name: 'create_customer',
      arguments: {
        name: 'Jane Smith',
        email: 'jane@example.com',
        phone: '555-123-4567',
        address: '12 Main St',
        confirmed_new: true,
      },
    });

    expect(mocks.createCustomer).toHaveBeenCalledWith(context, {
      name: 'Jane Smith',
      email: 'jane@example.com',
      phone: '555-123-4567',
      address: '12 Main St',
      confirmed_new: true,
    });
  });

  it('returns customer candidates and required next steps as structured tool data', async () => {
    const match = {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      name: 'Jane Smith',
      email: 'jane@example.com',
    };
    mocks.createCustomer.mockRejectedValueOnce(new McpDataError(
      'Possible existing customers were found.',
      'CUSTOMER_MATCH_REQUIRES_CONFIRMATION',
      {
        match_count: 1,
        matches: [match],
        required_action: { new_customer: 'Ask the user before retrying.' },
      },
    ));

    const result = await client.callTool({
      name: 'create_customer',
      arguments: {
        name: 'Jane Smith',
        email: 'jane@example.com',
        phone: '555-123-4567',
        address: '12 Main St',
      },
    });

    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        code: 'CUSTOMER_MATCH_REQUIRES_CONFIRMATION',
        match_count: 1,
        matches: [match],
        required_action: { new_customer: 'Ask the user before retrying.' },
      },
    });
  });

  it('publishes only tools from the areas this user enabled for this OAuth client', async () => {
    const restrictedContext = {
      ...context,
      capabilities: ['estimates'],
    } satisfies McpAuthContext;
    const restrictedServer = createEzflowMcpServer(restrictedContext);
    const restrictedClient = new Client({ name: 'restricted-mcp-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await restrictedServer.connect(serverTransport);
    await restrictedClient.connect(clientTransport);
    try {
      const { tools } = await restrictedClient.listTools();
      expect(tools.map((tool) => tool.name)).toEqual([
        'get_workspace',
        'summarize_estimates',
        'search_estimates',
        'get_estimate',
        'create_estimate_draft',
        'update_estimate_draft',
      ]);
      expect(tools.some((tool) => tool.name === 'search_customers')).toBe(false);
      expect(tools.some((tool) => tool.name === 'get_dashboard_analytics')).toBe(false);
    } finally {
      await restrictedClient.close();
      await restrictedServer.close();
    }
  });

  it('answers estimate count and latest-sent questions with the dedicated summary tool', async () => {
    const result = await client.callTool({
      name: 'summarize_estimates',
      arguments: { start_date: '2026-08-01', end_date: '2026-08-31' },
    });

    expect(result.structuredContent).toMatchObject({
      counts: { active_total: 36, sent_in_period: 12 },
      latest_sent_estimate: { estimate_number: 'EST-10068' },
    });
    expect(mocks.summarizeEstimates).toHaveBeenCalledWith(context, {
      start_date: '2026-08-01',
      end_date: '2026-08-31',
    });
  });

  it('advertises and forwards the semantic open-estimate year filter', async () => {
    const { tools } = await client.listTools();
    const estimateSummary = tools.find((tool) => tool.name === 'summarize_estimates');
    const properties = estimateSummary?.inputSchema?.properties as Record<string, unknown>;

    expect(properties).toHaveProperty('status');
    expect(properties).toHaveProperty('year');
    expect(estimateSummary?.description).toContain('Open means sent or viewed, never draft');

    await client.callTool({
      name: 'summarize_estimates',
      arguments: { status: 'open', year: 2026 },
    });
    expect(mocks.summarizeEstimates).toHaveBeenCalledWith(context, {
      status: 'open',
      year: 2026,
    });
  });

  it('publishes estimate activity filters without a model-selected page-size limit', async () => {
    const { tools } = await client.listTools();
    const estimateSearch = tools.find((tool) => tool.name === 'search_estimates');
    const properties = estimateSearch?.inputSchema?.properties as Record<string, unknown>;

    expect(properties).toHaveProperty('activity');
    expect(properties).toHaveProperty('start_date');
    expect(properties).toHaveProperty('end_date');
    expect(properties).not.toHaveProperty('limit');
    expect(estimateSearch?.description).toContain('exact_matching_count is authoritative');

    await client.callTool({
      name: 'search_estimates',
      arguments: {
        activity: 'sent',
        start_date: '2026-08-01',
        end_date: '2026-08-31',
      },
    });
    expect(mocks.searchEstimates).toHaveBeenCalledWith(context, {
      activity: 'sent',
      start_date: '2026-08-01',
      end_date: '2026-08-31',
      offset: 0,
    });
  });

  it('returns structured workspace data and records a minimal audit event', async () => {
    const result = await client.callTool({ name: 'get_workspace', arguments: {} });
    expect(result.structuredContent).toEqual({ workspace: { company_name: 'A Co' } });
    expect(mocks.getWorkspaceOverview).toHaveBeenCalledWith(context);
    expect(mocks.recordMcpToolCall).toHaveBeenCalledWith(
      context,
      'get_workspace',
      'success',
      expect.any(Number),
    );
  });

  it('publishes only read tools for an email-verified sample-data trial', async () => {
    const demoContext = {
      ...context,
      mode: 'demo',
      capabilities: ['customers', 'estimates', 'invoices', 'projects'],
      demoTrialId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      demoExpiresAt: '2026-08-11T18:00:00.000Z',
      user: { ...context.user, role: 'demo' },
      account: { ...context.account, companyName: 'EZFlow Demo Contracting', plan: 'demo' },
    } satisfies McpAuthContext;
    const demoServer = createEzflowMcpServer(demoContext);
    const demoClient = new Client({ name: 'mcp-demo-test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await demoServer.connect(serverTransport);
    await demoClient.connect(clientTransport);
    try {
      const { tools } = await demoClient.listTools();
      expect(tools.map((tool) => tool.name)).toEqual([
        'get_workspace',
        'search_customers',
        'get_customer',
        'summarize_estimates',
        'search_estimates',
        'get_estimate',
        'summarize_invoices',
        'search_invoices',
        'get_invoice',
        'search_projects',
        'get_project',
      ]);
      expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    } finally {
      await demoClient.close();
      await demoServer.close();
    }
  });
});
