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
