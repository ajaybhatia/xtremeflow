// A merge conflict sends an approved ticket back without spending a fix cycle, and only when git shows one.
// What high risk still owes is said when it can still be acted on.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { git, gitted, launched, NODE } from './helpers.mjs';

function approved() {
  const r = gitted(launched());
  const commit = (file, text) => {
    fs.writeFileSync(path.join(r.dir, file), text);
    git(r.dir, 'add', file);
    git(r.dir, 'commit', '-qm', text);
  };
  commit('a.txt', 'start\n');
  git(r.dir, 'branch', '-M', 'main');
  r.ok('set', '--branch-model', 'single', '--base', 'main', '--integration', 'work');
  git(r.dir, 'switch', '-qc', 'work');
  commit('a.txt', 'ours\n');
  const round = () => {
    r.ok('ticket', 'set', 'T-1', 'in-review');
    assert.equal(r.run('--ticket', 'T-1', '--label', 'ok', '--', NODE, '-e', '0').status, 0);
    r.ok('review', 'T-1', 'approve', '--by', 'xf-reviewer', '--note', 'fine');
  };
  const conflict = () => {
    git(r.dir, 'switch', '-q', 'main');
    commit('a.txt', 'theirs\n');
    git(r.dir, 'switch', '-q', 'work');
  };
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  round();
  // Both fix cycles used.
  for (let i = 0; i < 2; i++) {
    r.ok('ticket', 'set', 'T-1', 'in-progress');
    round();
  }
  return { r, commit, conflict };
}

test('a conflict git shows goes back without spending a fix cycle', () => {
  const { r, conflict } = approved();
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress'), /used its 2 fix cycles/);
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress', '--conflict'), /git shows no conflict/);
  conflict();
  r.ok('ticket', 'set', 'T-1', 'in-progress', '--conflict');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  assert.equal(r.state().tickets[0].reviews, 3);
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /no passing run/);
  // The conflict is still there, and the ticket approved again: one round was all.
  assert.equal(r.run('--ticket', 'T-1', '--label', 'ok', '--', NODE, '-e', '0').status, 0);
  r.ok('review', 'T-1', 'approve', '--by', 'xf-reviewer', '--note', 'fine');
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress', '--conflict'), /had its one round/);
  assert.match(r.ok('status'), /\[1 round for a conflict\]/);
});

test('--conflict does not get round a reviewer who asks for changes, or move a ticket anywhere else', () => {
  const { r, conflict } = approved();
  conflict();
  assert.match(r.no('ticket', 'set', 'T-1', 'blocked', '--conflict'), /--conflict goes with/);
  r.ok('review', 'T-1', 'changes', '--by', 'xf-reviewer', '--note', 'no');
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress', '--conflict'), /asked for changes/);
});

test('the verdicts that high risk owes are named at add, in status and at each review', () => {
  const r = launched();
  assert.match(r.ok('ticket', 'add', 'T-9', '--title', 'x', '--risk', 'high', '--model', 'sonnet', '--effort', 'medium'), /T-9: todo, high risk/);
  r.ok('ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review');
  r.ok('ticket', 'edit', 'T-1', '--risk', 'high');
  assert.match(r.ok('status'), /T-1 .*\[high risk\]/);
  assert.match(r.ok('review', 'T-1', 'approve', '--by', 'xf-reviewer', '--note', 'n'), /still owed: xf-qa, xf-security/);
});

test('a ticket with a red check, or high-risk verdicts still owed, is not spared', () => {
  const { r, conflict } = approved();
  conflict();
  assert.equal(r.run('--ticket', 'T-1', '--label', 'red', '--', NODE, '-e', 'process.exit(1)').status, 1);
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress', '--conflict'), /latest run of "red" failed/);
  assert.equal(r.run('--ticket', 'T-1', '--label', 'red', '--', NODE, '-e', '0').status, 0);
  r.ok('ticket', 'edit', 'T-1', '--risk', 'high');
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress', '--conflict'), /xf-qa, xf-security/);
});
