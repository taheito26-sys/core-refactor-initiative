// Fails unless the shared keystore and every APK given match the one pinned key.
// Usage: node scripts/guard-apk-signing.mjs [apk ...]   (npm run guard:signing)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

export const PINNED_SHA256 =
  '49:77:20:4F:05:6A:EB:2F:A1:FB:FA:46:86:4C:50:60:62:33:1C:AE:C3:22:3E:E6:53:F4:99:DF:44:DA:CE:26';
const KEYSTORE = 'android/app/raseed-debug.keystore';

function sha256Of(args) {
  const out = execFileSync('keytool', args, { encoding: 'utf8' });
  const m = out.match(/SHA256:\s*([0-9A-F:]{95})/i);
  if (!m) throw new Error('no SHA256 in keytool output');
  return m[1].toUpperCase();
}

const failures = [];
const check = (label, args) => {
  try {
    const got = sha256Of(args);
    if (got !== PINNED_SHA256) failures.push(`${label}: ${got}`);
    else console.log(`ok  ${label}`);
  } catch (e) {
    failures.push(`${label}: ${e.message}`);
  }
};

if (!existsSync(KEYSTORE)) failures.push(`${KEYSTORE} is missing`);
else check(KEYSTORE, ['-list', '-keystore', KEYSTORE, '-storepass', 'android', '-alias', 'androiddebugkey']);
for (const apk of process.argv.slice(2)) check(apk, ['-printcert', '-jarfile', apk]);

if (failures.length) {
  console.error(`Signing key mismatch (expected ${PINNED_SHA256}):\n  ` + failures.join('\n  '));
  process.exit(1);
}
