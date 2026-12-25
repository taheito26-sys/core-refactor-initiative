import { expect, test } from '@playwright/test';

test('migrates a session and shares protected PKCE storage across browser tabs and reloads', async ({ context, page }) => {
  const second = await context.newPage();
  const modulePath = '/src/integrations/supabase/auth-storage.ts';
  const name = 'sb-test-auth-token';
  const verifier = name + '-code-verifier';
  const session = JSON.stringify({ access_token: 'synthetic-token', refresh_token: 'synthetic-refresh' });
  const code = JSON.stringify('synthetic-verifier');
  await Promise.all([page.goto('/offline.html'), second.goto('/offline.html')]);

  await page.evaluate(({ name, session }) => localStorage.setItem(name, session), { name, session });
  const [migrated] = await Promise.all([
    page.evaluate(async ({ modulePath, name }) => {
      const { createAuthStorage } = await import(modulePath);
      return createAuthStorage().getItem(name);
    }, { modulePath, name }),
    second.evaluate(async ({ modulePath, verifier, code }) => {
      const { createAuthStorage } = await import(modulePath);
      await createAuthStorage().setItem(verifier, code);
    }, { modulePath, verifier, code }),
  ]);
  expect(migrated).toBe(session);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('synthetic-');
  await Promise.all([page.reload(), second.reload()]);
  const restored = await second.evaluate(async ({ modulePath, name, verifier }) => {
    const { createAuthStorage } = await import(modulePath);
    const store = createAuthStorage();
    return [await store.getItem(name), await store.getItem(verifier)];
  }, { modulePath, name, verifier });
  expect(restored).toEqual([session, code]);

  await page.evaluate(async ({ modulePath, name, verifier }) => {
    const { createAuthStorage } = await import(modulePath);
    const store = createAuthStorage();
    await store.removeItem(verifier);
    await store.removeItem(name);
  }, { modulePath, name, verifier });
  expect(await second.evaluate(({ name, verifier }) => [
    localStorage.getItem(name), localStorage.getItem(verifier),
  ], { name, verifier })).toEqual([null, null]);
});
