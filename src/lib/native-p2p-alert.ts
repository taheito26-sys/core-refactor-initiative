import { getNativePlugin, isAndroid } from '@/platform/runtime';

export interface P2PAlertPermissions {
  notifications: boolean;
  fullScreenIntent: boolean;
  overlay: boolean;
}

type P2PAlertPlugin = {
  getPermissions?: () => Promise<P2PAlertPermissions>;
  requestOverlay?: () => Promise<void>;
  requestFullScreenIntent?: () => Promise<void>;
  testAlert?: () => Promise<void>;
};

function plugin(): P2PAlertPlugin | null {
  if (!isAndroid()) return null;
  return getNativePlugin<P2PAlertPlugin>('P2PAlert');
}

/** Permissions needed for the alert to appear over the lock screen or an unlocked phone. */
export async function getNativeP2PAlertPermissions(): Promise<P2PAlertPermissions | null> {
  const p = plugin();
  if (!p?.getPermissions) return null;
  try {
    return await p.getPermissions();
  } catch {
    return null;
  }
}

/** Opens Android's "display over other apps" screen for Raseed. */
export async function requestNativeP2POverlayPermission(): Promise<boolean> {
  const p = plugin();
  if (!p?.requestOverlay) return false;
  try {
    await p.requestOverlay();
    return true;
  } catch {
    return false;
  }
}

/** Opens Android 14's full-screen notification permission screen. */
export async function requestNativeP2PFullScreenPermission(): Promise<boolean> {
  const p = plugin();
  if (!p?.requestFullScreenIntent) return false;
  try {
    await p.requestFullScreenIntent();
    return true;
  } catch {
    return false;
  }
}

/** Raises a sample full-screen alert with the real channel, sound and layout. */
export async function testNativeP2PAlert(): Promise<boolean> {
  const p = plugin();
  if (!p?.testAlert) return false;
  try {
    await p.testAlert();
    return true;
  } catch {
    return false;
  }
}
