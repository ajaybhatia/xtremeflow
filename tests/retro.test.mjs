// What went wrong, recorded with a cause and counted.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { approve, git, gitted, launched, NODE, pass, patch, repo, session, SIZED, stateFile, user } from './helpers.mjs';

const changes = (r, id, cause, by = 'xf-reviewer') => r.ok('review', id, 'changes', '--by', by, '--note', 'see the list', ...(cause ? ['--cause', cause] : []));
const reviewing = (r, id) => r.ok('ticket', 'set', id, 'in-progress', '+', 'ticket', 'set', id, 'in-review');
const retro = (r, ...args) => JSON.parse(r.ok('retro', '--json', ...args));

test('a verdict that asks for changes names the causes, from the list and nowhere else', () => {
  const r = launched();
  reviewing(r, 'T-1');
  const before = fs.readFileSync(stateFile(r), 'utf8');
  const review = (verdict, cause) => r.no('review', 'T-1', verdict, '--by', 'xf-reviewer', '--note', 'x', '--cause', cause);
  assert.match(review('changes', 'edge-case,typo'), /a cause must be one of: criteria-missed, edge-case, .*other/);
  assert.match(review('changes', 'constructor'), /a cause must be one of/);
  assert.match(review('changes', ' , '), /--cause takes one or more of/);
  assert.match(review('approve', 'other'), /--cause goes with changes/);
  assert.equal(fs.readFileSync(stateFile(r), 'utf8'), before, 'a refusal records nothing');

  changes(r, 'T-1', 'edge-case, test-gap,edge-case');
  assert.deepEqual(r.state().tickets[0].evidence.at(-1).causes, ['edge-case', 'test-gap', 'edge-case']);
  assert.match(r.ok('evidence', 'show', '--ticket', 'T-1'), /Review by xf-reviewer: changes \(edge-case x2, test-gap\)\. see the list/);
  changes(r, 'T-1');
  assert.ok(!('causes' in r.state().tickets[0].evidence.at(-1)), 'a cause is not required');
});

