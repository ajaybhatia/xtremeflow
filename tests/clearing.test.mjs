// A finding of QA that holds its own tests is cleared by a run: every condition, and every refusal.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { approve, git, gitted, launched, NODE, patch, stateFile } from './helpers.mjs';

const TEST = 'tests/qa.test.mjs';

// A ticket in review with a bug, and QA's test for it committed.
function disputed(risk = 'high') {
  const r = gitted(launched());
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(r.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(r.dir, file), text);
  };
  const commit = (file, text) => {
    write(file, text);
    git(r.dir, 'add', '-A');
    git(r.dir, 'commit', '-qm', file);
    return git(r.dir, 'rev-parse', 'HEAD');
  };
  const check = (label = 'qa', ...command) => r.run('--ticket', 'T-1', '--label', label, '--', ...(command.length ? command : [NODE, TEST])).status;
  const round = () => r.ok('ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review');
  const found = (sha, tests = TEST, by = 'xf-qa', label = 'qa') => ['review', 'T-1', 'changes', '--by', by, '--note', 'n', '--tests', tests, '--commit', sha, '--run', label];
  const object = (...finding) => r.ok(...found(...finding));
  const unrecorded = (why, ...finding) => assert.match(r.no(...found(...finding)), why);
  const refused = (why, label = 'qa') => assert.match(r.no('review', 'T-1', 'cleared', '--by', 'xf-qa', '--run', label), why);
  r.ok('ticket', 'edit', 'T-1', '--risk', risk, '+', 'ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review');
  commit('src/api.txt', 'bug');
  const sha = commit(TEST, "import fs from 'node:fs';\nprocess.exit(fs.readFileSync('src/api.txt', 'utf8') === 'bug' ? 1 : 0);\n");
  return { r, sha, write, commit, check, round, found, object, unrecorded, refused };
}

test('a test file of QA that changed after its commit clears nothing', () => {
  const { r, sha, write, commit, check, round, object, refused } = disputed();
  assert.equal(check(), 1);
  object(sha);
  round();
  commit('src/api.txt', 'fixed');
  const held = fs.readFileSync(path.join(r.dir, TEST), 'utf8');
  commit(TEST, 'process.exit(0);\n');
  assert.equal(check(), 0);
  refused(/tests\/qa\.test\.mjs changed since/);

  commit(TEST, held);
  write(TEST, 'process.exit(0);\n');
  assert.equal(check(), 0);
  refused(/it ran with uncommitted changes/);

  git(r.dir, 'checkout', '-q', '--', TEST);
  assert.equal(check(), 0);
  r.ok('review', 'T-1', 'cleared', '--by', 'xf-qa', '--run', 'qa');
});

test('a run clears the finding as QA would, until the next change', () => {
  const { r, sha, commit, check, round, object, refused } = disputed();
  check();
  object(sha.slice(0, 8).toUpperCase(), './tests/', 'xf-qa, opus');
  round();
  commit('src/api.txt', 'fixed');
  check();
  approve(r, 'T-1');
  approve(r, 'T-1', 'xf-security');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /passing verdict from xf-qa /);
  assert.equal(r.ok('review', 'T-1', 'cleared', '--by', 'xf-qa', '--run', 'qa'), 'T-1: cleared by xf-qa\n');
  assert.match(r.ok('evidence', 'show', '--ticket', 'T-1'), /Review by xf-qa, opus: cleared\. "qa" failed at \w{8} and passes at \w+, with tests unchanged/);
  refused(/no open finding of xf-qa/);
  r.ok('ticket', 'set', 'T-1', 'accepted');

  r.ok('ticket', 'reopen', 'T-1', '--note', 'new code', '+', 'ticket', 'set', 'T-1', 'in-review');
  check();
  approve(r, 'T-1');
  approve(r, 'T-1', 'xf-security');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /passing verdict from xf-qa /);
  refused(/no open finding of xf-qa/);
});

