import { describe, expect, it } from 'vitest';
import {
  isAuthCallbackUrl,
  mapIncomingAuthCallbackToRoute,
  NATIVE_APP_SCHEME,
  NATIVE_OAUTH_CALLBACK_URL,
  PUBLIC_APP_ORIGIN,
} from '@/features/auth/auth-redirects';

describe('native auth redirects', () => {
  it('returns the OAuth callback through the app scheme', () => {
    expect(NATIVE_OAUTH_CALLBACK_URL).toBe(`${NATIVE_APP_SCHEME}://login-callback`);
  });

  it('maps the HTTPS callback and preserves the query string', () => {
    const url = `${PUBLIC_APP_ORIGIN}/auth/callback?code=abc123`;
    expect(mapIncomingAuthCallbackToRoute(url)).toBe('/auth/callback?code=abc123');
    expect(isAuthCallbackUrl(url)).toBe(true);
  });

  it('maps the HTTPS reset callback and preserves the hash', () => {
    const url = `${PUBLIC_APP_ORIGIN}/reset-password#access_token=token`;
    expect(mapIncomingAuthCallbackToRoute(url)).toBe('/reset-password#access_token=token');
  });

  it('still maps the legacy custom scheme from older installed builds', () => {
    expect(
      mapIncomingAuthCallbackToRoute(
        'com.taheito26sys.corerefactorinitiative://login-callback?code=legacy',
      ),
    ).toBe('/auth/callback?code=legacy');
  });

  it('ignores unrelated HTTPS links', () => {
    expect(mapIncomingAuthCallbackToRoute(`${PUBLIC_APP_ORIGIN}/dashboard`)).toBeNull();
    expect(mapIncomingAuthCallbackToRoute('https://example.com/auth/callback')).toBeNull();
    expect(isAuthCallbackUrl('not a url')).toBe(false);
  });
});
