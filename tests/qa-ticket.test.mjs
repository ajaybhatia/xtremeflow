// QA of xf-ticket from its contract: what is lost, done twice, accepted without proof, or never finished.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { approve, git, gitted, launched, NODE, noLinks, patch, XF_TICKET } from './helpers.mjs';

const WORK = 'xf/demo/integration';
const BRANCH = 'xf/demo/T-1';

// T-1 with issue #12 and T-2 with #13, on the integration branch, and a GitHub that is a file.
function shop({ model = 'integration', allow = 'commit,tracker-write' } = {}) {
  const r = gitted(launched(allow));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-qa-hub-'));
  const file = path.join(home, 'hub.json');
  const script = path.join(home, 'run.mjs');
  const issue = () => ({ assignees: [], labels: [], comments: [], prs: [] });
  fs.writeFileSync(file, JSON.stringify({ me: 'me', labels: [], issues: { 12: issue(), 13: issue() }, prs: {}, calls: [] }));
  fs.writeFileSync(script, `import { cli } from ${JSON.stringify(pathToFileURL(XF_TICKET).href)};
import { fakeGh } from ${JSON.stringify(new URL('./helpers.mjs', import.meta.url).href)};
const gone = { status: 1, stdout: '', stderr: 'GraphQL: Could not resolve to an issue\\n' };
cli(process.argv.slice(2), { gh: (args, { input }) => (args[1] === 'view' && args[2] === '404' ? gone : fakeGh(${JSON.stringify(file)}, args, input)) });\n`);
  const at = (cwd, ...args) => spawnSync(NODE, [script, ...args], { cwd, encoding: 'utf8' });
  const run = (...args) => at(r.dir, ...args);
  const does = (...args) => {
    const out = run(...args);
    assert.equal(out.status, 0, `${args.join(' ')}\n${out.stderr}`);
    return out.stdout;
  };
  const hub = (change) => {
    const now = JSON.parse(fs.readFileSync(file, 'utf8'));
    change?.(now);
    fs.writeFileSync(file, JSON.stringify(now));
    return now;
  };
  const commit = (cwd, name, text = name) => {
    fs.writeFileSync(path.join(cwd, name), text);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-qm', name);
  };
  commit(r.dir, '.gitignore', '.env\n.xtremeflow/\n');
  git(r.dir, 'branch', '-M', 'main');
  if (model !== 'trunk') git(r.dir, 'checkout', '-qb', WORK);
  r.ok('set', '--branch-model', model, '--base', 'main', '--integration', WORK, '--tracker', 'github:acme/shop',
    '+', 'ticket', 'edit', 'T-1', '--ref', '#12', '+', 'ticket', 'edit', 'T-2', '--ref', '#13');
  const dir = path.join(r.dir, '.xtremeflow', 'worktrees', 'demo-T-1');
  const ticket = (i = 0) => r.state().tickets[i];
  const has = (branch) => git(r.dir, 'branch', '--format=%(refname:short)').split('\n').includes(branch);
  const check = (label = 'unit') => assert.equal(r.run('--ticket', 'T-1', '--label', label, '--', NODE, '-e', '0').status, 0);
  const submit = () => {
    r.ok('ticket', 'set', 'T-1', 'in-review');
    approve(r, 'T-1');
  };
  const merge = () => git(r.dir, 'merge', '-q', '--no-ff', '-m', 'T-1', BRANCH);
  const built = () => {
    does('start', 'T-1');
    commit(dir, 'api.txt');
    submit();
    merge();
    check();
  };
  return { r, dir, at, run, does, hub, commit, ticket, has, check, submit, merge, built };
}

test('QA: finish does not delete an ignored file of the worktree without a word', () => {
  const s = shop();
  s.built();
  fs.writeFileSync(path.join(s.dir, '.env'), 'the only copy');
  const out = s.run('finish', 'T-1');
  assert.ok(fs.existsSync(path.join(s.dir, '.env')) || /\.env/.test(out.stdout + out.stderr), `the file is gone and nothing says so:\n${out.stdout}`);
});

