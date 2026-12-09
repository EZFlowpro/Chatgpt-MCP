import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MCP_CANONICAL_URL,
  MCP_MARKETING_URL,
  MCP_RESOURCE_METADATA_URL,
} from './config';
import { mcpProtectedResourceMetadata } from './metadata';

const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co';
});

afterEach(() => {
  if (originalSupabaseUrl == null) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
});

describe('MCP protected resource identity', () => {
  it('uses the clean subdomain root while keeping /mcp for the marketing guide', () => {
    expect(MCP_CANONICAL_URL).toBe('https://mcp.ezflowpro.com');
    expect(MCP_MARKETING_URL).toBe('https://ezflowpro.com/mcp');
    expect(MCP_RESOURCE_METADATA_URL).toBe(
      'https://mcp.ezflowpro.com/.well-known/oauth-protected-resource',
    );
    expect(mcpProtectedResourceMetadata()).toMatchObject({
      resource: 'https://mcp.ezflowpro.com',
      authorization_servers: ['https://project.supabase.co/auth/v1'],
      scopes_supported: ['openid', 'profile', 'email', 'phone', 'offline_access'],
      resource_documentation: 'https://ezflowpro.com/mcp',
    });
  });
});
