import { describe, expect, it } from 'vitest';
import { readOAuthCallbackPayload } from '@/features/auth/oauth-callback';

describe('OAuth callback payload', () => {
  it('reads a PKCE code from the query string', () => {
    expect(readOAuthCallbackPayload('?code=abc123', '')).toEqual({
      code: 'abc123',
      accessToken: null,
      refreshToken: null,
      providerError: null,
      providerErrorDescription: null,
    });
  });

  it('reads implicit tokens from the hash', () => {
    expect(
      readOAuthCallbackPayload('', '#access_token=access&refresh_token=refresh'),
    ).toMatchObject({
      code: null,
      accessToken: 'access',
      refreshToken: 'refresh',
    });
  });

  it('reads provider errors from either location', () => {
    expect(
      readOAuthCallbackPayload('?error=access_denied&error_description=Cancelled', ''),
    ).toMatchObject({
      providerError: 'access_denied',
      providerErrorDescription: 'Cancelled',
    });
    expect(readOAuthCallbackPayload('', '#error=server_error')).toMatchObject({
      providerError: 'server_error',
    });
  });

  it('returns empty values for a bare callback URL', () => {
    expect(readOAuthCallbackPayload('', '')).toEqual({
      code: null,
      accessToken: null,
      refreshToken: null,
      providerError: null,
      providerErrorDescription: null,
    });
  });
});
