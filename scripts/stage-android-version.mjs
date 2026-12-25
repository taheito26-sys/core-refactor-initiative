// Use the next version in an isolated candidate build. The published manifest
// continues to use the checked-in Gradle version until both APKs are verified.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { versionCode, versionName } = JSON.parse(readFileSync('android/candidate.json', 'utf8'));
const path = 'android/app/build.gradle';
const source = readFileSync(path, 'utf8');
const current = Number(/versionCode\s+(\d+)/.exec(source)?.[1]);
assert(Number.isInteger(versionCode) && versionCode > current && versionCode <= 2100000000);
assert(typeof versionName === 'string' && /^\d+(?:\.\d+){1,3}$/.test(versionName));
assert.match(source, /versionName\s+"[^"]+"/);
assert(!source.includes(`versionName "${versionName}"`));
writeFileSync(path, source.replace(/versionCode\s+\d+/, 'versionCode ' + versionCode)
  .replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`));
