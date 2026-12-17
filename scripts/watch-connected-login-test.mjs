import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
Deno.env.set('SUPABASE_URL', 'https://localhost.invalid');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
let handle;
Deno.serve = (fn) => {
  handle = fn;
};
const writes = [];
let count = 1;
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(url).pathname,
    method = init.method ?? 'GET';
  const reply = (x) => Response.json(x);
  if (method === 'HEAD') return new Response(null, { headers: { 'content-range': '0-0/' + count } });
  if (method === 'POST') {
    writes.push([path, JSON.parse(init.body)]);
    return path === '/auth/v1/admin/users' ? reply({ id: 'new-user' }) : new Response(null, { status: 201 });
  }
  if (path === '/auth/v1/user') return reply({ id: 'owner' });
  if (path.endsWith('/merchant_profiles')) return reply([{ merchant_id: 'A', status: 'active' }]);
  if (path.endsWith('/profiles')) return reply({ role: 'merchant', status: 'approved' });
  if (path.endsWith('/customer_merchant_connections'))
    return reply(String(url).includes('select=id') ? { id: 'exact-connection' } : []);
  throw new Error(path);
};
await import(pathToFileURL(Deno.cwd() + '/supabase/functions/admin-create-customer-login/index.ts').href);
async function run(portalType) {
  writes.length = 0;
  const response = await handle(
    new Request('https://localhost.invalid', {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: JSON.stringify({
        portalType,
        username: 'testwatch',
        password: 'test-only-123',
        displayName: 'Owner',
        customerId: 'CUS-01',
        owner_id: 'untrusted',
        merchant_id: 'untrusted',
      }),
    }),
  );
  return [response.status, await response.json()];
}
assert.equal((await run(undefined))[0], 200);
assert.ok(!writes.some(([path]) => path.endsWith('/watch_portal_logins')));
assert.equal((await run('invalid'))[0], 400);
assert.equal(writes.length, 0);
count = 2;
assert.equal((await run('watches'))[0], 409);
assert.equal(writes.length, 0);
count = 1;
const result = await run('watches');
assert.equal(result[0], 200);
assert.deepEqual(writes.at(-1), [
  '/rest/v1/watch_portal_logins',
  {
    owner_id: 'owner',
    merchant_id: 'A',
    customer_user_id: 'new-user',
    customer_key: 'CUS-01',
    connection_id: 'exact-connection',
  },
]);
console.log('Default, invalid, multi-operator and linked watch login tests passed');
