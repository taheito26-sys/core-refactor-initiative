import { describe, expect, it } from 'vitest';
import { clearPersistedSession, isRejectedSession } from '@/features/auth/session-rejection';

describe('isRejectedSession', () => {
  it('treats PostgREST JWT complaints as a dead session', () => {
    expect(isRejectedSession([
      { message: 'JWT cryptographic operation failed' },
      { message: 'JWT cryptographic operation failed' },
      { message: 'JWT cryptographic operation failed' },
    ])).toBe(true);
  });

  it('recognises expired tokens and HTTP status text', () => {
    expect(isRejectedSession([{ message: 'JWT expired' }])).toBe(true);
    expect(isRejectedSession([{ message: 'Invalid JWT' }])).toBe(true);
    expect(isRejectedSession([{ message: 'Request failed with status 401' }])).toBe(true);
    expect(isRejectedSession([{ message: 'not authenticated' }])).toBe(true);
  });

  it('keeps retrying when the failure is a network or timeout problem', () => {
    expect(isRejectedSession([{ message: 'Failed to fetch' }])).toBe(false);
    expect(isRejectedSession([{ message: 'Account loading timed out' }])).toBe(false);
    expect(isRejectedSession([{ message: 'TypeError: Load failed' }])).toBe(false);
  });

  it('keeps retrying when only some reads failed', () => {
    expect(isRejectedSession([
      { message: 'JWT expired' },
      { message: 'Failed to fetch' },
    ])).toBe(false);
  });

  it('ignores reads that returned no error at all', () => {
    expect(isRejectedSession([null, undefined])).toBe(false);
  });
});

describe('clearPersistedSession', () => {
  it('removes only Supabase auth keys', () => {
    localStorage.setItem('sb-uqinpckirpatvkxyizqf-auth-token', '{"access_token":"x"}');
    localStorage.setItem('tracker.native-faceid.enabled.v1', '1');
    clearPersistedSession();
    expect(localStorage.getItem('sb-uqinpckirpatvkxyizqf-auth-token')).toBeNull();
    expect(localStorage.getItem('tracker.native-faceid.enabled.v1')).toBe('1');
    localStorage.clear();
  });
});
