import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../../capacitor.config';

function readAndroid(path: string) {
  const content = readFileSync('android/app/src/' + path, 'utf8');
  const doc = new DOMParser().parseFromString(content, 'application/xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
}

describe('Android transport and backup policy', () => {
  it('keeps the live app and WebView resources on secure connections', () => {
    expect(new URL(config.server!.url!).protocol).toBe('https:');
    expect(config.server?.cleartext).toBe(false);
    expect(config.android?.allowMixedContent).toBe(false);
    expect(config.android?.webContentsDebuggingEnabled).toBe(false);
  });

  it('denies cleartext in the manifest and network security configuration', () => {
    const app = readAndroid('main/AndroidManifest.xml').querySelector('application')!;
    expect(app.getAttribute('android:usesCleartextTraffic')).toBe('false');
    expect(app.getAttribute('android:networkSecurityConfig')).toBe('@xml/network_security_config');
    const policy = readAndroid('main/res/xml/network_security_config.xml');
    expect(policy.querySelector('base-config')?.getAttribute('cleartextTrafficPermitted')).toBe('false');
    expect(policy.querySelector('[cleartextTrafficPermitted="true"]')).toBeNull();
    const lite = readAndroid('lite/AndroidManifest.xml').querySelector('application')!;
    expect(lite.getAttribute('android:usesCleartextTraffic')).toBeNull();
    expect(lite.getAttribute('android:networkSecurityConfig')).toBeNull();
  });

  it('excludes account data from Android backup and device transfer', () => {
    const app = readAndroid('main/AndroidManifest.xml').querySelector('application')!;
    expect(app.getAttribute('android:allowBackup')).toBe('false');
    expect(app.getAttribute('android:dataExtractionRules')).toBe('@xml/data_extraction_rules');
    const rules = readAndroid('main/res/xml/data_extraction_rules.xml');
    for (const mode of ['cloud-backup', 'device-transfer']) {
      for (const domain of ['root', 'database', 'sharedpref', 'file', 'external']) {
        expect(rules.querySelector(`${mode} exclude[domain="${domain}"][path="."]`)).toBeTruthy();
      }
    }
  });
});
