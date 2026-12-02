import { describe, expect, it } from 'vitest';
import { parseAndroidRelease } from '@/lib/native-app-update';

const valid = {
  buildId: 'abc',
  android: {
    versionCode: 7,
    versionName: '1.6',
    apkUrl: 'https://qtrp2ptracker.vercel.app/downloads/raseed-v1.6-debug.apk',
    size: 123,
    sha256: 'a'.repeat(64),
  },
};

describe('parseAndroidRelease', () => {
  it('reads the Android release from the hosted version manifest', () => {
    expect(parseAndroidRelease(valid)).toEqual(valid.android);
  });

  it('ignores a web-only manifest', () => {
    expect(parseAndroidRelease({ buildId: 'abc' })).toBeNull();
  });

  it('rejects an insecure APK URL', () => {
    expect(parseAndroidRelease({ android: { ...valid.android, apkUrl: 'http://example.com/app.apk' } })).toBeNull();
  });

  it('rejects a missing or invalid version', () => {
    expect(parseAndroidRelease({ android: { ...valid.android, versionCode: 0 } })).toBeNull();
    expect(parseAndroidRelease({ android: { ...valid.android, versionName: '  ' } })).toBeNull();
  });
});

describe('Raseed Lite updates', () => {
  const manifest = {
    android: { versionCode: 14, versionName: '2.3', apkUrl: 'https://example.com/raseed-v2.3-debug.apk' },
    android_lite: { versionCode: 14, versionName: '2.3', apkUrl: 'https://example.com/raseed-v2.3-lite.apk' },
  };
  it('a Lite install is offered only the Lite APK, never the SMS-reading one', () => {
    expect(parseAndroidRelease(manifest, 'lite')?.apkUrl).toContain('-lite.apk');
    expect(parseAndroidRelease({ android: manifest.android }, 'lite')).toBeNull();
  });
  it('the full app keeps getting the full APK', () => {
    expect(parseAndroidRelease(manifest)?.apkUrl).toContain('-debug.apk');
    expect(parseAndroidRelease(manifest, 'full')?.apkUrl).toContain('-debug.apk');
  });
});
