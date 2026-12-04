import { describe, expect, it } from 'vitest';
import { DEFAULT_PRIVACY_SETTINGS, type ChatPrivacySettings } from '@/features/chat/hooks/usePrivacySettings';
import { mergeRoomPrivacy, pickOverrides } from '@/features/chat/hooks/useRoomPrivacySettings';

const global: ChatPrivacySettings = { user_id: 'u', ...DEFAULT_PRIVACY_SETTINGS, hide_typing: true, updated_at: '' };

describe('per-conversation privacy', () => {
  it('keeps only override columns and drops nulls', () => {
    const row = { user_id: 'u', room_id: 'r', hide_read_receipts: true, hide_typing: null, watermark_enabled: false, updated_at: 'x' };
    expect(pickOverrides(row)).toEqual({ hide_read_receipts: true, watermark_enabled: false });
  });

  it('returns no overrides when the conversation was never customised', () => {
    expect(pickOverrides(null)).toEqual({});
    expect(mergeRoomPrivacy(global, {})).toEqual(global);
  });

  it('lets a conversation override the account setting in either direction', () => {
    const merged = mergeRoomPrivacy(global, { hide_typing: false, hide_read_receipts: true });
    expect(merged.hide_typing).toBe(false);
    expect(merged.hide_read_receipts).toBe(true);
  });

  it('never touches account-wide presence settings', () => {
    const merged = mergeRoomPrivacy({ ...global, invisible_mode: true }, pickOverrides({ invisible_mode: false, hide_typing: false } as never));
    expect(merged.invisible_mode).toBe(true);
  });
});
