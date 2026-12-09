import { describe, expect, it } from 'vitest';
import { safeOAuthNextPath, validAuthorizationId } from './oauth-next';

describe('MCP OAuth login destination', () => {
  it('accepts only the local consent page with an authorization id', () => {
    expect(safeOAuthNextPath('/oauth/consent?authorization_id=abcDEF_12345')).toBe(
      '/oauth/consent?authorization_id=abcDEF_12345',
    );
    expect(validAuthorizationId('abcDEF_12345')).toBe(true);
  });

  it.each([
    'https://attacker.example/oauth/consent?authorization_id=abcDEF_12345',
    '//attacker.example/oauth/consent?authorization_id=abcDEF_12345',
    '/dashboard?authorization_id=abcDEF_12345',
    '/oauth/consent?authorization_id=short',
    '/oauth/consent?authorization_id=abcDEF_12345%0d%0aLocation:test',
  ])('rejects unsafe post-login destination %s', (value) => {
    expect(safeOAuthNextPath(value)).toBeNull();
  });
});
