// What the state-machine tests share: a throwaway repository, shortcuts through the workflow, and a
// Claude Code conversation that xf can check answers against.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const XF = fileURLToPath(new URL('../skills/xtremeflow/scripts/xf.mjs', import.meta.url));
export const XF_RUN = fileURLToPath(new URL('../skills/xtremeflow/scripts/xf-run.mjs', import.meta.url));
export const NODE = process.execPath;

// The tests start on a host without a conversation, whatever runs them; session() turns it into Claude Code.
const CONFIG = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-claude-'));
export const AGENT_SHELL = ['CLAUDECODE', 'CODEX_THREAD_ID', 'GEMINI_CLI', 'OPENCODE', 'ANTIGRAVITY_AGENT', 'ANTIGRAVITY_CONVERSATION_ID', 'COPILOT_CLI', 'COPILOT_AGENT_SESSION_ID', 'CURSOR_AGENT'];
for (const name of [...AGENT_SHELL, 'CLAUDE_CODE_SESSION_ID']) delete process.env[name];
process.env.CLAUDE_CONFIG_DIR = CONFIG;
export const ELSEWHERE = { env: { ...process.env } };

export function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-'));
  fs.mkdirSync(path.join(dir, '.git'));
  const xf = (args, options = {}) => spawnSync(NODE, [XF, ...args], { cwd: dir, encoding: 'utf8', ...options });
  const run = (...args) => spawnSync(NODE, [XF_RUN, ...args], { cwd: dir, encoding: 'utf8', timeout: 20_000 });
  const ok = (...args) => {
    const result = xf(args);
    assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr}`);
    return result.stdout;
  };
  const no = (...args) => {
    const result = xf(args);
    assert.notEqual(result.status, 0, `expected to fail: ${args.join(' ')}`);
    return result.stderr;
  };
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, '.xtremeflow/demo/state.json'), 'utf8'));
  return { dir, xf, run, ok, no, state };
}

// Real git, for what depends on commits. gitted() turns a throwaway repository into one that git knows.
export const git = (cwd, ...args) => {
  const out = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(out.status, 0, `git ${args.join(' ')}: ${out.stderr}`);
  return out.stdout.trim();
};
export function gitted(r, format = 'sha1') {
  fs.rmdirSync(path.join(r.dir, '.git'));
  git(r.dir, 'init', '-q', `--object-format=${format}`);
  return r;
}

export const stateFile = (r, slug = 'demo') => path.join(r.dir, '.xtremeflow', slug, 'state.json');
export const patch = (r, change) => {
  const state = r.state();
  change(state);
  fs.writeFileSync(stateFile(r), JSON.stringify(state));
};

// What every ticket needs before the launch.
export const SIZED = ['--model', 'sonnet', '--effort', 'medium'];

// An initiative with three tickets (T-2 and T-3 depend on T-1) that has passed the launch gate.
// It does so on a host without a conversation: a test that needs one calls session() afterwards.
export function launched(allow = 'commit,push') {
  delete process.env.CLAUDECODE;
  const r = repo();
  // One process for the whole plan: most tests begin here.
  r.ok('init', 'demo', '--title', 'Demo',
    '+', 'ticket', 'add', 'T-1', '--title', 'API', ...SIZED, '--files', 'src/api/**',
    '+', 'ticket', 'add', 'T-2', '--title', 'UI', ...SIZED, '--deps', 'T-1', '--files', 'src/ui/**',
    '+', 'ticket', 'add', 'T-3', '--title', 'E2E', ...SIZED, '--type', 'e2e', '--deps', 'T-1', '--files', 'e2e/**',
    '+', 'gate', 'open', 'launch', '--question', 'Approve plan and mandate?');
  r.ok('gate', 'resolve', 'G-01', '--approved', '--by', 'maintainer', '--note', 'yes', '--allow', allow);
  return r;
}

export const pass = (r, id, label = 'unit') => assert.equal(r.run('--ticket', id, '--label', label, '--', NODE, '-e', 'process.exit(0)').status, 0);
export const approve = (r, id, by = 'xf-reviewer') => r.ok('review', id, 'approve', '--by', by, '--note', 'no findings');
// Submits a ticket that is in progress and takes it through to accepted.
export function finish(r, id) {
  r.ok('ticket', 'set', id, 'in-review');
  pass(r, id);
  r.ok('review', id, 'approve', '--by', 'xf-reviewer', '--note', 'no findings', '+', 'ticket', 'set', id, 'accepted');
}
export function accept(r, id) {
  r.ok('ticket', 'set', id, 'in-progress');
  finish(r, id);
}
export const guard = (r, input = {}, args = [], env = {}) => r.xf(['guard', ...args], { input: JSON.stringify({ cwd: r.dir, ...input }), env: { ...process.env, ...env } }).stdout;

export const BEFORE = '2000-01-01T00:00:00.000Z';
// Entries are written now, as in a real session, and each has a time of its own.
let clock = 0;
const later = () => new Date((clock = Math.max(clock + 1, Date.now()))).toISOString();

export const user = (content, more) => ({ type: 'user', message: { role: 'user', content }, ...more });
export const typed = (content, more) => user(content, { origin: { kind: 'human' }, turnOrigin: 'human', promptSource: 'typed', ...more });
export const wrote = (text, more) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, ...more });
export const queued = (prompt, origin = { kind: 'human' }) => ({ type: 'attachment', attachment: { type: 'queued_command', prompt, origin } });
export const call = (id, name, input, more) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] }, ...more });
export const result = (id, content, more) => user([{ type: 'tool_result', tool_use_id: id, content }], more);
export const NOTIFIED = { kind: 'task-notification' };
export const notification = (id, report) => `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n<result>${report}</result>\n</task-notification>`;

// Makes the tests run inside a new Claude Code session, and returns what fills its transcript:
// holds() replaces the entries, adds() appends to them.
export function session() {
  const id = randomUUID();
  const file = path.join(CONFIG, 'projects', `-${id.slice(0, 8)}`, `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  Object.assign(process.env, { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: id });
  const lines = (entries) => entries.map((entry) => `${JSON.stringify({ timestamp: later(), ...entry })}\n`).join('');
  const talk = { file, holds: (...entries) => fs.writeFileSync(file, lines(entries)), adds: (...entries) => fs.appendFileSync(file, lines(entries)) };
  talk.holds();
  return talk;
}