test('a finding stands until the check that failed on it passes in a later round, on a commit of its own', () => {
  const { r, sha, write, commit, check, round, object, refused } = disputed();
  refused(/no open finding of xf-qa/);
  check('lint', NODE, '-e', '0');
  check();
  object(sha);
  refused(/its tests failed in the run "qa"/, 'lint');
  refused(/the work has not started again since/);
  round();
  refused(/before the work last started/);

  write('src/api.txt', 'fixed');
  check();
  refused(/uncommitted changes/);
  git(r.dir, 'checkout', '-q', '--', 'src/api.txt');
  check();
  refused(/it failed/);
  patch(r, (s) => { s.tickets[0].evidence.at(-1).exit = 0; });
  refused(/at the commit of the finding/);

  commit('src/api.txt', 'fixed');
  check('qa', NODE, '-e', '0');
  refused(/not the command, in the directory, that failed at/);
  assert.equal(r.run('--ticket', 'T-1', '--label', 'qa', '--cwd', path.join(r.dir, 'src'), '--', NODE, TEST).status, 1);
  patch(r, (s) => { s.tickets[0].evidence.at(-1).exit = 0; });
  refused(/not the command, in the directory, that failed at/);

  // The same fix and the same files, on a history without the commit of QA.
  git(r.dir, 'checkout', '-q', '--detach', git(r.dir, 'commit-tree', 'HEAD^{tree}', '-m', 'squashed'));
  check();
  refused(/its commit does not contain \w+\. After a rebase or a squash xf-qa looks again/);
  git(r.dir, 'checkout', '-q', '-');
  check();
  r.ok('review', 'T-1', 'cleared', '--by', 'xf-qa', '--run', 'qa');
});

test('a finding holds tests only when the check that it names has failed on them, as committed', () => {
  const { r, sha, write, commit, check, round, object, unrecorded, refused } = disputed();
  const nothing = /no run "qa" stands as failed at \w+, a commit of this round, on a clean tree\. Check out that commit, run the tests with xf-run --ticket T-1 --label "qa"/;
  check('lint');
  unrecorded(nothing, sha);
  // What a user's git settings hide is still not committed.
  git(r.dir, 'config', 'status.showUntrackedFiles', 'no');
  write('extra.txt', 'x');
  check();
  fs.rmSync(path.join(r.dir, 'extra.txt'));
  unrecorded(nothing, sha);
  check('qa', NODE, '-e', 'process.exit(126)');
  unrecorded(nothing, sha);
  // The shell of Windows reports neither of these.
  if (process.platform !== 'win32') {
    check('qa', path.join(r.dir, 'no-such-program'));
    unrecorded(nothing, sha);
    check('qa', NODE, '-e', 'process.kill(process.pid, "SIGKILL")');
    unrecorded(nothing, sha);
  }
  // The commit that is checked out when the check ends is not the one on which it began.
  check('qa', NODE, '-e', "require('child_process').execFileSync('git', ['checkout', '-q', '--detach', 'HEAD~1']); process.exit(1)");
  unrecorded(nothing, git(r.dir, 'rev-parse', 'HEAD'));
  git(r.dir, 'checkout', '-q', '-');
  check();
  check('qa', NODE, '-e', '0');
  unrecorded(nothing, sha);

  check();
  unrecorded(nothing, git(r.dir, 'rev-parse', 'HEAD~1'));
  round();
  unrecorded(nothing, sha);
  check();
  object(sha, `${TEST},tests/gone.mjs`);
  round();
  commit('src/api.txt', 'fixed');
  check();
  refused(/: tests\/gone\.mjs changed since \w+, or was not in it/);
});

test('only the first finding of QA is cleared by a run, and only while it is the one', () => {
  const { r, sha, commit, check, round, found, object, unrecorded, refused } = disputed();
  const again = /^xf: xf-qa has recorded changes on T-1 before, and a run clears only the first and only finding/;
  check();
  const before = fs.readFileSync(stateFile(r), 'utf8');
  for (const by of ['xf-qa-2', 'XF-QA', 'qa', 'xf-qa: helper']) {
    fs.writeFileSync(stateFile(r), before);
    r.ok('review', 'T-1', 'changes', '--by', by, '--note', 'no test holds this');
    assert.match(r.no(...found(sha)), /has recorded changes on T-1 before/, by);
  }
  fs.writeFileSync(stateFile(r), before);
  r.ok('review', 'T-1', 'changes', '--by', 'xf-reviewer', '--note', 'n', '+', 'review', 'T-1', 'changes', '--by', 'xf-security, opus', '--note', 'n');
  object(sha);
  unrecorded(again, sha, TEST, 'xf-qa, second');
  round();
  commit('src/api.txt', 'fixed');
  check();
  r.ok('review', 'T-1', 'changes', '--by', 'xf-qa, second', '--note', 'no test holds this');
  refused(/no open finding of xf-qa/);
  r.ok('review', 'T-1', 'approve', '--by', 'xf-qa', '--note', 'n', '+', 'review', 'T-1', 'approve', '--by', 'xf-qa, second', '--note', 'n');
  approve(r, 'T-1');
  approve(r, 'T-1', 'xf-security');
  r.ok('ticket', 'set', 'T-1', 'accepted', '+', 'ticket', 'reopen', 'T-1', '--note', 'new code', '+', 'ticket', 'set', 'T-1', 'in-review');
  unrecorded(again, sha);
});