test('retro counts findings by cause, and names those without one', () => {
  const r = launched();
  reviewing(r, 'T-1');
  changes(r, 'T-1', 'test-gap,test-gap,test-gap,edge-case', 'xf-qa, sonnet');
  changes(r, 'T-1', undefined, 'xf-security');
  r.ok('ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review');
  approve(r, 'T-1', 'xf-qa, sonnet');
  approve(r, 'T-1', 'xf-security');
  pass(r, 'T-1');
  r.ok('ticket', 'set', 'T-1', 'accepted');
  reviewing(r, 'T-2');
  changes(r, 'T-2', 'edge-case,file-claim', 'xf-reviewer [opus]');

  const before = fs.readFileSync(stateFile(r), 'utf8');
  const { causes, tickets } = retro(r);
  assert.deepEqual(causes, [
    { cause: 'edge-case', findings: 2, tickets: ['T-1', 'T-2'], foundBy: ['xf-qa', 'xf-reviewer'], preventer: 'builder' },
    { cause: 'test-gap', findings: 3, tickets: ['T-1'], foundBy: ['xf-qa'], preventer: 'builder' },
    { cause: 'file-claim', findings: 1, tickets: ['T-2'], foundBy: ['xf-reviewer'], preventer: 'orchestrator' },
  ], 'the cause on the most tickets first');
  assert.deepEqual(tickets.map((t) => [t.ticket, t.fixCycles, t.changes, t.uncaused]), [['T-1', 1, 2, 1], ['T-2', 0, 1, 0], ['T-3', 0, 0, 0]]);
  const text = r.ok('retro');
  assert.match(text, /^\| edge-case \| 2 \| 2: T-1, T-2 \| xf-qa, xf-reviewer \| builder \|$/m);
  assert.match(text, /^Without a cause: 1 verdict\(s\) that asked for changes, on T-1\.$/m);
  assert.match(text, /^\| T-1 \| sonnet, medium \| 1 \| 0 \| not known \|$/m);
  assert.doesNotMatch(text, /^\| T-3 /m, 'nothing happened there yet');
  assert.match(text, /orchestrator's reading/);
  assert.equal(fs.readFileSync(stateFile(r), 'utf8'), before, 'it only reads');
});

test('retro counts the failed runs of a ticket, but not the one that shows a finding of QA', () => {
  const r = gitted(launched());
  fs.writeFileSync(path.join(r.dir, '.gitignore'), '.xtremeflow/\n');
  fs.writeFileSync(path.join(r.dir, 'a.test.mjs'), 'process.exit(1);\n');
  git(r.dir, 'add', '.');
  git(r.dir, 'commit', '-qm', 'tests');
  reviewing(r, 'T-1');
  const fails = (label) => assert.notEqual(r.run('--ticket', 'T-1', '--label', label, '--', NODE, 'a.test.mjs').status, 0);
  fails('qa');
  fails('unit');
  assert.equal(retro(r).tickets[0].failedRuns, 2);
  r.ok('review', 'T-1', 'changes', '--by', 'xf-qa', '--note', 'x', '--cause', 'edge-case', '--tests', 'a.test.mjs', '--commit', git(r.dir, 'rev-parse', 'HEAD'), '--run', 'qa');
  assert.equal(retro(r).tickets[0].failedRuns, 1);
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  assert.equal(retro(r).tickets[0].fixCycles, 1, 'the cycle that has begun counts');
});

test('retro covers every initiative here, closed ones too, or the one it is given', () => {
  const r = launched();
  reviewing(r, 'T-1');
  changes(r, 'T-1', 'other');
  r.ok('set-status', 'cancelled', '--next', 'dropped');
  r.ok('init', 'second', '--title', 'Second', '+', 'ticket', 'add', 'T-1', '--title', 'One', ...SIZED);
  assert.deepEqual(retro(r).tickets.map((t) => t.ticket), ['demo T-1', 'demo T-2', 'demo T-3', 'second T-1']);
  assert.deepEqual(retro(r).causes[0].tickets, ['demo T-1']);
  assert.deepEqual(retro(r, '--slug', 'second'), { initiatives: ['second'], causes: [], tickets: [{ ticket: 'T-1', type: 'build', status: 'todo', model: 'sonnet', effort: 'medium', fixCycles: 0, changes: 0, uncaused: 0, failedRuns: 0, share: null }] });
  assert.match(r.ok('retro', '--slug', 'second'), /No finding has a cause on record/);
  assert.match(r.no('retro', '--slug', 'none'), /no initiative "none"/);
  assert.match(repo().ok('retro'), /^no initiative here to look back on/);
});

test('retro reads a state of an earlier version, and shows the cost only where it can be read', () => {
  const r = launched();
  reviewing(r, 'T-1');
  changes(r, 'T-1');
  patch(r, (s) => {
    for (const t of s.tickets) for (const name of ['model', 'effort', 'notes']) delete t[name];
    delete s.tickets[1].evidence;
  });
  assert.match(r.ok('retro'), /^\| T-1 \| not recorded \| 0 \| 0 \| not known \|$/m);

  const cwd = fs.realpathSync(r.dir);
  const talk = session();
  const dir = path.join(path.dirname(path.dirname(talk.file)), cwd.replace(/[^a-z0-9]/gi, '-'));
  const line = (entry) => `${JSON.stringify({ timestamp: new Date().toISOString(), cwd, ...entry })}\n`;
  const answer = (id) => ({ type: 'assistant', message: { id, usage: { input_tokens: 10, output_tokens: 0 } } });
  const file = path.join(dir, path.basename(talk.file));
  const agent = path.join(file.replace('.jsonl', ''), 'subagents', 'agent-a.jsonl');
  fs.mkdirSync(path.dirname(agent), { recursive: true });
  fs.writeFileSync(file, line(user('go')) + line(answer('a')));
  fs.writeFileSync(agent, line(user('T-1: build')) + line(answer('b')));
  assert.equal(retro(r).tickets[0].share, 0.5);
  assert.match(r.ok('retro'), /^\| T-1 \| not recorded \| 0 \| 0 \| 50\.0% \|$/m);
});
