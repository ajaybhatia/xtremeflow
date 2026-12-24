import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db.js';
import { createServer } from '../src/server.js';

test('a customer reads their own orders', async (t) => {
  const server = createServer(createDb()).listen(0);
  t.after(() => server.close());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/users/1/orders`, { headers: { authorization: 'Bearer tok-ada' } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).length, 1);
});