test('where the high-risk verdicts are not owed, a finding of the reviewer or of security is one that no run clears', () => {
  const { r, sha, commit, check, round, object, unrecorded, refused } = disputed('normal');
  check();
  const start = fs.readFileSync(stateFile(r), 'utf8');
  const cases = [['build', 'normal'], ['e2e', 'high']].flatMap(([type, risk]) => ['xf-reviewer', 'xf-reviewer, for qa', 'xf-security'].map((by) => ({ type, risk, by })));
  const begin = ({ type, risk }) => {
    fs.writeFileSync(stateFile(r), start);
    patch(r, (s) => Object.assign(s.tickets[0], { type, risk }));
  };
  const objects = ({ by }) => r.ok('review', 'T-1', 'changes', '--by', by, '--note', 'n');
  for (const one of cases) {
    begin(one);
    objects(one);
    unrecorded(/^xf: xf-\w+.* has recorded changes on T-1 before/, sha);
  }
  begin(cases[0]);
  object(sha);
  round();
  commit('src/api.txt', 'fixed');
  check();
  const fixed = r.state().tickets[0];
  for (const one of cases) {
    begin(one);
    patch(r, (s) => Object.assign(s.tickets[0], { evidence: fixed.evidence, started: fixed.started }));
    objects(one);
    refused(/no open finding of xf-qa/);
  }
});

test('a finding does not outlive an acceptance, or a change of risk or type', () => {
  const { r, sha, commit, check, round, object, refused } = disputed('normal');
  check();
  object(sha);
  round();
  commit('src/api.txt', 'fixed');
  check();
  approve(r, 'T-1');
  const before = fs.readFileSync(stateFile(r), 'utf8');
  for (const change of [
    ['ticket', 'set', 'T-1', 'accepted', '+', 'ticket', 'reopen', 'T-1', '--note', 'new code', '+', 'ticket', 'set', 'T-1', 'in-review'],
    ['ticket', 'edit', 'T-1', '--risk', 'high'],
    ['ticket', 'edit', 'T-1', '--type', 'ops'],
  ]) {
    fs.writeFileSync(stateFile(r), before);
    r.ok(...change);
    check();
    refused(/no open finding of xf-qa/);
  }
  fs.writeFileSync(stateFile(r), before);
  r.ok('ticket', 'edit', 'T-1', '--title', 'Other', '--risk', 'normal', '+', 'review', 'T-1', 'cleared', '--by', 'xf-qa', '--run', 'qa');
});

test('a failure that 1.3 recorded, without a directory and under a short commit, counts', () => {
  const { r, sha, commit, check, round, object } = disputed();
  check();
  patch(r, (s) => {
    const run = s.tickets[0].evidence.at(-1);
    delete run.dir;
    run.sha = sha.slice(0, 7);
  });
  object(sha);
  round();
  commit('src/api.txt', 'fixed');
  check();
  r.ok('review', 'T-1', 'cleared', '--by', 'xf-qa', '--run', 'qa');
});

test('only xf-qa records tests with a finding, and only its finding is cleared', () => {
  const r = launched();
  r.ok('ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review');
  const review = (verdict, by, ...more) => r.no('review', 'T-1', verdict, '--by', by, ...more);
  const held = ['--note', 'n', '--tests', 'a.mjs', '--commit', 'abcdef1', '--run', 'qa'];
  for (const by of ['xf-reviewer', 'xf-security', 'xf-qa-helper', 'the xf-qa']) {
    assert.match(review('cleared', by, '--run', 'qa'), /only a finding of xf-qa is cleared/);
    assert.match(review('changes', by, ...held), /go with changes by xf-qa/);
  }
  assert.match(review('approve', 'xf-qa', ...held), /go with changes by xf-qa/);
  assert.match(review('approve', 'xf-qa', '--note', 'n', '--run', 'qa'), /--run alone with cleared/);
  assert.match(review('cleared', 'xf-qa', '--note', 'n'), /^xf: usage:/);
  const all = (tests, commit, run = 'qa') => ['--tests', tests, '--commit', commit, '--run', run];
  for (const more of [all('a.mjs', 'abcdef1').slice(0, 4), all('a.mjs', 'abcdef1').slice(2), ['--tests', 'a.mjs', '--run', 'qa'], ['--run', 'qa'], all('a.mjs', 'HEAD'), all(',', 'abcdef1')])
    assert.match(review('changes', 'xf-qa', '--note', 'n', ...more), /go together/, more.join(' '));
  for (const file of ['../a.mjs', '/a.mjs', 'C:\\a.mjs', '.', 'a/../..'])
    assert.match(review('changes', 'xf-qa', '--note', 'n', ...all(file, 'abcdef1')), /from the repository's root/, file);
});
