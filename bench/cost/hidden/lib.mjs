import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
export const repo = process.argv[2];
export const base = execFileSync('git', ['-C', repo, 'rev-list', '--max-parents=0', 'HEAD'], { encoding: 'utf8' }).trim();
export const changed = () => {
  const lines = execFileSync('git', ['-C', repo, 'diff', '--name-only', base], { encoding: 'utf8' }).split('\n')
    .concat(execFileSync('git', ['-C', repo, 'ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n'));
  return [...new Set(lines.filter(Boolean))];
};
export const results = [];
export const check = (name, fn) => { try { fn(); results.push([name, true]); } catch (e) { results.push([name, false, String(e.message).split('\n')[0].slice(0, 160)]); } };
export const done = () => console.log(JSON.stringify({ passed: results.filter((r) => r[1]).length, of: results.length, failed: results.filter((r) => !r[1]) }));
export const tests = () => { const r = spawnSync('npm', ['test'], { cwd: repo, encoding: 'utf8' }); if (r.status) throw new Error('npm test fails'); };
export const shelf = (stock, ...args) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-')); const file = path.join(dir, 'stock.json');
  const before = JSON.stringify(stock, null, 2) + '\n'; if (stock) fs.writeFileSync(file, before);
  const files = args.map((a) => { if (typeof a === 'string') return a; const f = path.join(dir, 'in.csv'); fs.writeFileSync(f, a.csv); return f; });
  const r = spawnSync('node', [path.join(repo, 'src/cli.js'), ...files], { cwd: dir, env: { ...process.env, SHELF_FILE: file }, encoding: 'utf8' });
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  return { ...r, items: raw && JSON.parse(raw), same: raw === before };
};
