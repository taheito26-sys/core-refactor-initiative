import { supabase } from '@/integrations/supabase/client';
import { getNativePlugin, isAndroid } from '@/platform/runtime';

export const NATIVE_PUSH_TOKEN_KEY = 'push_device_token';
/** Must match the channel id in the FCM payload and the raw sound resource. */
export const P2P_ALARM_CHANNEL_ID = 'p2p_alerts_v1';
export const P2P_ALARM_SOUND = 'p2p_alarm';

type AlarmChannelPlugin = {
  createChannel?: (channel: {
    id: string;
    name: string;
    description?: string;
    sound?: string;
    importance?: number;
    visibility?: number;
    vibration?: boolean;
    lights?: boolean;
  }) => Promise<void>;
};

/**
 * Android 8+ ignores the per-notification sound for channel-based pushes. The
 * channel owns the sound, so create a dedicated maximum-importance channel
 * with the bundled alarm before registering the FCM token.
 */
export async function ensureNativeP2PAlarmChannel(): Promise<void> {
  if (!isAndroid()) return;
  const push = getNativePlugin<AlarmChannelPlugin>('PushNotifications');
  if (!push?.createChannel) return;
  try {
    await push.createChannel({
      id: P2P_ALARM_CHANNEL_ID,
      name: 'P2P order alerts',
      description: 'Loud alarm for open Binance P2P orders',
      sound: P2P_ALARM_SOUND,
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
    });
  } catch (err) {
    console.warn('[push-reg] Could not create the P2P alarm channel:', err);
  }
}

/** Removes this device's FCM/APNs token when the user signs out. */
export async function unregisterNativePushToken(): Promise<void> {
  try {
    const token = localStorage.getItem(NATIVE_PUSH_TOKEN_KEY);
    if (!token) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.rpc as any)('unregister_push_token', { _token: token });
    localStorage.removeItem(NATIVE_PUSH_TOKEN_KEY);
  } catch {
    // Signing out must never fail because of push cleanup.
  }
}
