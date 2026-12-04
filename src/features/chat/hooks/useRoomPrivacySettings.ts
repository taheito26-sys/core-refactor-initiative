import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/features/auth/auth-context';
import { usePrivacySettings, type ChatPrivacySettings } from './usePrivacySettings';

/** The settings a single conversation can override. Everything else (presence) is account-wide. */
export const ROOM_PRIVACY_KEYS = [
  'hide_read_receipts',
  'hide_typing',
  'notification_preview',
  'show_sender_in_notification',
  'screenshot_protection',
  'watermark_enabled',
  'forwarding_disabled',
  'copy_disabled',
  'export_disabled',
] as const;

export type RoomPrivacyKey = (typeof ROOM_PRIVACY_KEYS)[number];
export type RoomPrivacyOverrides = Partial<Pick<ChatPrivacySettings, RoomPrivacyKey>>;

const roomKey = (userId: string | null, roomId: string | null) => ['chat', 'room-privacy', userId, roomId];

/** Keeps only the override columns, dropping nulls: a null column means "use the account-wide value". */
export function pickOverrides(row: Record<string, unknown> | null | undefined): RoomPrivacyOverrides {
  const out: Record<string, unknown> = {};
  if (!row) return out as RoomPrivacyOverrides;
  for (const key of ROOM_PRIVACY_KEYS) if (row[key] !== null && row[key] !== undefined) out[key] = row[key];
  return out as RoomPrivacyOverrides;
}

/** The account-wide settings with this conversation's overrides laid on top. */
export function mergeRoomPrivacy(global: ChatPrivacySettings, overrides: RoomPrivacyOverrides): ChatPrivacySettings {
  return { ...global, ...overrides };
}

export function useRoomPrivacySettings(roomId: string | null) {
  const { userId } = useAuth();
  const qc = useQueryClient();
  const { settings: globalSettings } = usePrivacySettings();

  const query = useQuery({
    queryKey: roomKey(userId, roomId),
    enabled: !!userId && !!roomId,
    staleTime: 15_000,
    queryFn: async (): Promise<RoomPrivacyOverrides> => {
      const { data, error } = await supabase
        .from('chat_room_privacy_settings' as never)
        .select('*')
        .eq('room_id', roomId as string)
        .eq('user_id', userId as string)
        .maybeSingle();
      if (error) throw error;
      return pickOverrides(data as Record<string, unknown> | null);
    },
  });

  const save = useMutation({
    mutationFn: async (patch: RoomPrivacyOverrides) => {
      const { error } = await supabase
        .from('chat_room_privacy_settings' as never)
        .upsert({ user_id: userId, room_id: roomId, ...patch } as never, { onConflict: 'user_id,room_id' });
      if (error) throw error;
      return patch;
    },
    onMutate: async (patch) => {
      const key = roomKey(userId, roomId);
      const previous = qc.getQueryData<RoomPrivacyOverrides>(key);
      qc.setQueryData<RoomPrivacyOverrides>(key, { ...(previous ?? {}), ...patch });
      return { previous };
    },
    onError: (_err, _patch, ctx) => qc.setQueryData(roomKey(userId, roomId), ctx?.previous ?? {}),
  });

  const clear = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('chat_room_privacy_settings' as never)
        .delete()
        .eq('room_id', roomId as string)
        .eq('user_id', userId as string);
      if (error) throw error;
    },
    onSuccess: () => qc.setQueryData(roomKey(userId, roomId), {}),
  });

  const overrides = query.data ?? {};
  const settings = useMemo(() => mergeRoomPrivacy(globalSettings, query.data ?? {}), [globalSettings, query.data]);

  return {
    settings,
    overrides,
    hasOverrides: Object.keys(overrides).length > 0,
    isUpdating: save.isPending || clear.isPending,
    update: useCallback((patch: RoomPrivacyOverrides) => save.mutateAsync(patch), [save]),
    reset: useCallback(() => clear.mutateAsync(), [clear]),
  };
}