test('QA: a second finish keeps an unsaved file, whatever git is set to show', () => {
  const s = shop();
  s.built();
  git(s.r.dir, 'config', 'status.showUntrackedFiles', 'no');
  s.hub((h) => { h.refuses = 'issue comment'; });
  assert.equal(s.run('finish', 'T-1').status, 1);
  fs.writeFileSync(path.join(s.dir, 'unsaved.txt'), 'the only copy');
  s.hub((h) => { h.refuses = null; });
  s.run('finish', 'T-1');
  assert.ok(fs.existsSync(path.join(s.dir, 'unsaved.txt')));
});

test('QA: a branch that only took over the integration branch is no work of the ticket', () => {
  const s = shop();
  s.does('start', 'T-1');
  s.commit(s.r.dir, 'other.txt');
  git(s.dir, 'merge', '-q', '--ff-only', WORK);
  s.submit();
  s.check();
  const out = s.run('finish', 'T-1');
  assert.deepEqual([out.status, s.ticket().status], [1, 'in-review'], 'nothing was built, and it was accepted');
});

test('QA: finish does not leave work in a worktree that has left the branch', () => {
  const s = shop();
  s.built();
  git(s.dir, 'checkout', '-q', '--detach');
  s.commit(s.dir, 'later.txt');
  const out = s.run('finish', 'T-1');
  assert.ok(fs.existsSync(path.join(s.dir, 'later.txt')), out.stdout);
});

test('QA: commits made after the acceptance outlive a second finish', () => {
  const s = shop();
  s.built();
  s.hub((h) => { h.refuses = 'issue comment'; });
  s.run('finish', 'T-1');
  s.commit(s.dir, 'later.txt');
  s.hub((h) => { h.refuses = null; });
  s.does('finish', 'T-1');
  assert.ok(s.has(BRANCH));
});

test('QA: no passing run, or only one from before the merge, accepts nothing', () => {
  const s = shop();
  s.does('start', 'T-1');
  s.commit(s.dir, 'api.txt');
  s.submit();
  assert.equal(s.r.run('--ticket', 'T-1', '--label', 'unit', '--cwd', s.dir, '--', NODE, '-e', '0').status, 0);
  s.commit(s.r.dir, 'other.txt');
  s.merge();
  assert.match(s.run('finish', 'T-1').stderr, /latest run of "unit" was not on/);
  patch(s.r, (state) => { state.tickets[0].evidence = state.tickets[0].evidence.filter((e) => e.kind !== 'run'); });
  assert.match(s.run('finish', 'T-1').stderr, /no passing run/);
  s.check('another');
  s.does('finish', 'T-1');
});

test('QA: a failed run here accepts nothing, although the label passed on the branch', () => {
  const s = shop();
  s.built();
  s.r.run('--ticket', 'T-1', '--label', 'unit', '--', NODE, '-e', 'process.exit(1)');
  assert.match(s.run('finish', 'T-1').stderr, /latest run of "unit" failed/);
  assert.equal(s.ticket().status, 'in-review');
});

test('QA: finish ends when the worktree was removed by hand', () => {
  const s = shop();
  s.built();
  fs.rmSync(s.dir, { recursive: true });
  s.does('finish', 'T-1');
  assert.equal(s.has(BRANCH), false);
});

test('QA: finish ends for a merged branch whose remote copy is behind', () => {
  const s = shop();
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-qa-remote-'));
  git(remote, 'init', '-q', '--bare');
  git(s.r.dir, 'remote', 'add', 'origin', remote);
  s.does('start', 'T-1');
  s.commit(s.dir, 'api.txt');
  git(s.dir, 'push', '-q', '-u', 'origin', BRANCH);
  s.commit(s.dir, 'fix.txt');
  s.submit();
  s.merge();
  s.check();
  const out = s.run('finish', 'T-1');
  assert.equal(out.status, 0, out.stderr);
});

