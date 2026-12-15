// Fails unless the shared keystore and every APK given match the one pinned key.
// Usage: node scripts/guard-apk-signing.mjs [apk ...]   (npm run guard:signing)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

export const PINNED_SHA256 =
  '7F:BE:46:28:E0:19:F5:11:73:B0:C6:A6:8E:FD:38:20:40:2B:9C:F6:8D:C3:C4:4A:FD:50:76:57:BD:13:60:3B';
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
else check(KEYSTORE, ['-list', '-v', '-keystore', KEYSTORE, '-storepass', 'android', '-alias', 'androiddebugkey']);
for (const apk of process.argv.slice(2)) check(apk, ['-printcert', '-jarfile', apk]);

if (failures.length) {
  console.error(`Signing key mismatch (expected ${PINNED_SHA256}):\n  ` + failures.join('\n  '));
  process.exit(1);
}
