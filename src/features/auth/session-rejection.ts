/**
 * PostgREST and GoTrue both answer a stale, expired or foreign access token with
 * a JWT complaint (PGRST301, "JWT cryptographic operation failed", "Invalid
 * JWT", "JWT expired"), and the client also sees 401/403 for the same reason.
 *
 * Those failures are terminal for the stored session: every retry sends the
 * same rejected token, so the app would sit on its loading screen forever. The
 * message must not match network errors ("Failed to fetch") or a slow request
 * ("Account loading timed out"), because those really are worth retrying.
 */
const REJECTED_SESSION = /jwt|token (?:has )?expired|invalid (?:claim|token)|not authenticated|\b401\b|\b403\b/i;

export function isRejectedSession(
  errors: Array<{ message?: string } | null | undefined>,
): boolean {
  const messages = errors
    .map(error => error?.message)
    .filter((message): message is string => Boolean(message));
  return messages.length > 0 && messages.every(message => REJECTED_SESSION.test(message));
}

/**
 * Drops Supabase's persisted session without a network round trip. Used when the
 * server has already rejected that session, where a sign-out request would only
 * fail on the same token.
 */
export function clearPersistedSession(): void {
  try {
    Object.keys(localStorage)
      .filter(key => /^sb-.+-auth-token$/.test(key))
      .forEach(key => localStorage.removeItem(key));
  } catch {
    // Storage unavailable: the in-memory state is still cleared by the caller.
  }
}
