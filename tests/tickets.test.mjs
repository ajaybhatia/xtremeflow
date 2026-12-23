// What a ticket says beside its status: what runs it, whose it is, who holds it, and who is told when it is done.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { accept, approve, guard, launched, noLinks, pass, patch, repo, SIZED } from './helpers.mjs';

const planned = (r) => JSON.parse(r.ok('next', '--json'));

test('a ticket says which model and effort run it and who owns it', () => {
  const r = launched();
  r.ok('ticket', 'add', 'T-4', '--title', 'Docs', '--model', 'opus', '--effort', 'high', '--owner', 'Sam Lee', '--files', 'docs/**');
  assert.match(r.ok('next'), /start T-4 .*Docs {2}\[model opus, effort high, owner Sam Lee\]/);
  assert.match(r.ok('next'), /wait {2}T-2 .*\[model sonnet, effort medium\]/);
  assert.match(r.ok('status'), /T-4 .*\[model opus, effort high, owner Sam Lee\]/);
  assert.deepEqual(planned(r).tickets.find((t) => t.id === 'T-4'), { id: 'T-4', model: 'opus', effort: 'high', owner: 'Sam Lee' });
  assert.equal(JSON.parse(r.ok('status', '--json')).tickets[3].owner, 'Sam Lee');

  r.ok('ticket', 'edit', 'T-4', '--model', 'haiku', '--owner', '');
  assert.match(r.ok('next'), /start T-4 .*\[model haiku, effort high\]/);
  const names = ['--model', '--effort', '--owner', '--held'];
  names.forEach((name, i) => assert.match(r.no('ticket', 'edit', 'T-4', name, ['one\ntwo', 'a\u202eb', 'a\u200bb', 'a\u2066b'][i]), new RegExp(`${name} takes one line of text, without formatting characters`)));
  assert.match(r.no('ticket', 'edit', 'T-4', '--model', 'a\u200db'), /--model takes one line/);
  assert.match(r.no('ticket', 'edit', 'T-4', '--held', '\u200d'), /--held takes who builds it/);
  r.ok('ticket', 'edit', 'T-4', '--owner', 'نیم\u200cفاصله', '--held', 'ක්\u200dෂ', '+', 'ticket', 'edit', 'T-4', '--held', 'none');
  assert.equal(r.state().tickets.at(-1).owner, 'نیم\u200cفاصله');
});

test('before the first launch every ticket needs a model and an effort, and afterwards none is asked for', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  r.ok('ticket', 'add', 'T-1', '--title', 'API');
  r.ok('ticket', 'add', 'T-2', '--title', 'UI', '--model', 'opus');
  for (const refusal of [r.no('check'), r.no('gate', 'open', 'launch', '--question', 'Go?')]) {
    assert.match(refusal, /T-1 has no model and no effort: xf ticket edit T-1 --model "\.\." --effort "\.\."/);
    assert.match(refusal, /T-2 has no effort: xf ticket edit T-2 --effort/);
  }
  r.ok('ticket', 'edit', 'T-1', ...SIZED);
  r.ok('ticket', 'edit', 'T-2', '--effort', 'high');
  r.ok('check');
  r.ok('gate', 'open', 'launch', '--question', 'Go?');
  assert.match(r.no('ticket', 'edit', 'T-1', '--model', 'haiku'), /G-01 asks the human about this plan/);
  assert.match(r.no('ticket', 'edit', 'T-1', '--effort', 'low'), /G-01 asks the human about this plan/);
  r.ok('ticket', 'edit', 'T-1', '--owner', 'Sam', '--held', 'Sam');
  patch(r, (s) => { delete s.tickets[0].model; });
  r.ok('check');
  r.ok('gate', 'resolve', 'G-01', '--rejected', '--by', 'maintainer', '--note', 'no');
  r.ok('ticket', 'edit', 'T-1', '--model', '');
  assert.match(r.no('check'), /T-1 has no model:/, 'a rejected launch is no launch');

  const old = launched();
  patch(old, (s) => { for (const t of s.tickets) { delete t.model; delete t.effort; } });
  old.ok('check');
  old.ok('ticket', 'add', 'T-4', '--title', 'Found on the way');
  old.ok('check');
  old.ok('gate', 'open', 'launch', '--question', 'A wider mandate?');
});

test('accepting a ticket names the open tickets that depend on it', () => {
  const r = launched();
  r.ok('ticket', 'add', 'T-4', '--title', 'Gone', '--deps', 'T-1');
  r.ok('ticket', 'set', 'T-4', 'dropped', '--note', 'not needed');
  const accepting = (id) => {
    r.ok('ticket', 'set', id, 'in-progress', '+', 'ticket', 'set', id, 'in-review');
    pass(r, id);
    approve(r, id);
    return r.ok('ticket', 'set', id, 'accepted');
  };
  assert.match(accepting('T-1'), /^T-1: accepted\ndepends on it: T-2, T-3\. Post on each what changed/);
  assert.equal(accepting('T-2'), 'T-2: accepted\n');
});

