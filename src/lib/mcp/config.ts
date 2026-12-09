export const MCP_SERVER_NAME = 'ezflow_pro';
export const MCP_SERVER_VERSION = '1.2.0';

export const MCP_CANONICAL_URL = 'https://mcp.ezflowpro.com';
export const MCP_MARKETING_URL = 'https://ezflowpro.com/mcp';
export const MCP_RESOURCE_METADATA_URL =
  'https://mcp.ezflowpro.com/.well-known/oauth-protected-resource';

export function supabaseOAuthIssuer(): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, '');
  if (!base) throw new Error('NEXT_PUBLIC_SUPABASE_URL is required for MCP OAuth.');
  return `${base}/auth/v1`;
}

export function isAllowedMcpHost(request: Request): boolean {
  const raw = request.headers.get('x-forwarded-host')
    || request.headers.get('host')
    || new URL(request.url).host;
  const host = raw.split(',')[0]?.trim().toLowerCase().replace(/:\d+$/, '') || '';
  if (host === 'mcp.ezflowpro.com' || host === 'ezflowpro.com' || host === 'www.ezflowpro.com') {
    return true;
  }

  const vercelHost = process.env.VERCEL_URL?.trim().toLowerCase().replace(/^https?:\/\//, '');
  if (vercelHost && host === vercelHost) return true;

  return process.env.NODE_ENV !== 'production'
    && (host === 'localhost' || host === '127.0.0.1' || host === '[::1]');
}

const TRUSTED_BROWSER_ORIGINS = new Set([
  'https://ezflowpro.com',
  'https://www.ezflowpro.com',
  'https://mcp.ezflowpro.com',
  'https://chatgpt.com',
  'https://claude.ai',
  'https://gemini.google.com',
  'https://aistudio.google.com',
]);

export function isTrustedBrowserOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  if (TRUSTED_BROWSER_ORIGINS.has(origin)) return true;
  if (process.env.NODE_ENV !== 'production') {
    try {
      const url = new URL(origin);
      return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1';
    } catch {
      return false;
    }
  }
  return false;
}

export function mcpCorsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get('origin');
  const allowedOrigin = origin && isTrustedBrowserOrigin(request) ? origin : null;
  return {
    ...(allowedOrigin ? { 'Access-Control-Allow-Origin': allowedOrigin } : {}),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID',
    'Access-Control-Expose-Headers': 'MCP-Session-Id, WWW-Authenticate',
    'Cache-Control': 'private, no-store, max-age=0',
    Vary: 'Origin',
  };
}
