import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  countSeatsUsed: vi.fn(),
  canAddSeat: vi.fn(),
  pushEventToGoogle: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: () => ({ from: mocks.from }) }));
vi.mock('@/lib/accounting-summary', () => ({ getAccountingSummary: vi.fn() }));
vi.mock('@/lib/calendar-sync', () => ({ pushEventToGoogle: mocks.pushEventToGoogle }));
vi.mock('@/lib/crew-tracking-permission', () => ({ crewTrackingEnabled: vi.fn(() => false) }));
vi.mock('@/lib/ez-chat/writes', () => ({ runWriteTool: vi.fn() }));
vi.mock('@/lib/referrals', () => ({
  createAffiliate: vi.fn(),
  createReferralParticipant: vi.fn(),
  getReferralsOverview: vi.fn(),
  saveReferralProgram: vi.fn(),
  updateAffiliate: vi.fn(),
  updateReferralParticipant: vi.fn(),
}));
vi.mock('@/lib/seats', () => ({
  countSeatsUsed: mocks.countSeatsUsed,
  canAddSeat: mocks.canAddSeat,
}));
vi.mock('@/lib/web-builder', () => ({ slugifyWebProjectName: vi.fn((value: string) => value.toLowerCase()) }));
vi.mock('@/lib/web-builder-store', () => ({
  loadWebProject: vi.fn(),
  webProjectPayload: vi.fn(),
}));

import {
  createCrewMember,
  createDispatchEvent,
  listMarketingContent,
  recordAccountingExpense,
} from './operations';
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
  mocks.countSeatsUsed.mockReset();
  mocks.canAddSeat.mockReset();
  mocks.pushEventToGoogle.mockReset();
  mocks.pushEventToGoogle.mockResolvedValue(null);
});

describe('extended MCP operation boundary', () => {
  it('records an approved expense only inside the OAuth workspace', async () => {
    const projectEq: Array<[string, unknown]> = [];
    const projectQuery = {
      select: vi.fn(() => projectQuery),
      eq: vi.fn((key: string, value: unknown) => {
        projectEq.push([key, value]);
        return projectQuery;
      }),
      maybeSingle: vi.fn(async () => ({ data: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }, error: null })),
    };
    let inserted: Record<string, unknown> | null = null;
    const expenseQuery = {
      insert: vi.fn((value: Record<string, unknown>) => {
        inserted = value;
        return expenseQuery;
      }),
      select: vi.fn(() => expenseQuery),
      single: vi.fn(async () => ({
        data: { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', ...inserted },
        error: null,
      })),
    };
    mocks.from.mockImplementation((table: string) => (
      table === 'ezf_projects' ? projectQuery : expenseQuery
    ));

    const result = await recordAccountingExpense(context, {
      project_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      label: 'Lumber delivery',
      category: 'materials',
      amount: 825.5,
      spent_at: '2026-08-05T14:00:00.000Z',
    });

    expect(projectEq).toEqual([
      ['account_id', context.accountId],
      ['id', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'],
    ]);
    expect(inserted).toMatchObject({
      account_id: context.accountId,
      project_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      label: 'Lumber delivery',
      amount: 825.5,
      assignment_kind: 'job_cost',
      source: 'manual',
      assigned_by: context.user.id,
    });
    expect(result).toMatchObject({ created: true });
  });

  it('blocks accounting writes for a non-admin connection before touching the database', async () => {
    await expect(recordAccountingExpense({
      ...context,
      user: { ...context.user, role: 'member' },
    }, {
      label: 'Should not save',
      amount: 10,
    })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('reads the production marketing tables with tenant scope and exact pagination', async () => {
    const queryFor = (data: Array<Record<string, unknown>>, count: number) => {
      const eqCalls: Array<[string, unknown]> = [];
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((key: string, value: unknown) => {
          eqCalls.push([key, value]);
          return query;
        }),
        order: vi.fn(() => query),
        range: vi.fn(async () => ({ data, count, error: null })),
      };
      return { query, eqCalls };
    };
    const social = queryFor([{ id: 'social-1', status: 'draft' }], 3);
    const email = queryFor([{ id: 'email-1', status: 'draft' }], 2);
    mocks.from.mockImplementation((table: string) => {
      if (table === 'ezf_social_posts') return social.query;
      if (table === 'ezf_email_blasts') return email.query;
      throw new Error(`Unexpected table: ${table}`);
    });

    const result = await listMarketingContent(context, { limit: 1, offset: 1 });

    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual([
      'ezf_social_posts',
      'ezf_email_blasts',
    ]);
    expect(social.eqCalls).toContainEqual(['account_id', context.accountId]);
    expect(email.eqCalls).toContainEqual(['account_id', context.accountId]);
    expect(result).toMatchObject({
      social_pagination: { count: 3, offset: 1, has_more: true, next_offset: 2 },
      email_pagination: { count: 2, offset: 1, has_more: false, next_offset: null },
    });
  });

  it('creates crew with production-safe defaults after validating seat capacity', async () => {
    const accountQuery = {
      select: vi.fn(() => accountQuery),
      eq: vi.fn(() => accountQuery),
      maybeSingle: vi.fn(async () => ({ data: { plan: 'pro', extra_seats: 0 }, error: null })),
    };
    let inserted: Record<string, unknown> | null = null;
    const crewQuery = {
      insert: vi.fn((value: Record<string, unknown>) => {
        inserted = value;
        return crewQuery;
      }),
      select: vi.fn(() => crewQuery),
      single: vi.fn(async () => ({ data: { id: 'crew-1', ...inserted }, error: null })),
    };
    mocks.from.mockImplementation((table: string) => (
      table === 'ezf_accounts' ? accountQuery : crewQuery
    ));
    mocks.countSeatsUsed.mockResolvedValue({ used: 1 });
    mocks.canAddSeat.mockReturnValue(true);

    await createCrewMember(context, { name: 'Alex Crew' });

    expect(inserted).toMatchObject({
      account_id: context.accountId,
      name: 'Alex Crew',
      hourly_rate: 0,
      permissions: {},
      active: true,
    });
  });

  it('creates dispatch events using the production manual source constraint', async () => {
    let inserted: Record<string, unknown> | null = null;
    const eventQuery = {
      insert: vi.fn((value: Record<string, unknown>) => {
        inserted = value;
        return eventQuery;
      }),
      select: vi.fn(() => eventQuery),
      single: vi.fn(async () => ({ data: { id: 'event-1', ...inserted }, error: null })),
    };
    mocks.from.mockReturnValue(eventQuery);

    await createDispatchEvent(context, {
      title: 'Site visit',
      starts_at: '2026-08-07T13:00:00.000Z',
    });

    expect(inserted).toMatchObject({
      account_id: context.accountId,
      title: 'Site visit',
      starts_at: '2026-08-07T13:00:00.000Z',
      ends_at: '2026-08-07T14:00:00.000Z',
      source: 'manual',
    });
  });
});