test('a ticket that someone else holds is not started, and its files are claimed', () => {
  const r = launched();
  accept(r, 'T-1');
  r.ok('ticket', 'add', 'T-4', '--title', 'Forms', '--files', 'src/ui/forms/**');
  r.ok('ticket', 'edit', 'T-2', '--held', 'Sam');
  const { start, wait } = planned(r);
  assert.deepEqual(start, ['T-3']);
  assert.deepEqual(wait, [{ id: 'T-2', why: 'held by Sam, elsewhere' }, { id: 'T-4', why: 'shares files with T-2' }]);
  assert.match(r.ok('status'), /T-2 .*held by Sam, elsewhere/);
  assert.match(r.no('ticket', 'set', 'T-4', 'in-progress'), /shares files with T-2, which is held by Sam, elsewhere/);
  assert.equal(planned(r).tickets.find((t) => t.id === 'T-2').held, 'Sam');

  for (const blank of ['', '  ']) assert.match(r.no('ticket', 'edit', 'T-2', '--held', blank), /--held takes who builds it, or none/);
  r.ok('ticket', 'edit', 'T-2', '--held', 'None');
  assert.deepEqual(planned(r).start, ['T-2', 'T-3']);
  assert.doesNotMatch(r.ok('status'), /elsewhere/);
});

test('a held ticket takes no writer\'s place, and is accepted only on the same proof', () => {
  const r = launched();
  accept(r, 'T-1');
  patch(r, (s) => { s.mandate.maxWriters = 1; });
  r.ok('ticket', 'edit', 'T-2', '--held', 'Sam');
  r.ok('ticket', 'set', 'T-2', 'in-progress');
  assert.deepEqual(planned(r).start, ['T-3']);
  r.ok('ticket', 'set', 'T-3', 'in-progress');
  r.ok('check');
  r.ok('ticket', 'set', 'T-2', 'in-review');
  assert.match(r.no('ticket', 'set', 'T-2', 'accepted'), /T-2 cannot be accepted: it has no passing run/);
  pass(r, 'T-2');
  approve(r, 'T-2');
  r.ok('ticket', 'set', 'T-2', 'accepted');
  assert.doesNotMatch(r.ok('status'), /elsewhere/, 'nobody holds what is accepted');
});

test('a held ticket at work is taken back only when its files and a writer\'s place are free', () => {
  const r = launched();
  accept(r, 'T-1');
  patch(r, (s) => { s.mandate.maxWriters = 1; });
  r.ok('ticket', 'add', 'T-4', '--title', 'Forms', '--files', 'src/ui/forms/**');
  r.ok('ticket', 'edit', 'T-2', '--held', 'Sam', '+', 'ticket', 'edit', 'T-4', '--held', 'Kim', '+', 'ticket', 'set', 'T-2', 'in-progress');
  const back = ['ticket', 'edit', 'T-2', '--held', 'none'];
  assert.match(r.no(...back), /T-2 shares files with T-4, which is held by Kim, elsewhere/);
  r.ok('ticket', 'edit', 'T-4', '--held', 'none', '+', 'ticket', 'set', 'T-3', 'in-progress');
  assert.match(r.no(...back), /writer limit reached \(1\): T-2 stays with Sam/);
  assert.equal(r.state().tickets[1].held, 'Sam');
  r.ok('ticket', 'set', 'T-3', 'in-review');
  r.ok(...back);
  r.ok('check');
});

test('a held ticket that has not started does not block what it waits for', () => {
  const r = launched();
  r.ok('ticket', 'edit', 'T-2', '--files', 'src/**', '--held', 'Sam');
  assert.deepEqual(planned(r).start, ['T-1']);
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  r.ok('check');
});

test('guard does not ask for work on a held ticket', () => {
  const r = launched();
  accept(r, 'T-1');
  accept(r, 'T-3');
  r.ok('ticket', 'edit', 'T-2', '--held', 'Sam');
  assert.equal(guard(r), '', 'all that is left is with someone else');
  r.ok('ticket', 'set', 'T-2', 'in-progress');
  assert.equal(guard(r), '');
  r.ok('ticket', 'add', 'T-4', '--title', 'Docs', '--files', 'docs/**');
  r.ok('gate', 'open', 'design', '--question', 'Which?', '--blocks', 'T-4');
  assert.match(guard(r), /No ticket can proceed/, 'our own waits for a gate');
  r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'x', '+', 'ticket', 'set', 'T-4', 'blocked');
  assert.match(guard(r), /No ticket can proceed/, 'our own is blocked');
  r.ok('ticket', 'set', 'T-4', 'in-progress');
  assert.match(JSON.parse(guard(r)).reason, /In flight: T-4 \(in-progress\)\./, 'our own work still counts');
});

