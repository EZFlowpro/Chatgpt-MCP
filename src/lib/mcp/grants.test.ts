import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  maybeSingle: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: () => ({ from: mocks.from }),
}));

import { getMcpConnectionGrant, saveMcpConnectionGrant } from './grants';

const identity = {
  accountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  clientId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
};

let filters: Array<[string, unknown]>;

beforeEach(() => {
  filters = [];
  mocks.from.mockReset();
  mocks.maybeSingle.mockReset();
  mocks.upsert.mockReset();
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((key: string, value: unknown) => {
      filters.push([key, value]);
      return query;
    }),
    maybeSingle: mocks.maybeSingle,
    upsert: mocks.upsert,
  };
  mocks.from.mockReturnValue(query);
  mocks.upsert.mockResolvedValue({ error: null });
});

describe('MCP connection grants', () => {
  it('loads the exact user, account, and OAuth-client grant', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { capabilities: ['projects', 'estimates', 'projects'] },
      error: null,
    });

    await expect(getMcpConnectionGrant(identity)).resolves.toEqual(['estimates', 'projects']);
    expect(mocks.from).toHaveBeenCalledWith('ezf_mcp_connection_grants');
    expect(filters).toEqual([
      ['account_id', identity.accountId],
      ['user_id', identity.userId],
      ['oauth_client_id', identity.clientId],
    ]);
  });

  it('returns null only for a legacy connection without a stored grant', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(getMcpConnectionGrant(identity)).resolves.toBeNull();
  });

  it('stores a canonical, non-empty grant and rejects empty selections', async () => {
    await expect(saveMcpConnectionGrant(identity, ['projects', 'estimates', 'projects']))
      .resolves.toEqual(['estimates', 'projects']);
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      account_id: identity.accountId,
      user_id: identity.userId,
      oauth_client_id: identity.clientId,
      capabilities: ['estimates', 'projects'],
    }), { onConflict: 'account_id,user_id,oauth_client_id' });

    mocks.from.mockClear();
    await expect(saveMcpConnectionGrant(identity, [])).rejects.toThrow('Select at least one');
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
