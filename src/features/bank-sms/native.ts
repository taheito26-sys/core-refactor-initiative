import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isAndroid } from '@/platform/runtime';
import type { RawSms } from './parser';
import { normalizeSender } from './links';

type SmsPermissionState = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';

interface SmsBalancePlugin {
  checkPermissions(): Promise<{ sms: SmsPermissionState }>;
  requestPermissions(): Promise<{ sms: SmsPermissionState }>;
  readInbox(opts: { sinceMs: number; limit?: number; senders?: string[] }): Promise<{ messages: RawSms[] }>;
  drainPending(): Promise<{ messages: RawSms[] }>;
  setLinkedSenders(opts: { senders: string[] }): Promise<void>;
  addListener(event: 'smsReceived', cb: () => void): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<SmsBalancePlugin>('SmsBalance');

/** SMS reading exists only in the full Android app; Raseed Lite is built without it. */
export const isSmsBalanceSupported = (): boolean => isAndroid() && Capacitor.isPluginAvailable('SmsBalance');

export async function getSmsPermission(): Promise<SmsPermissionState> {
  return (await plugin.checkPermissions()).sms;
}

export async function requestSmsPermission(): Promise<SmsPermissionState> {
  return (await plugin.requestPermissions()).sms;
}

/** Read from the permission-protected inbox. Older APKs ignore sender filters. */
export async function fetchBalanceSms(sinceMs: number, senders?: string[]): Promise<RawSms[]> {
  const { messages } = await plugin.readInbox(senders ? { sinceMs, senders } : { sinceMs });
  if (!senders) return messages;
  const allowed = new Set(senders.map(normalizeSender));
  return messages.filter((m) => allowed.has(normalizeSender(m.address)));
}

/** Stop older Android builds from duplicating SMS bodies in preferences.
 * The inbox remains available for catch-up on app resume. */
export async function retireSmsQueue(): Promise<void> {
  if (!isSmsBalanceSupported()) return;
  await plugin.setLinkedSenders({ senders: [] }).catch(() => {});
  await plugin.drainPending().catch(() => {});
}

export function onSmsReceived(cb: () => void): Promise<PluginListenerHandle> {
  return plugin.addListener('smsReceived', cb);
}
