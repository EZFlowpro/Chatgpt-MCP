const AUTHORIZATION_ID = /^[A-Za-z0-9_-]{8,200}$/;

/** Only the MCP consent page may be used as a post-login destination. */
export function safeOAuthNextPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500 || !value.startsWith('/')) return null;
  try {
    const url = new URL(value, 'https://ezflowpro.com');
    if (url.origin !== 'https://ezflowpro.com' || url.pathname !== '/oauth/consent') return null;
    const authorizationId = url.searchParams.get('authorization_id');
    if (!authorizationId || !AUTHORIZATION_ID.test(authorizationId)) return null;
    return `/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`;
  } catch {
    return null;
  }
}

export function validAuthorizationId(value: unknown): value is string {
  return typeof value === 'string' && AUTHORIZATION_ID.test(value);
}
