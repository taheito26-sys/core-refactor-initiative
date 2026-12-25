// node --test supabase/tests/call-session.test.mjs (Node 24)
// Run the actual edge handler with stubbed Deno, Supabase and TURN services.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

let handle, auth, rows, queries, writes, relayRequests;
globalThis.Deno = {
  serve: fn => { handle = fn; },
  env: { get: key => ['CLOUDFLARE_TURN_TOKEN', 'CLOUDFLARE_TURN_KEY_ID'].includes(key) ? 'test' : undefined },
};
globalThis.fetch = async () => {
  relayRequests++;
  return Response.json({ iceServers: [{ urls: 'turn:example.test:3478', username: 'test', credential: 'temporary' }] });
};
globalThis.testClient = {
  auth: { getUser: () => auth() },
  from(table) {
    queries.push(table);
    const filters = {};
    return {
      select() { return this; }, order() { return this; }, limit() { return this; },
      in() { return this; }, is() { return this; },
      eq(key, value) { filters[key] = value; return this; },
      async maybeSingle() {
        const row = rows[table];
        const matches = row && Object.entries(filters).every(([key, value]) => row[key] === value);
        return { data: matches ? row : null };
      },
    };
  },
  async rpc(name, args) { writes.push({ name, args }); return { data: 'call' }; },
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('https://esm.sh/@supabase/supabase-js@')) {
      return { shortCircuit: true, url: 'data:text/javascript,export const createClient=()=>globalThis.testClient' };
    }
    return next(specifier, context);
  },
});
await import('../functions/call-session/index.ts');
hooks.deregister();

beforeEach(() => {
  auth = async () => ({ data: { user: { id: 'member' } } });
  rows = {
    chat_room_members: { id: 'membership', room_id: 'room', user_id: 'member' },
    chat_rooms: { id: 'room', policy_id: 'policy' },
    chat_room_policies: { id: 'policy', allow_calls: true },
    chat_calls: { id: 'call', room_id: 'room', status: 'active' },
  };
  queries = [];
  writes = [];
  relayRequests = 0;
});

function invoke(action) {
  return handle(new Request('https://example.test', {
    method: 'POST', headers: { Authorization: 'Bearer test-session' },
    body: JSON.stringify({ action, room_id: action === 'end' ? undefined : 'room', call_id: 'call' }),
  }));
}

for (const action of ['start', 'join', 'end']) {
  test(action + ' requires verified identity before database or relay access', async () => {
    auth = async () => ({ error: { status: 401 }, data: { user: null } });
    assert.equal((await invoke(action)).status, 401);
    auth = async () => ({ data: { user: null } });
    assert.equal((await invoke(action)).status, 401);
    auth = async () => { throw new Error('offline'); };
    assert.equal((await invoke(action)).status, 503);
    auth = async () => ({ error: { status: 503 } });
    assert.equal((await invoke(action)).status, 503);
    assert.deepEqual(queries, []);
    assert.deepEqual(writes, []);
    assert.equal(relayRequests, 0);
  });
  test(action + ' requires room membership', async () => {
    delete rows.chat_room_members;
    assert.equal((await invoke(action)).status, 403);
    assert.deepEqual(writes, []);
    assert.equal(relayRequests, 0);
  });
  test(action + ' permits a verified room member', async () => {
    const response = await invoke(action);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.call_id, 'call');
    assert.equal(relayRequests, action === 'end' ? 0 : 1);
    if (action !== 'end') assert.ok(body.ice_config.iceServers.some(s => s.credential === 'temporary'));
    if (action === 'start') assert.equal(writes[0].args._ice_config, null);
    if (action === 'end') assert.equal(writes[0].name, 'chat_end_call');
  });
}
test('join must match the authorized room and its policy', async () => {
  rows.chat_calls.room_id = 'different';
  assert.equal((await invoke('join')).status, 404);
  rows.chat_calls.room_id = 'room';
  delete rows.chat_room_policies;
  assert.equal((await invoke('join')).status, 403);
  assert.equal(relayRequests, 0);
});

test('no provider means public STUN only, even with old static settings', async () => {
  const original = Deno.env.get;
  try {
    Deno.env.get = key => ({ TURN_URL: 'turn:example.test', TURN_USERNAME: 'user', TURN_CREDENTIAL: 'legacy' })[key];
    const response = await invoke('join');
    assert.equal(response.status, 200);
    const { ice_config } = await response.json();
    assert.ok(ice_config.iceServers.length > 0);
    assert.ok(ice_config.iceServers.every(s => s.urls.startsWith('stun:') && !s.credential));
    assert.equal(relayRequests, 0);
  } finally {
    Deno.env.get = original;
  }
});