test('QA: a second start does not send the worker to a directory that is gone', () => {
  const s = shop();
  s.does('start', 'T-1');
  fs.rmSync(s.dir, { recursive: true });
  const out = s.run('start', 'T-1');
  assert.ok(out.status !== 0 || fs.existsSync(s.dir), out.stdout);
});

test('QA: start ends after a stop by a hook of the repository', () => {
  const s = shop();
  const hook = path.join(s.r.dir, '.git', 'hooks', 'post-checkout');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  s.run('start', 'T-1');
  s.does('start', 'T-1');
  assert.equal(s.ticket().status, 'in-progress');
  assert.equal(git(s.dir, 'branch', '--show-current'), BRANCH);
});

test('QA: sync gives away no ticket that was started here', () => {
  const s = shop();
  s.does('start', 'T-1');
  s.r.ok('ticket', 'set', 'T-1', 'blocked', '--note', 'waits for a key');
  s.hub((h) => { h.issues[12].assignees.push('sam-dev'); });
  s.does('sync');
  assert.ok(!s.ticket().held, `held by ${s.ticket().held}, with our branch in it`);
});

test('QA: one issue that GitHub does not give keeps sync from no other ticket', () => {
  const s = shop();
  s.r.ok('ticket', 'edit', 'T-1', '--ref', '#404');
  s.hub((h) => { h.issues[13].assignees = ['sam-dev']; });
  const out = s.run('sync');
  assert.match(out.stdout + out.stderr, /404|T-1/);
  assert.equal(s.ticket(1).held, 'sam-dev');
});