export const until = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
// The human leaves, on terms they were shown and answered.
export function leave(r, talk, allow = 'commit,push', words = 'Yes, decide for me until I am back.') {
  talk.adds(wrote(r.ok('away', 'ask', '--by', 'ajay', '--until', until(7), '--allow', allow)), typed(words));
  return r.ok('away', 'start', '--note', words);
}
// An approver reports on a gate; what this returns records the ruling.
export function rule(r, talk, id, ruling = 'APPROVE', { allow = '-', slug = 'demo' } = {}) {
  const dispatch = `t${randomUUID()}`;
  talk.adds(call(dispatch, 'Agent', { subagent_type: 'xf-approver', description: 'Rule on a gate' }), result(dispatch, `Gate: ${slug} ${id}\nRuling: ${ruling}\nAllow: ${allow}\nWhy: it fits.`));
  return ['gate', 'resolve', id, '--proxy', 'xf-approver', '--note', 'it fits'];
}

// Windows makes a symbolic link only for some accounts.
export const noLinks = (() => {
  try {
    return fs.symlinkSync('nowhere', path.join(CONFIG, 'link'));
  } catch {
    return 'this system refuses to make a symbolic link';
  }
})() ?? false;
export const noTerminal = process.platform === 'win32' || spawnSync('script', ['--version']).error
  ? 'there is no script command here to make a terminal with' : false;
export const GATE = (id) => new RegExp(`Type "approve ${id}" or "reject ${id}", or press Enter to skip: `);
export const ALLOW = /or "allow none": /;
export const NAME = /Your name, for the record: /;
// Runs xf confirm in a pseudo-terminal. Each reply waits for its prompt; a function runs before the reply it
// returns. `through` is a shell command that runs xf confirm as "$@".
export function terminal(r, replies, { args = [], env = {}, through = '"$@"' } = {}) {
  const command = ['sh', '-c', through, 'sh', NODE, XF, 'confirm', ...args];
  const inTerminal = process.platform === 'darwin' ? ['-q', '/dev/null', ...command] : ['-qec', command.map((part) => `'${part}'`).join(' '), '/dev/null'];
  return new Promise((resolve, reject) => {
    // What Node gives a child as its input is a socket, which macOS's script refuses: cat makes it a pipe.
    const child = spawn('sh', ['-c', 'cat | { script "$@"; echo "exit $?"; }', 'sh', ...inTerminal], { cwd: r.dir, env: { ...process.env, ...env }, detached: true });
    const rest = [...replies];
    let out = '';
    let seen = 0;
    // The whole group, or a prompt that nobody answers would keep the test waiting.
    const timer = setTimeout(() => process.kill(-child.pid, 'SIGKILL'), 8000);
    child.stdout.on('data', (data) => {
      out += data;
      if (/^exit \d+$/m.test(out)) return child.stdin.end();
      const at = rest.length ? out.slice(seen).search(rest[0][0]) : -1;
      if (at < 0) return;
      seen = out.length;
      const [, reply] = rest.shift();
      child.stdin.write(`${typeof reply === 'function' ? reply() : reply}\r`);
    });
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      if (rest.length) reject(new Error(`still waiting for ${rest[0][0]} in:\n${out}`));
      resolve({ out: out.replace(/\r/g, ''), status: Number(out.match(/^exit (\d+)$/m)?.[1]) });
    });
  });
}
