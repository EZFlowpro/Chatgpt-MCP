import { describe, expect, it } from 'vitest';
import {
  MCP_DEFAULT_WORKSPACE_CAPABILITIES,
  MCP_DEMO_CAPABILITIES,
  hasMcpCapability,
  normalizeMcpCapabilities,
} from './capabilities';

describe('MCP capabilities', () => {
  it('normalizes unknown, duplicate, and out-of-order values into the canonical order', () => {
    expect(normalizeMcpCapabilities([
      'projects',
      'unknown',
      'estimates',
      'projects',
      null,
    ])).toEqual(['estimates', 'projects']);
  });

  it('keeps the demo read-only surface narrower than the workspace default', () => {
    expect(MCP_DEMO_CAPABILITIES).toEqual(['customers', 'estimates', 'invoices', 'projects']);
    expect(MCP_DEFAULT_WORKSPACE_CAPABILITIES).toContain('dashboard_accounting');
    expect(hasMcpCapability({ capabilities: ['notifications'] }, 'notifications')).toBe(true);
    expect(hasMcpCapability({ capabilities: ['notifications'] }, 'customers')).toBe(false);
  });
});
