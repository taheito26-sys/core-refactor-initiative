export type OAuthCallbackPayload = {
  code: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  providerError: string | null;
  providerErrorDescription: string | null;
};

/**
 * Reads both supported Supabase callback shapes:
 *   - PKCE: ?code=...
 *   - implicit: #access_token=...&refresh_token=...
 */
export function readOAuthCallbackPayload(search: string, hash: string): OAuthCallbackPayload {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));

  return {
    code: query.get('code'),
    accessToken: fragment.get('access_token'),
    refreshToken: fragment.get('refresh_token'),
    providerError: query.get('error') || query.get('error_code') || fragment.get('error'),
    providerErrorDescription:
      query.get('error_description') || fragment.get('error_description'),
  };
}
