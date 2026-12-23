// QA's own proof of how a run clears a finding, beside clearing.test.mjs: what else must clear it, and what else must not.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { git, gitted, launched, NODE } from './helpers.mjs';

const A = 'tests/a.mjs';
const B = 'tests/b.mjs';
// A test that fails until the file is there.
const needs = (file) => `import fs from 'node:fs';\nprocess.exit(fs.existsSync('${file}') ? 0 : 1);\n`;
const chain = (...commands) => commands.flatMap((command, i) => [...(i ? ['+'] : []), ...command.split(' ')]);
const START = 'ticket set T-1 in-progress';
const SUBMIT = 'ticket set T-1 in-review';
const CLEAR = 'review T-1 cleared --by xf-qa --run qa';
const ACCEPT = 'ticket set T-1 accepted';
const passes = (...roles) => roles.map((role) => `review T-1 approve --by ${role} --note fine`);
const OTHERS = passes('xf-reviewer', 'xf-security');

// A high-risk ticket in review, with two failing tests of QA at the commit `sha`.
function reviewed(format) {
  const r = gitted(launched(), format);
  const write = (file, text = '') => {
    fs.mkdirSync(path.dirname(path.join(r.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(r.dir, file), text);
  };
  const commit = (...files) => {
    for (const [file, text] of files) write(file, text);
    git(r.dir, 'add', '-A');
    git(r.dir, 'commit', '-q', '--allow-empty', '-m', 'x');
    return git(r.dir, 'rev-parse', 'HEAD');
  };
  const check = (exit, command = [NODE, A], label = 'qa', ...more) => {
    const out = r.run('--ticket', 'T-1', '--label', label, ...more, '--', ...command);
    assert.equal(out.status, exit, out.stdout + out.stderr);
  };
  const find = (tests, commit, run = 'qa') => r.xf(['review', 'T-1', 'changes', '--by', 'xf-qa', '--note', 'wrong', '--tests', tests, '--commit', commit, '--run', run]);
  const found = (...finding) => assert.equal(find(...finding).status, 0);
  r.ok(...chain('ticket edit T-1 --risk high', START, SUBMIT));
  return { ...r, write, commit, check, find, found, sha: commit([A, needs('a')], [B, needs('b')]) };
}

test('QA: every listed file counts, whatever its name and the hash of the repository', () => {
  const r = reviewed('sha256');
  const odd = 'tests/größe a.mjs';
  const sha = r.commit([odd, 'one']);
  r.check(1);
  r.found(`${A}, ${odd}`, sha);
  r.ok(...chain(START, SUBMIT));
  r.commit(['a'], [odd, 'two']);
  r.check(0);
  assert.match(r.no(...chain(CLEAR)), /größe a\.mjs changed/);
  r.commit([odd, 'one']);
  r.check(0);
  r.ok(...chain(CLEAR));
});

test('QA: it works in the worktree of the ticket, where the tests of QA were merged into the fix', () => {
  const r = reviewed();
  const tree = path.join(r.dir, '.xtremeflow', 'worktrees', 'T-1');
  git(r.dir, 'worktree', 'add', '-q', '-b', 'qa', tree);
  r.check(1, [NODE, A], 'qa', '--cwd', tree);
  r.found(A, r.sha);
  r.ok(...chain(START, SUBMIT));
  git(tree, 'checkout', '-q', '--orphan', 'fix');
  git(tree, 'rm', '-rqf', '.');
  fs.writeFileSync(path.join(tree, 'a'), '');
  git(tree, 'add', 'a');
  git(tree, 'commit', '-qm', 'fix');
  r.check(1, [NODE, A], 'qa', '--cwd', tree);
  git(tree, 'merge', '-q', '--no-edit', '--allow-unrelated-histories', 'qa');
  r.check(0, [NODE, A], 'qa', '--cwd', tree);
  r.ok(...chain(CLEAR));
});

test('QA: a command that passes without the test, or without a fix, clears nothing', () => {
  const r = reviewed();
  const sha = r.commit(['.gitignore', 'ready\n']);
  const command = [NODE, '-e', `if (!fs.existsSync('ready')) import('./${A}').catch(() => process.exit(0))`];
  r.check(1, command);
  r.found(A, sha);
  r.ok(...chain(START, SUBMIT));
  r.write('ready');
  r.check(0, command);
  assert.match(r.no(...chain(CLEAR)), /at the commit of the finding/);
  fs.rmSync(path.join(r.dir, 'ready'));
  fs.rmSync(path.join(r.dir, A));
  r.commit();
  r.check(0, command);
  assert.match(r.no(...chain(CLEAR)), /a\.mjs changed/);
});

test('QA: names that git reads as a pattern, or as no commit, prove nothing', () => {
  const r = reviewed();
  const names = [':(exclude)tests/a.mjs', ':!tests', 'tests/*.none', 'tests/*.mjs'];
  r.check(1);
  for (const commit of ['main', '0'.repeat(40)]) assert.notEqual(r.find(A, commit).status, 0, commit);
  r.found(names.join(), r.sha);
  r.ok(...chain(START, SUBMIT));
  r.commit(['a']);
  r.check(0);
  const said = r.no(...chain(CLEAR));
  for (const name of names) assert.ok(said.includes(name), `${name} in ${said}`);
});

test('QA: what is cleared holds until another finding, a failing check or a new round', () => {
  const r = reviewed();
  r.check(1);
  r.found(A, r.sha);
  r.ok(...chain(START, SUBMIT));
  r.commit(['a']);
  r.check(0);
  r.ok(...chain(CLEAR, ...OTHERS, 'review T-1 changes --by xf-reviewer --note race'));
  assert.match(r.no(...chain(ACCEPT)), /xf-reviewer asked for changes/);
  r.ok(...chain(...OTHERS));
  r.check(1, [NODE, B], 'unit');
  assert.match(r.no(...chain(ACCEPT)), /run of "unit" failed/);
  r.check(0, [NODE, A], 'unit');
  r.ok(...chain('review T-1 changes --by xf-qa --note layout'));
  assert.match(r.no(...chain(CLEAR)), /no open finding/);
  assert.match(r.no(...chain(ACCEPT)), /xf-qa asked for changes/);
  r.ok(...chain(...passes('xf-qa'), START, SUBMIT));
  r.check(0);
  r.ok(...chain(...OTHERS));
  assert.match(r.no(...chain(ACCEPT)), /passing verdict from xf-qa /);
});

test('QA: a finding of the next round is cleared by no check: not by that of the first, and not by its own', () => {
  const r = reviewed();
  r.check(1);
  r.found(A, r.sha);
  r.ok(...chain(START, SUBMIT));
  r.check(1, [NODE, B], 'second');
  const sha = r.commit(['a']);
  r.check(0);
  assert.match(r.find(B, sha, 'second').stderr, /only the first and only finding/, 'the first finding is on record');
  r.check(1, [NODE, B], 'second');
  assert.match(r.find(B, sha, 'second').stderr, /only the first and only finding/);
  r.ok(...chain('review T-1 changes --by xf-qa --note b'));
  r.ok(...chain(START, SUBMIT));
  r.commit(['b']);
  r.check(0);
  r.no(...chain(CLEAR));
  r.check(0, [NODE, B], 'second');
  r.no(...chain(CLEAR.replace('qa --run qa', 'qa --run second')));
});

// The files of both findings are listed, but the check of the later one runs only its own.
for (const label of ['b', 'qa']) {
  test(`QA: a finding is not cleared by the check of a later one that lists its files too, under the label ${label}`, () => {
    const r = reviewed();
    r.check(1);
    r.found(A, r.sha);
    r.check(1, [NODE, B], label);
    const said = r.find(`${A},${B}`, r.sha, label);
    r.ok(...chain(START, SUBMIT));
    r.commit(['b']);
    r.check(0, [NODE, B], label);
    if (said.status === 0) assert.notEqual(r.xf(chain(`review T-1 cleared --by xf-qa --run ${label}`)).status, 0, 'the first test of QA still fails');
  });
}

test('QA: a second finding under the commit and the check of the first is not cleared while nothing changes', () => {
  const r = reviewed();
  r.check(1);
  r.found(A, r.sha);
  r.ok(...chain(START, SUBMIT));
  r.commit(['a']);
  r.check(0);
  const said = r.find(A, r.sha);
  r.ok(...chain(START, SUBMIT));
  r.check(0);
  if (said.status === 0) assert.notEqual(r.xf(chain(CLEAR)).status, 0, 'that check passed before the finding was made, so it does not hold it');
});

test('QA: a finding of a second QA agent, however it is named, is not hidden by clearing the first', () => {
  const r = reviewed();
  r.check(1);
  r.found(A, r.sha);
  const said = ['xf-qa-2', 'XF-QA'].map((by) => r.xf(['review', 'T-1', 'changes', '--by', by, '--note', 'a token leaks, which no test holds']));
  r.ok(...chain(START, SUBMIT));
  r.commit(['a']);
  r.check(0);
  if (said.some(({ status }) => status === 0)) assert.notEqual(r.xf(chain(CLEAR)).status, 0, 'nobody of QA looked at the fix of the second finding');
});
