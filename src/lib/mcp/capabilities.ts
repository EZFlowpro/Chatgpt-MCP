export const MCP_CAPABILITIES = [
  'customers',
  'estimates',
  'invoices',
  'projects',
  'dashboard_accounting',
  'crew_dispatch',
  'referrals_marketing',
  'website_development',
  'notifications',
] as const;

export type McpCapability = (typeof MCP_CAPABILITIES)[number];

export const MCP_DEFAULT_WORKSPACE_CAPABILITIES: readonly McpCapability[] = MCP_CAPABILITIES;

export const MCP_DEMO_CAPABILITIES: readonly McpCapability[] = [
  'customers',
  'estimates',
  'invoices',
  'projects',
];

const KNOWN_CAPABILITIES = new Set<string>(MCP_CAPABILITIES);

/** Normalize untrusted database or request values into a stable, duplicate-free order. */
export function normalizeMcpCapabilities(value: unknown): McpCapability[] {
  if (!Array.isArray(value)) return [];
  const requested = new Set(value.filter((item): item is string => (
    typeof item === 'string' && KNOWN_CAPABILITIES.has(item)
  )));
  return MCP_CAPABILITIES.filter((capability) => requested.has(capability));
}

export function hasMcpCapability(
  context: { capabilities: readonly McpCapability[] },
  capability: McpCapability,
): boolean {
  return context.capabilities.includes(capability);
}