test('check warns about a risk that no acceptance criterion of its ticket names', () => {
  const r = launched();
  const write = (name, ...lines) => {
    const file = path.join(r.dir, '.xtremeflow/demo', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.join('\r\n'));
  };
  const risks = (...rows) => write('design.md', '# Demo', '| Id | Ticket |', '|---|---|', '| K-9 | T-1 |', '## Risks', '', '| Id | Risk | Likelihood | Impact | Mitigation | Ticket |', '|---|---|---|---|---|---|', ...rows, '', '## Rollout', '| K-8 | a | b | c | d | T-1 |');
  const warned = () => [...r.ok('check').matchAll(/^warning: .* risk (\S+) to (\S+),/gm)].map(([, risk, id]) => `${risk} ${id}`);
  risks('| K-1 | a \\| b | low | high | retry | T-1 |', '| K-2 | lost | low | high | lock | T-1, T-2 |', '| K-3 | nobody\'s | low | low | accept | |');
  assert.deepEqual(warned(), [], 'a ticket without a file is not compared');
  write('tickets/T-1.md', '# T-1', 'Mind (K-2).', '- [ ] AC-1.1 It retries (K-1)', '- [ ] AC-1.2 It logs (K-21)');
  write('tickets/T-2.md', '- [x] AC-2.1 It locks (K-2)');
  assert.deepEqual(warned(), ['K-2 T-1'], 'prose is no criterion, and K-21 is not K-2');
  write('tickets/T-1.md', '- [ ] AC-1.1 It retries under a lock (K-1, K-2)');
  assert.deepEqual(warned(), []);
  write('design.md', '## Risks', '| Risk | Ticket |', '|---|---|', '| K-2 | T-1 |');
  assert.deepEqual(warned(), [], 'a table without ids comes from an earlier version');
});

test('check prints what design.md holds as plain text, and reads it through no link', { skip: noLinks }, () => {
  const r = launched();
  const home = path.join(r.dir, '.xtremeflow/demo');
  fs.mkdirSync(path.join(home, 'tickets'));
  fs.writeFileSync(path.join(home, 'tickets/T-1.md'), 'nothing');
  fs.writeFileSync(path.join(r.dir, 'design.md'), '## Risks\n| Id | Ticket |\n|---|---|\n| K\u001b[2J\u202e-1 | T-1 |\n');
  fs.copyFileSync(path.join(r.dir, 'design.md'), path.join(home, 'design.md'));
  assert.match(r.ok('check'), /^warning: design\.md gives risk K \[2J -1 to T-1, .* as \(K \[2J -1\)$/m);
  for (const file of ['design.md', 'tickets/T-1.md']) {
    fs.renameSync(path.join(home, file), path.join(home, 'kept'));
    fs.symlinkSync(path.join(r.dir, 'design.md'), path.join(home, file));
    assert.match(r.no('check'), /is a symbolic link/, file);
    fs.rmSync(path.join(home, file));
    fs.renameSync(path.join(home, 'kept'), path.join(home, file));
  }
});

test('next --owner starts only what is that person\'s, and counts what is nobody\'s', () => {
  const r = launched();
  accept(r, 'T-1');
  r.ok('ticket', 'edit', 'T-2', '--owner', 'Sam Lee', '+', 'ticket', 'edit', 'T-3', '--owner', 'Kim',
    '+', 'ticket', 'add', 'T-4', '--title', 'Docs', '--files', 'docs/**', '+', 'ticket', 'add', 'T-5', '--title', 'Forms', '--files', 'src/ui/forms/**', '--owner', 'sam lee',
    '+', 'ticket', 'add', 'T-6', '--title', 'Suites', '--files', 'e2e/more/**', '--owner', 'SAM LEE', '+', 'ticket', 'add', 'T-7', '--title', 'Later', '--deps', 'T-6', '--owner', 'Kim');
  const mine = (owner) => JSON.parse(r.ok('next', '--json', '--owner', owner));
  assert.deepEqual([mine('SAM lee').start, mine('SAM lee').unowned], [['T-2'], 1]);
  // The files, dependencies and holds of everybody else still count.
  assert.deepEqual(mine('Sam Lee').wait, [{ id: 'T-5', why: 'shares files with T-2' }, { id: 'T-6', why: 'shares files with T-3' }]);
  assert.match(r.ok('next', '--owner', 'kim'), /^start T-3 .*\nwait {2}T-7 .*\n1 more could start and has no owner\n/);
  r.ok('ticket', 'edit', 'T-3', '--held', 'Kim', '+', 'ticket', 'edit', 'T-4', '--owner', 'Kim');
  assert.doesNotMatch(r.ok('next', '--owner', 'Sam Lee'), /(start|wait) +T-3|T-4|no owner/);
  // What others could start takes no writer's place here.
  patch(r, (s) => { s.mandate.maxWriters = 1; });
  assert.deepEqual([planned(r).start, mine('Kim').start], [['T-2'], ['T-4']]);
  assert.match(r.ok('next', '--owner', 'Alex'), /nothing can start now: no ticket has the owner Alex\n/);
  assert.match(r.no('next', '--owner', ' '), /--owner takes a name/);
  assert.equal(planned(r).unowned, undefined);
});
