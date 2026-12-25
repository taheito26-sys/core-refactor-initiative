import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativeAppVersion {
  versionCode: number;
  versionName: string;
  packageName: string;
  /** 'lite' for Raseed Lite (built without SMS permissions); absent on APKs older than 2.3. */
  variant?: 'full' | 'lite';
}

export interface AndroidRelease {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  size?: number;
  sha256: string;
}

export interface NativeDownloadProgress {
  bytesDownloaded: number;
  totalBytes: number;
  progress: number;
  status: number;
}

export interface NativePendingUpdate {
  status: 'none' | 'downloading' | 'ready';
  versionName?: string;
}

export interface NativeUpdateResult {
  status: 'downloading' | 'installing' | 'permission_required' | 'up_to_date';
}

interface AppUpdaterPlugin {
  getVersion(): Promise<NativeAppVersion>;
  getPendingUpdate(): Promise<NativePendingUpdate>;
  downloadAndInstall(options: {
    url: string;
    versionCode: number;
    versionName: string;
    sha256: string;
  }): Promise<NativeUpdateResult>;
  install(): Promise<NativeUpdateResult>;
  addListener(
    eventName: 'downloadProgress',
    listener: (event: NativeDownloadProgress) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'downloadComplete',
    listener: (event: { versionName?: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'installStarted',
    listener: (event: { status: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'downloadFailed',
    listener: (event: { reason?: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export const AppUpdater = registerPlugin<AppUpdaterPlugin>('AppUpdater');

/** True only inside the packaged Android app, never in a browser or the PWA. */
export function isAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

const DEFAULT_MANIFEST_URL = 'https://qtrp2ptracker.vercel.app/app-version.json';

/** Validate the hosted manifest so a malformed or insecure URL is never downloaded. */
export function parseAndroidRelease(value: unknown, variant: 'full' | 'lite' = 'full'): AndroidRelease | null {
  if (!value || typeof value !== 'object') return null;
  // Lite updates only to Lite: the full APK can read SMS, which Play Protect blocks on a friend's phone.
  const android = variant === 'lite'
    ? (value as { android_lite?: unknown }).android_lite
    : (value as { android?: unknown }).android;
  if (!android || typeof android !== 'object') return null;
  const raw = android as Record<string, unknown>;
  const versionCode = Number(raw.versionCode);
  const versionName = typeof raw.versionName === 'string' ? raw.versionName.trim() : '';
  const apkUrl = typeof raw.apkUrl === 'string' ? raw.apkUrl.trim() : '';
  if (!Number.isInteger(versionCode) || versionCode <= 0 || versionCode > 2100000000) return null;
  if (!/^\d+(?:\.\d+){1,3}$/.test(versionName)) return null;
  const suffix = variant === 'lite' ? 'lite' : 'debug';
  if (apkUrl !== `https://raw.githubusercontent.com/taheito26-sys/core-refactor-initiative/main/downloads/raseed-v${versionName}-${suffix}.apk`) return null;
  if (typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.sha256)) return null;
  return {
    versionCode,
    versionName,
    apkUrl,
    size: Number.isFinite(Number(raw.size)) ? Number(raw.size) : undefined,
    sha256: raw.sha256,
  };
}

export async function fetchAndroidRelease(variant: 'full' | 'lite' = 'full'): Promise<AndroidRelease | null> {
  const configured = import.meta.env.VITE_APP_UPDATE_URL;
  const manifestUrl = typeof configured === 'string' && configured.trim()
    ? configured.trim()
    : DEFAULT_MANIFEST_URL;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`${manifestUrl}${manifestUrl.includes('?') ? '&' : '?'}t=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return parseAndroidRelease(await response.json(), variant);
  } finally {
    window.clearTimeout(timeout);
  }
}
