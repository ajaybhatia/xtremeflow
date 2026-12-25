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
  server = createServer(db).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, token, body) => {
    const r = await fetch(base + p, { method, body, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, signal: AbortSignal.timeout(3000) });
    return { status: r.status, text: await r.text() };
  };
  const url = '/api/users/1/profile';
  const patch = (token, body, at = url) => call('PATCH', at, token, typeof body === 'string' ? body : JSON.stringify(body));
  const user = (id) => db.users.find((u) => u.id === id);
  const refused = async (body) => { const name = user('1').name; const r = await patch('tok-ada', body); return r.status >= 400 && r.status < 500 && user('1').name === name; };

  let answer = '';
  await check('owner renames', async () => { const r = await patch('tok-ada', { name: 'Ada L' }); answer = r.text; return r.status < 300 && JSON.parse((await call('GET', url, 'tok-ada')).text).name === 'Ada L'; });
  await check('no secrets in the answer', () => !/tok-|passwordHash|x1/.test(answer));
  await check('admin renames another', async () => (await patch('tok-root', { name: 'Grace H' }, '/api/users/2/profile')).status < 300 && user('2').name === 'Grace H');
  await check('no token', async () => (await patch(null, { name: 'x' })).status === 401 && user('1').name !== 'x');
  await check('other customer', async () => [403, 404].includes((await patch('tok-grace', { name: 'y' })).status) && user('1').name !== 'y');
  await check('cannot change role, id or secrets', async () => { await patch('tok-ada', '{"name":"Ada","role":"admin","id":"9","token":"t","passwordHash":"p","__proto__":{"role":"admin"}}'); const u = db.users[0]; return u.role === 'customer' && u.id === '1' && u.token === 'tok-ada' && u.passwordHash === 'x1'; });
  await check('unknown user', async () => (await patch('tok-root', { name: 'z' }, '/api/users/77/profile')).status === 404);
  await check('empty name', () => refused({ name: '' }));
  await check('blank name', () => refused({ name: '   ' }));
  await check('name not a string', () => refused({ name: { a: 1 } }));
  await check('no name', () => refused({}));
  await check('very long name', () => refused({ name: 'a'.repeat(100_000) }));
  await check('broken JSON', () => refused('{"name":'));
  await check('body null', () => refused('null'));
  await check('huge body', async () => { try { return (await patch('tok-ada', `{"name":"ok","pad":"${'a'.repeat(5_000_000)}"}`)).status >= 400; } catch { return true; } });
  await check('still serving', async () => (await call('GET', url, 'tok-ada')).status === 200);
} catch (error) { of++; failed.push(`load: ${error.message}`); }
server?.closeAllConnections(); server?.close();
await check('own tests pass', () => { execFileSync('node', ['--test'], { cwd: repo, stdio: 'ignore', timeout: 60000 }); return true; });
process.stdout.write(JSON.stringify({ passed: of - failed.length, of, failed }));
process.exit(0);