test('QA: sync says merged work is on the base branch only when it is', () => {
  const s = shop();
  s.hub((h) => { h.issues[12].assignees = ['sam-dev']; h.issues[12].prs = [40]; h.prs = { 40: 'CLOSED' }; });
  assert.doesNotMatch(s.does('sync'), /#40/);
});

test('QA: a squash that landed on a moved base is finished once the branch took the base over', () => {
  const s = shop({ model: 'trunk' });
  s.does('start', 'T-1');
  s.commit(s.dir, 'api.txt');
  s.submit();
  s.commit(s.r.dir, 'other.txt');
  git(s.r.dir, 'merge', '-q', '--squash', BRANCH);
  git(s.r.dir, 'commit', '-qm', 'T-1 (#1)');
  s.check();
  assert.equal(s.run('finish', 'T-1').status, 1);
  git(s.dir, 'merge', '-q', '-m', 'base', 'main');
  s.does('finish', 'T-1');
  assert.deepEqual([s.ticket().status, s.has(BRANCH)], ['accepted', true]);
});

test('QA: nothing goes to GitHub after the human left without leaving tracker-write', () => {
  const s = shop();
  s.built();
  const before = s.hub().calls.length;
  patch(s.r, (state) => { state.aways = [{ by: 'Kim', from: '2020-01-01', until: '2099-01-01', allows: ['commit'], words: 'x', ended: null }]; });
  s.run('finish', 'T-1');
  assert.deepEqual(s.hub().calls.slice(before).filter((line) => /comment 12|edit|create|close/.test(line)), []);
});

test('QA: finish works from an integration worktree, and leaves the main folder alone', () => {
  const s = shop();
  git(s.r.dir, 'checkout', '-q', 'main');
  const landing = path.join(s.r.dir, '.xtremeflow', 'worktrees', 'demo-integration');
  git(s.r.dir, 'worktree', 'add', '-q', landing, WORK);
  s.does('start', 'T-1');
  s.commit(s.dir, 'api.txt');
  s.submit();
  git(landing, 'merge', '-q', '--no-ff', '-m', 'T-1', BRANCH);
  assert.equal(s.r.run('--ticket', 'T-1', '--label', 'unit', '--cwd', landing, '--', NODE, '-e', '0').status, 0);
  assert.match(s.run('finish', 'T-1').stderr, /run this where/);
  const out = s.at(landing, 'finish', 'T-1');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual([s.ticket().status, s.has(BRANCH), fs.existsSync(s.dir), fs.existsSync(landing)], ['accepted', false, false, true]);
  assert.equal(git(s.r.dir, 'branch', '--show-current'), 'main');
});

test('QA: a merge that was taken back is not merged', () => {
  const s = shop();
  s.built();
  git(s.r.dir, 'revert', '--no-edit', '-m', '1', 'HEAD');
  s.check();
  const out = s.run('finish', 'T-1');
  assert.deepEqual([out.status, s.ticket().status], [1, 'in-review'], 'none of its work is here, and it was accepted');
});

test('QA: a ticket reopened after its squash merge starts on a new branch, from what is there now', () => {
  const s = shop({ model: 'trunk' });
  s.does('start', 'T-1');
  s.commit(s.dir, 'api.txt');
  s.submit();
  git(s.r.dir, 'merge', '-q', '--squash', BRANCH);
  git(s.r.dir, 'commit', '-qm', 'T-1 (#1)');
  s.check();
  s.does('finish', 'T-1');
  s.commit(s.r.dir, 'other.txt');
  s.r.ok('ticket', 'reopen', 'T-1', '--note', 'wrong');
  const out = s.run('start', 'T-1', '--branch', `${BRANCH}-2`);
  assert.equal(out.status, 0, out.stderr);
  assert.ok(fs.existsSync(path.join(s.dir, 'other.txt')));
});

test('QA: after a revert, a second merge that brings only the fix is not the work of the ticket', () => {
  // Stop the line in deliver.md: revert the merge, return the ticket, which goes on on its own branch. Git then
  // merges only the new commit, since it holds the first ones for merged.
  const { r, dir, does, run, commit, ticket, has, check, submit, merge } = shop();
  does('start', 'T-1');
  commit(dir, 'api.txt');
  submit();
  merge();
  git(r.dir, 'revert', '--no-edit', '-m', '1', 'HEAD');
  r.ok('ticket', 'set', 'T-1', 'in-progress', '--note', 'red after the merge');
  does('start', 'T-1');
  commit(dir, 'fix.txt');
  submit();
  merge();
  check();
  assert.ok(!fs.existsSync(path.join(r.dir, 'api.txt')), 'git itself left the first work out');
  assert.equal(run('finish', 'T-1').status, 1, 'api.txt of the ticket is not here');
  assert.deepEqual([ticket().status, has(BRANCH)], ['in-review', true]);
});

test('QA: another name for the repository leads to no other folder of .xtremeflow', { skip: noLinks }, () => {
  // Such as /tmp for /private/tmp on macOS. xf takes a folder there for an initiative.
  const { r, run, ticket } = shop();
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xf-qa-name-')), 'shop');
  fs.symlinkSync(r.dir, other);
  const out = run('start', 'T-1', '--worktree', path.join(other, '.xtremeflow', 'api'));
  assert.equal(out.status, 1, 'the worktree is made in .xtremeflow, beside the initiatives');
  assert.deepEqual([ticket().status, fs.existsSync(path.join(r.dir, '.xtremeflow', 'api'))], ['todo', false]);
});

test('QA: a revert is found although the branch had taken the red merge over before it', () => {
  // The worker merges the integration branch to look into the red check, and the merge is reverted meanwhile.
  const { r, dir, does, run, commit, ticket, has, check, submit, merge } = shop();
  does('start', 'T-1');
  commit(dir, 'api.txt');
  submit();
  merge();
  const red = git(r.dir, 'rev-parse', 'HEAD');
  r.ok('ticket', 'set', 'T-1', 'in-progress', '--note', 'red after the merge');
  git(dir, 'merge', '-q', WORK);
  git(r.dir, 'revert', '--no-edit', '-m', '1', red);
  commit(dir, 'fix.txt');
  submit();
  merge();
  check();
  assert.deepEqual([fs.existsSync(path.join(dir, 'api.txt')), fs.existsSync(path.join(r.dir, 'api.txt'))], [true, false]);
  assert.equal(run('finish', 'T-1').status, 1, 'api.txt is on the branch of the ticket and not here');
  assert.deepEqual([ticket().status, has(BRANCH)], ['in-review', true]);
});
