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

/**
 * Inbox messages newer than `sinceMs` plus any queued while the app was closed.
 * With `senders`, only those banks are read; the result is filtered here as
 * well because an older APK ignores the option.
 */
export async function fetchBalanceSms(sinceMs: number, senders?: string[]): Promise<RawSms[]> {
  const [inbox, pending] = await Promise.all([
    plugin.readInbox(senders ? { sinceMs, senders } : { sinceMs }),
    plugin.drainPending(),
  ]);
  const messages = [...inbox.messages, ...pending.messages];
  if (!senders) return messages;
  const allowed = new Set(senders.map(normalizeSender));
  return messages.filter((m) => allowed.has(normalizeSender(m.address)));
}

/** Tells the native receiver which banks it may queue while the app is closed. Older APKs lack it. */
export async function setLinkedSenders(senders: string[]): Promise<void> {
  try {
    await plugin.setLinkedSenders({ senders });
  } catch {
    // Older APK: incoming SMS are still filtered in fetchBalanceSms.
  }
}

export function onSmsReceived(cb: () => void): Promise<PluginListenerHandle> {
  return plugin.addListener('smsReceived', cb);
}
