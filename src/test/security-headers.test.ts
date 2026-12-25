import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
const globalHeaders = config.headers.find((rule: { source: string }) => rule.source === '/(.*)');
const headers = Object.fromEntries(globalHeaders.headers.map(({ key, value }: { key: string; value: string }) => [key, value]));
const csp = headers['Content-Security-Policy'] as string;
const scripts = csp.split('; ').find(rule => rule.startsWith('script-src '))!;

it('denies framing, content sniffing and referrer leaks across all routes', () => {
  expect(headers['X-Frame-Options']).toBe('DENY');
  expect(headers['X-Content-Type-Options']).toBe('nosniff');
  expect(headers['Referrer-Policy']).toBe('no-referrer');
  for (const rule of ["frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'", "script-src-attr 'none'"]) {
    expect(csp.split('; ')).toContain(rule);
  }
  expect(scripts).not.toMatch(/'unsafe-inline'|'unsafe-eval'|\*/);
});

it.each(['install.html', 'auth/refresh.html'])('allows the reviewed inline script on %s', file => {
  const script = readFileSync('public/' + file, 'utf8').replace(/\r\n/g, '\n').match(/<script>([\s\S]+?)<\/script>/)![1];
  const digest = createHash('sha256').update(script).digest('base64');
  expect(scripts).toContain("'sha256-" + digest + "'");
});

it('preserves the pinned local OCR worker and WebAssembly loader', () => {
  const pkg = JSON.parse(readFileSync('node_modules/tesseract.js/package.json', 'utf8'));
  expect(scripts).toContain('https://cdn.jsdelivr.net/npm/tesseract.js@v' + pkg.version + '/dist/worker.min.js');
  expect(scripts).toContain('https://cdn.jsdelivr.net/npm/tesseract.js-core@v' + pkg.dependencies['tesseract.js-core'].slice(1) + '/');
  expect(csp).toContain("worker-src 'self' blob:");
  expect(scripts).toContain("'wasm-unsafe-eval'");
});
