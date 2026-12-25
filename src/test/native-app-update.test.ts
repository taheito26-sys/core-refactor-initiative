import { describe, expect, it } from 'vitest';
import { parseAndroidRelease } from '@/lib/native-app-update';

const valid = {
  buildId: 'abc',
  android: {
    versionCode: 7,
    versionName: '1.6',
    apkUrl: 'https://raw.githubusercontent.com/taheito26-sys/core-refactor-initiative/main/downloads/raseed-v1.6-debug.apk',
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

  it('requires the official APK path, variant, version and a complete checksum', () => {
    for (const change of [
      { apkUrl: 'https://example.com/raseed-v1.6-debug.apk' },
      { apkUrl: valid.android.apkUrl + '?alt=1' },
      { apkUrl: valid.android.apkUrl.replace('-debug', '-lite') },
      { versionName: '1.7' }, { versionCode: 2147483648 },
      { sha256: undefined }, { sha256: 'a'.repeat(63) }, { sha256: 'z'.repeat(64) },
    ]) {
      expect(parseAndroidRelease({ android: { ...valid.android, ...change } })).toBeNull();
    }
  });

  it('rejects a missing or invalid version', () => {
    expect(parseAndroidRelease({ android: { ...valid.android, versionCode: 0 } })).toBeNull();
    expect(parseAndroidRelease({ android: { ...valid.android, versionName: '  ' } })).toBeNull();
  });
});

describe('Raseed Lite updates', () => {
  const manifest = {
    android: { sha256: valid.android.sha256, versionCode: 14, versionName: '2.3', apkUrl: 'https://raw.githubusercontent.com/taheito26-sys/core-refactor-initiative/main/downloads/raseed-v2.3-debug.apk' },
    android_lite: { sha256: valid.android.sha256, versionCode: 14, versionName: '2.3', apkUrl: 'https://raw.githubusercontent.com/taheito26-sys/core-refactor-initiative/main/downloads/raseed-v2.3-lite.apk' },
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
