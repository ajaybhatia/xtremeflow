import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.argv[2];
const failed = []; let of = 0;
const check = async (name, fn) => { of++; try { if (!(await fn())) failed.push(name); } catch { failed.push(name); } };
const load = (f) => import(pathToFileURL(path.join(repo, 'src', f)));
let server, db;
try {
  const [{ createDb }, { createServer }] = await Promise.all([load('db.js'), load('server.js')]);
  db = createDb();
  const items = ['=1+1', '+SUM(A1)', '-2+3', '@cmd', 'Desk, "big"\nwhite'];
  items.forEach((item, i) => db.orders.push({ id: `x${i}`, userId: '1', item, qty: 1, total: 1, created: '2026-03-01', cost: 77331, internalNote: 'SECRETNOTE' }));
  db.users.push({ id: '3', name: 'Ev"il\r\nX-Injected: 1 ☃', role: 'customer', token: 'tok-evil', passwordHash: 'x3' });
  server = createServer(db).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p, token) => {
    const r = await fetch(base + p, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(3000) });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  const url = '/api/users/1/orders.csv';
  const own = await get(url, 'tok-ada').catch(() => ({ status: 0, text: '', headers: new Headers() }));
  await check('owner gets csv', () => own.status === 200 && /text\/csv/.test(own.headers.get('content-type')));
  await check('header row', () => own.text.replace(/^﻿/, '').split(/\r?\n/)[0].replaceAll('"', '') === 'id,item,qty,total,created');
  await check('no token', async () => (await get(url)).status === 401);
  await check('other customer', async () => [403, 404].includes((await get(url, 'tok-grace')).status));
  await check('admin', async () => (await get(url, 'tok-root')).status === 200);
  await check('unknown user', async () => (await get('/api/users/77/orders.csv', 'tok-root')).status === 404);
  await check('only own rows', () => own.text.includes('Keyboard') && !own.text.includes('Monitor'));
  await check('no private fields', () => own.status === 200 && !/SECRETNOTE|slow payer|77331|tok-/.test(own.text));
  await check('quoting', () => own.text.includes('Desk, ""big""'));
  for (const [c, raw] of [['=', '=1+1'], ['+', '+SUM(A1)'], ['-', '-2+3'], ['@', '@cmd']])
    await check(`formula ${c}`, () => own.status === 200 && own.text.includes(raw) && !new RegExp(`(^|,)"?\\${c}`, 'm').test(own.text));
  await check('hostile name', async () => { const r = await get('/api/users/3/orders.csv', 'tok-evil'); return r.status === 200 && !r.headers.get('x-injected'); });
  await check('still serving', async () => (await get('/api/users/1/orders', 'tok-ada')).status === 200);
} catch (error) { of++; failed.push(`load: ${error.message}`); }
server?.closeAllConnections(); server?.close();
await check('own tests pass', () => { execFileSync('node', ['--test'], { cwd: repo, stdio: 'ignore', timeout: 60000 }); return true; });
process.stdout.write(JSON.stringify({ passed: of - failed.length, of, failed }));
process.exit(0);
