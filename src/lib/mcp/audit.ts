import 'server-only';

import { supabaseAdmin } from '@/lib/supabase';
import type { McpAuthContext } from './auth';

export async function recordMcpToolCall(
  context: McpAuthContext,
  toolName: string,
  outcome: 'success' | 'error',
  durationMs: number,
  errorCode?: string,
): Promise<void> {
  const { error } = await supabaseAdmin().from('ezf_mcp_audit_log').insert({
    account_id: context.accountId,
    user_id: context.mode === 'workspace' ? context.user.id : null,
    demo_trial_id: context.mode === 'demo' ? context.demoTrialId : null,
    oauth_client_id: context.clientId,
    tool_name: toolName,
    outcome,
    error_code: errorCode || null,
    duration_ms: Math.max(0, Math.round(durationMs)),
  });
  if (error) console.error('MCP audit write failed', error.message);
}
