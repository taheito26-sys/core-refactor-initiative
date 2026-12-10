#!/usr/bin/env node
/**
 * Catches the failure that looks like a blank app: `cap sync` copies `dist/`
 * into the native projects, and if that copy is missing, empty or points at
 * asset names the folder does not contain, the WebView has nothing to run.
 *
 * Usage: node scripts/verify-native-public.mjs [ios|android ...]
 * Defaults to every target that exists. Exits non-zero when a target is broken.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';

const TARGETS = {
  ios: 'ios/App/App/public',
  android: 'android/app/src/main/assets/public',
};

const requested = process.argv.slice(2).filter(arg => !arg.startsWith('-'));
const names = requested.length ? requested : Object.keys(TARGETS);
const problems = [];
let checked = 0;

for (const name of names) {
  const dir = TARGETS[name];
  if (!dir) {
    problems.push(`unknown target "${name}" (expected ${Object.keys(TARGETS).join(', ')})`);
    continue;
  }
  if (!existsSync(dir)) {
    console.log(`skip ${name}: ${dir} does not exist yet (run "npx cap add ${name}")`);
    continue;
  }
  checked += 1;
  const indexPath = join(dir, 'index.html');
  if (!existsSync(indexPath)) {
    problems.push(`${name}: ${dir}/index.html is missing — the web build was never copied`);
    continue;
  }
  const html = readFileSync(indexPath, 'utf8');
  if (!/<script[^>]+src=/.test(html)) {
    problems.push(`${name}: index.html has no script tag — the web build is incomplete`);
  }
  const referenced = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)]
    .map(match => match[1])
    .filter(url => !url.startsWith('//'))
    .map(url => url.split('?')[0].split('#')[0]);
  const missing = referenced.filter(url => !existsSync(join(dir, url.replace(/^\//, ''))));
  if (missing.length) {
    problems.push(`${name}: index.html references ${missing.length} file(s) that are not in ${dir}: ${missing.slice(0, 5).join(', ')}`);
  }
  const assets = join(dir, 'assets');
  const assetCount = existsSync(assets) ? readdirSync(assets).length : 0;
  const size = (() => {
    let total = 0;
    const walk = (path) => {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        const child = join(path, entry.name);
        if (entry.isDirectory()) walk(child);
        else total += statSync(child).size;
      }
    };
    walk(dir);
    return total;
  })();
  console.log(`${name}: ${dir} — index.html ok, ${assetCount} assets, ${(size / 1024 / 1024).toFixed(1)} MB`);
  if (assetCount === 0) problems.push(`${name}: ${dir}/assets is empty`);
  if (size < 500 * 1024) problems.push(`${name}: only ${(size / 1024).toFixed(0)} kB copied — the build looks truncated`);
}

if (!checked) {
  console.log('No native project to check.');
  process.exit(0);
}

if (problems.length) {
  console.error('\nNative web assets are not usable:');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('\nFix: npm run build && npx cap sync, then rebuild the app.');
  process.exit(1);
}

console.log('\nNative web assets look complete.');
