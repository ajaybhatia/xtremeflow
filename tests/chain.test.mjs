import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { launched, NODE, pass, patch, repo, session, typed } from './helpers.mjs';

const split = (line) => line.split(' ');

test('a chain runs its commands in order, each as if called alone', () => {
  const r = repo();
  const out = r.ok('init', 'demo', '--title', 'Demo', '+', 'ticket', 'add', 'T-1', '--title', 'API', '+', 'check', '+', 'gate', 'open', 'launch', '--question', 'Go?');
  assert.match(out, /state\.json\nT-1: todo\ndemo: state is consistent\nG-01\nstatus: waiting-human\n/);
  r.ok('gate', 'resolve', 'G-01', '--approved', '--by', 'maintainer', '--note', 'yes', '+', 'ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review');
  pass(r, 'T-1');
  r.ok(...split('review T-1 approve --by xf-reviewer --note ok + ticket set T-1 accepted + gate open ship --question Merge?'));
  r.ok(...split('gate resolve G-02 --approved --by maintainer --note yes + set-status done'));
  assert.equal(r.state().status, 'done');
});

test('the first failure in a chain stops it, and says which command failed and what stands', () => {
  const r = launched();
  const result = r.xf(split('ticket set T-1 in-progress + ticket set T-2 in-progress + ticket set T-1 in-review'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /T-2 waits for T-1\ncommand 2 of 3 \(ticket\) failed: those before it stand, those after it did not run/);
  assert.deepEqual(r.state().tickets.map((t) => t.status), ['in-progress', 'todo', 'todo']);
});

test('a chain that is written wrong runs nothing', () => {
  const r = launched();
  const start = split('ticket set T-1 in-progress +');
  for (const [rest, why] of [
    ...['confirm', 'guard', 'sign', 'context', 'run'].map((name) => [name, new RegExp(`${name} does not go in a chain`)]),
    ['--slug demo confirm', /confirm does not go in a chain/],
    ['chekc', /unknown command "chekc"/],
    ['check --al', /unknown option --al/],
    ['check +', /command 3 of 3: it names no command/],
    ['+ check', /command 2 of 3: it names no command/],
    ['--slug demo', /command 2 of 2: it names no command/],
    ['decide x --why + check', /command 2 of 3: --why needs a value.*--why=\+/],
    ['decide x --why +', /--why needs a value/],
  ]) {
    const error = r.no(...start, ...split(rest));
    assert.match(error, why, rest);
    assert.match(error, /nothing ran/, rest);
  }
  assert.equal(r.state().tickets[0].status, 'todo');
});

test('a plus sign is a value when it is part of the argument, and separates only when it stands alone', () => {
  const r = launched();
  assert.match(r.no('decide', 'x', '--why', '+'), /--why needs a value/);
  r.ok('decide', 'a + b', '--why=+', '+', 'decide', 'c', '--why', 'd + e');
  assert.deepEqual(r.state().decisions.map((d) => [d.decision, d.why]), [['a + b', '+'], ['c', 'd + e']]);
});

test('a slug or directory on the first command holds for the rest of a chain, and so does the slug of an init', () => {
  const r = launched();
  const other = repo();
  const state = (slug) => JSON.parse(fs.readFileSync(path.join(r.dir, '.xtremeflow', slug, 'state.json'), 'utf8'));
  const added = (slug) => state(slug).tickets.map((t) => t.id).filter((id) => /^N/.test(id));
  const run = (line) => {
    const result = other.xf(split(line));
    assert.equal(result.status, 0, result.stderr);
  };
  run(`init second --title Second --dir ${r.dir} + ticket add N-1 --title a + ticket add N-2 --title b --slug demo + ticket add N-3 --title c`);
  assert.deepEqual([added('second'), added('demo')], [['N-1', 'N-3'], ['N-2']]);
  run(`ticket add N-4 --title d --dir ${r.dir} --slug demo + ticket add N-5 --title e + init third --title Third + ticket add N-6 --title f`);
  assert.deepEqual([added('demo'), added('third')], [['N-2', 'N-4', 'N-5'], ['N-6']]);
  assert.equal(r.ok(...split('status --slug demo + status')).match(/^demo: Demo$/gm).length, 2);
});

test('a chain never answers a gate that it opened itself', () => {
  const r = launched();
  const resolve = split('gate resolve G-02 --approved --by maintainer --note yes');
  assert.match(r.no(...split('gate open scope --question ? +'), ...resolve), /G-02 was opened in this same chain[^]*command 2 of 2 \(gate\) failed/);
  assert.equal(r.state().gates[1].status, 'open');
  assert.match(r.no(...split(`gate open quality --question ? --dir ${r.dir} + gate resolve G-03 --approved --by m --note yes --dir ${path.join(r.dir, '.git')}`)), /G-03 was opened in this same chain/, 'however the repository is spelled');
  r.ok(...resolve, '+', 'gate', 'open', 'scope', '--question', '?');
  assert.equal(r.state().gates[1].status, 'approved');
});

test('a chain takes no answer that separate calls would refuse', () => {
  const r = launched();
  const talk = session();
  talk.adds(typed('Yes, go on.'));
  r.ok('gate', 'open', 'scope', '--question', '?');
  assert.match(r.no('check', '+', 'gate', 'resolve', 'G-02', '--approved', '--by', 'ajay', '--note', 'Yes, go on.'), /whole sentences of a message they typed here since the gate opened/);
  talk.adds(typed('Yes, go on.'));
  r.ok('check', '+', 'gate', 'resolve', 'G-02', '--approved', '--by', 'ajay', '--note', 'Yes, go on.');
  delete process.env.CLAUDECODE;
});

test('what happens in one chain keeps its order in time', () => {
  const r = launched();
  pass(r, 'T-1');
  for (let i = 0; i < 5; i++) {
    patch(r, (s) => Object.assign(s.tickets[0], { status: 'todo', reviews: 0 }));
    assert.match(r.no(...split('ticket set T-1 in-progress + ticket set T-1 in-review + review T-1 approve --by xf-reviewer --note ok + ticket set T-1 accepted')), /no passing run/);
    const { started, evidence } = r.state().tickets[0];
    assert.ok(evidence.at(-1).at > started);
  }
});

test('xf-run takes one check and no chain', () => {
  const r = launched();
  const refused = r.run('--ticket', 'T-1', '+', 'check', '--', NODE, '-e', '0');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /xf-run takes one check/);
  assert.equal(r.run('--ticket', 'T-1', '--label', 'plus', '--', NODE, '-e', 'process.exit(process.argv[1] === "+" ? 0 : 1)', '+', 'x').status, 0, 'behind -- a plus belongs to the check');
});
