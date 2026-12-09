import { MCP_CANONICAL_URL, MCP_MARKETING_URL, supabaseOAuthIssuer } from './config';

export function mcpProtectedResourceMetadata() {
  return {
    resource: MCP_CANONICAL_URL,
    authorization_servers: [supabaseOAuthIssuer()],
    scopes_supported: ['openid', 'profile', 'email', 'phone', 'offline_access'],
    bearer_methods_supported: ['header'],
    resource_documentation: MCP_MARKETING_URL,
  };
}
