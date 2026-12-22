import { registerPlugin } from '@capacitor/core';
import { isAndroid } from '@/platform/runtime';

interface VaultKeyPlugin {
  status(o: { userId: string }): Promise<{ available: boolean; enrolled: boolean }>;
  store(o: { userId: string; key: string; title: string; cancel: string }): Promise<void>;
  retrieve(o: { userId: string; title: string; cancel: string }): Promise<{ key: string }>;
  clear(o: { userId: string }): Promise<void>;
}

const plugin = registerPlugin<VaultKeyPlugin>('VaultKey');

/** Only Android apps built with the plugin (2.95 and later) can use the fingerprint. */
export async function fingerprintStatus(userId: string) {
  const none = { available: false, enrolled: false };
  if (!isAndroid()) return none;
  try {
    return await plugin.status({ userId });
  } catch {
    return none;
  }
}

export const storeFingerprintKey = (userId: string, key: string, title: string, cancel: string) =>
  plugin.store({ userId, key, title, cancel });

export const readFingerprintKey = async (userId: string, title: string, cancel: string) =>
  (await plugin.retrieve({ userId, title, cancel })).key;

export const clearFingerprintKey = (userId: string) => plugin.clear({ userId });
