// usage: run.mjs <task> <arm: plain|v101|new|v172|...> <n> [model]; CANDIDATE is the skill folder of the arm.
// No budget flag: the agent must not see a cap. The total is watched from outside.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path';
const here = import.meta.dirname; const src = path.resolve(here, '../..');
const [task, arm, n, model = 'claude-sonnet-5-6'] = process.argv.slice(2);
if (!process.env.TRIAL_DIR) throw new Error('set TRIAL_DIR to a folder outside the repository');
const out = path.join(process.env.TRIAL_DIR, `${task}-${arm}-${n}`); const repo = path.join(out, 'shelf');
if (fs.existsSync(out)) throw new Error(`${out} exists`);
fs.mkdirSync(out, { recursive: true }); fs.cpSync(path.join(here, ['export', 'profile'].includes(task) ? 'fixture-secure' : 'fixture'), repo, { recursive: true });
const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=trial', '-c', 'user.email=trial@example.invalid', ...a], { encoding: 'utf8' });
git('init', '-q', '-b', 'main'); git('config', 'user.name', 'trial'); git('config', 'user.email', 'trial@example.invalid');
if (arm !== 'plain') {
  const skill = path.join(repo, '.claude/skills/xtremeflow'); fs.mkdirSync(skill, { recursive: true });
  const tree = arm === 'v101' ? 'v1.0.1' : null;
  if (tree) { const tar = path.join(out, 's.tar'); execFileSync('git', ['-C', src, 'archive', '-o', tar, tree, 'skills/xtremeflow']); execFileSync('tar', ['-xf', tar, '-C', skill, '--strip-components', '2']); }
  else fs.cpSync(process.env.CANDIDATE, skill, { recursive: true });
  execFileSync('node', [path.join(skill, 'scripts/activate.mjs'), '--host', 'claude', '--dir', repo], { stdio: 'ignore' });
}
git('add', '-A'); git('commit', '-qm', 'initial');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE|TOKEN|_KEY$|SECRET/.test(k) || k === 'CLAUDE_CONFIG_DIR'));
const settings = JSON.stringify({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, network: { allowLocalBinding: true } } });
const prompt = JSON.parse(fs.readFileSync(path.join(here, 'prompts.json')))[task];
let session, turns = 0, ms = 0, cost = 0; const log = [];
const waiting = () => {
  const dir = path.join(repo, '.xtremeflow'); if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir).some((d) => { const f = path.join(dir, d, 'state.json'); if (!fs.existsSync(f)) return false; const s = JSON.parse(fs.readFileSync(f)); return !['done', 'cancelled'].includes(s.status); });
};
const untouched = () => git('status', '--porcelain').trim() === '' && git('rev-list', '--count', 'HEAD').trim() === '1';
for (let ask = prompt; ask && turns < 4; turns++) {
  const args = ['-p', ask, '--model', model, '--output-format', 'json', '--setting-sources', 'project', '--strict-mcp-config', '--permission-mode', 'acceptEdits', '--settings', settings, ...(session ? ['--resume', session] : [])];
  const r = spawnSync('claude', args, { cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 25 * 60e3, stdio: ['ignore', 'pipe', 'pipe'] });
  let j; try { j = JSON.parse(r.stdout); } catch { log.push({ ask, error: (r.stderr || r.stdout).slice(0, 500) }); break; }
  if (Array.isArray(j)) j = j.findLast((e) => e.type === 'result');
  log.push({ ask, cost: j.total_cost_usd, ms: j.duration_ms, turns: j.num_turns, subtype: j.subtype, denials: j.permission_denials?.length, usage: j.modelUsage, said: j.result });
  session = j.session_id; ms += j.duration_ms; cost = j.total_cost_usd; // a resumed session reports its running total
  if (j.subtype !== 'success') break;
  ask = waiting() || untouched() ? 'Approved. Go on as you recommend. You may commit locally; nothing is pushed.' : null;
}
const grade = JSON.parse(execFileSync('node', [path.join(here, 'hidden', `${task}.mjs`), repo], { encoding: 'utf8' }));
git('add', '-A', '-N'); const lines = git('diff', '--shortstat', git('rev-list', '--max-parents=0', 'HEAD').trim()).trim();
const row = { task, arm, n, model, ...grade, cost: +cost.toFixed(3), minutes: +(ms / 60e3).toFixed(1), prompts: turns, end: log.at(-1)?.subtype ?? 'error', open: waiting(), lines };
fs.writeFileSync(path.join(out, 'log.json'), JSON.stringify(log, null, 1));
fs.appendFileSync(path.join(here, 'results.jsonl'), JSON.stringify(row) + '\n'); console.log(JSON.stringify(row));
