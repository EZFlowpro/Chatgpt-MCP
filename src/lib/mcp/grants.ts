import 'server-only';

import { supabaseAdmin } from '@/lib/supabase';
import {
  normalizeMcpCapabilities,
  type McpCapability,
} from './capabilities';

type McpGrantIdentity = {
  accountId: string;
  userId: string;
  clientId: string;
};

/** Return null only when this is a legacy connection with no stored grant. */
export async function getMcpConnectionGrant(
  identity: McpGrantIdentity,
): Promise<McpCapability[] | null> {
  const { data, error } = await supabaseAdmin()
    .from('ezf_mcp_connection_grants')
    .select('capabilities')
    .eq('account_id', identity.accountId)
    .eq('user_id', identity.userId)
    .eq('oauth_client_id', identity.clientId)
    .maybeSingle();
  if (error) throw new Error(`Could not load MCP connection permissions: ${error.message}`);
  if (!data) return null;

  const capabilities = normalizeMcpCapabilities(data.capabilities);
  if (capabilities.length === 0) {
    throw new Error('Stored MCP connection permissions are invalid.');
  }
  return capabilities;
}

export async function saveMcpConnectionGrant(
  identity: McpGrantIdentity,
  requestedCapabilities: readonly McpCapability[],
): Promise<McpCapability[]> {
  const capabilities = normalizeMcpCapabilities(requestedCapabilities);
  if (capabilities.length === 0) {
    throw new Error('Select at least one EZFlow area to connect.');
  }

  const { error } = await supabaseAdmin()
    .from('ezf_mcp_connection_grants')
    .upsert({
      account_id: identity.accountId,
      user_id: identity.userId,
      oauth_client_id: identity.clientId,
      capabilities,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'account_id,user_id,oauth_client_id' });
  if (error) throw new Error(`Could not save MCP connection permissions: ${error.message}`);
  return capabilities;
}
