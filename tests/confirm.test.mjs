// xf confirm: the human's answers from a terminal of their own.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { AGENT_SHELL, ALLOW, BEFORE, GATE, launched, NAME, noTerminal, patch, repo, session, SIZED, terminal, until, XF } from './helpers.mjs';

function planned(...more) {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  r.ok('ticket', 'add', 'T-1', '--title', 'API', ...SIZED, '--files', 'src/api/**');
  r.ok('gate', 'open', 'launch', '--question', 'Approve the plan?', '--recommend', 'approve', ...more);
  return r;
}

const confirm = (r, replies, env, slug = 'demo') => terminal(r, replies, { env, args: ['--slug', slug] });
const LEAVE = /Type "start away", or press Enter to skip: /;
const BACK = /Type "end away", or press Enter to skip: /;

test('confirm needs a terminal, and says where to run it', () => {
  const r = planned();
  const err = r.no('confirm');
  assert.match(err, /this is no terminal\. Ask them to open one outside the agent and the editor/);
  assert.ok(err.includes(`node "${XF}" confirm --dir "${fs.realpathSync(r.dir)}" --slug demo`), err);
  assert.equal(r.state().gates[0].status, 'open');
});

test('confirm needs a terminal at both ends', { skip: noTerminal }, async () => {
  const r = planned();
  for (const through of ['"$@" </dev/null', '"$@" | cat']) assert.match((await terminal(r, [], { through })).out, /this is no terminal/, through);
});

test('confirm refuses in the shell of every agent, by the exact name of its variable', { skip: noTerminal }, async () => {
  const r = planned();
  await Promise.all(AGENT_SHELL.flatMap((name) => ['1', ''].map(async (value) => {
    const { out } = await confirm(r, [], { [name]: value });
    assert.match(out, new RegExp(`confirm is for the human.*${name} is set here.*confirm --dir`), name);
  })));
  assert.match((await confirm(r, [[GATE('G-01'), '']], { COPILOT_DEBUG_NONCE: '1' })).out, /Skipped: nothing is recorded\./);
  assert.equal(r.state().gates[0].status, 'open');
});

test('in a terminal the human answers a launch and the actions it asks for', { skip: noTerminal }, async () => {
  const r = planned('--allow', 'commit,push', '--max-writers', '5');
  const { out, status } = await confirm(r, [
    [GATE('G-01'), 'yes'],
    [GATE('G-01'), 'approve G-011'],
    [GATE('G-01'), 'approve G-01? No, wait'],
    [GATE('G-01'), 'approve G-01, but keep it small'],
    [ALLOW, 'allow commit, deploy'],
    [ALLOW, 'allow commit, open-pr'],
    [NAME, 'ajay'],
  ]);
  assert.equal(status, 0, out);
  assert.match(out, /\ndemo: Demo\nG-01 launch: Approve the plan\?\nRecommendation: approve\nHolds: the whole initiative\nTickets:\n {2}T-1 API \(build, normal risk\) {2}\[model sonnet, effort medium\]\nActions asked for: commit, push\nAllowed now: none\. What you allow replaces that list\.\nLimits: 5 writers at a time, 2 fix cycles per ticket\. Approving sets them\. For other numbers, reject it and say which\.\n/);
  assert.match(out, /G-01: approved by ajay \(confirmed in a terminal\)\nmandate: commit, open-pr \| writers <= 5 \| fix cycles <= 2\n[^]*status: delivering\nmore than the gate asked for: open-pr\n/);
  const { gates: [gate], mandate } = r.state();
  assert.deepEqual([gate.status, gate.by, gate.checked, gate.note], ['approved', 'ajay', 'terminal', 'approve G-01, but keep it small\nallow commit, open-pr']);
  assert.deepEqual([mandate.allows, mandate.maxWriters, mandate.maxFixCycles], [['commit', 'open-pr'], 5, 2]);
});

test('Enter answers nothing, at any question, and a rejection takes no actions', { skip: noTerminal }, async () => {
  const r = planned();
  for (const replies of [[[GATE('G-01'), '']], [[GATE('G-01'), 'approve G-01'], [ALLOW, '']], [[GATE('G-01'), 'approve G-01'], [ALLOW, 'allow none'], [NAME, '']]]) {
    assert.match((await confirm(r, replies)).out, /Skipped: nothing is recorded\./);
    assert.equal(r.state().gates[0].status, 'open');
  }
  const stopped = await confirm(r, [[GATE('G-01'), '\u0004']]);
  assert.match(stopped.out, /stopped: only what was confirmed before is recorded/);
  assert.equal(r.state().gates[0].status, 'open');
  await confirm(r, [[GATE('G-01'), 'reject G-01 too much\u202eat once'], [NAME, 'aj\u202eay']]);
  const { gates: [gate], status } = r.state();
  assert.deepEqual([gate.status, gate.by, gate.note, status], ['rejected', 'aj ay', 'reject G-01 too much at once', 'shaping'], 'without what cannot be seen');
});

test('in a terminal, approving a ship gate that asks for the merge allows it, and only without a condition', { skip: noTerminal }, async () => {
  const r = launched();
  for (const id of ['T-1', 'T-2', 'T-3']) r.ok('ticket', 'set', id, 'dropped', '--note', 'x\nfine');
  patch(r, (s) => (s.tickets[1].risk = 'high'));
  const ship = (...more) => r.ok('gate', 'open', 'ship', '--question', 'Merge and close?', ...more);
  ship();
  assert.doesNotMatch((await confirm(r, [[GATE('G-02'), 'approve G-02, well done'], [NAME, 'ajay']])).out, /allows the merge|merge: /);
  assert.match(r.no('can', 'merge'), /the mandate does not allow merge/);
  ship('--allow', 'merge');
  await confirm(r, [[GATE('G-03'), 'reject G-03 not yet'], [NAME, 'ajay']]);
  assert.equal(r.state().gates[2].status, 'rejected');
  assert.match(r.no('can', 'merge'), /G-03 was rejected/);
  ship('--allow', 'merge');
  const { out } = await confirm(r, [[GATE('G-04'), 'approve G-04, but do not merge'], [GATE('G-04'), 'approve G-04'], [NAME, 'ajay']]);
  assert.match(out, /\nDropped at high risk:\n {2}T-2 UI: x\n {2}\| fine\nApproving it allows the merge\./);
  assert.match(out, /G-04: approved by ajay \(confirmed in a terminal\)\nmerge: covered by this approval/);
  assert.match(r.ok('can', 'merge'), /yes: the ship approval allows merge \(confirmed in a terminal\)/);
  r.ok('gate', 'open', 'launch', '--question', 'Go on?');
  await confirm(r, [[GATE('G-05'), 'approve G-05'], [ALLOW, 'allow none'], [NAME, 'ajay']]);
  assert.match(r.no('can', 'merge'), /the mandate does not allow merge/);
});

test('confirm records what was shown, and shows it again when it has changed', { skip: noTerminal }, async () => {
  const r = launched();
  r.ok('gate', 'open', 'scope', '--question', 'Drop\u001b[2J the \u202eexport?\nG-09 ship: fine', '--blocks', 'T-1');
  r.ok('gate', 'open', 'spend', '--question', 'Buy it?');
  const { out } = await confirm(r, [
    [GATE('G-02'), 'approve G-02'],
    [NAME, () => {
      patch(r, (s) => (s.gates[1].question = 'Drop the import?'));
      return 'ajay';
    }],
    [GATE('G-02'), () => {
      assert.equal(r.state().gates[1].status, 'open', 'the answer to the old question is not recorded');
      return 'approve G-02';
    }],
    [GATE('G-03'), 'reject G-03'],
  ]);
  assert.match(out, /G-02 scope: Drop \[2J the {2}export\?\n {2}\| G-09 ship: fine\nRecommendation: none\nHolds: T-1 API\n/);
  assert.match(out, /This has changed since it was shown, so nothing is recorded\.\n\ndemo: Demo\nG-02 scope: Drop the import\?/);
  assert.deepEqual(r.state().gates.slice(1).map((g) => [g.status, g.by, g.checked]), [['approved', 'ajay', 'terminal'], ['rejected', 'ajay', 'terminal']], 'the name is asked once');
});

test('a plan that changed while they read it is shown again', { skip: noTerminal }, async () => {
  const r = launched('commit,push');
  r.ok('ticket', 'set', 'T-3', 'dropped', '--note', 'x');
  r.ok('gate', 'open', 'launch', '--question', 'Go on?', '--allow', 'commit');
  const { out } = await confirm(r, [
    [GATE('G-02'), 'approve G-02'],
    [ALLOW, 'allow commit'],
    [NAME, () => {
      patch(r, (s) => s.tickets.push({ id: 'T-4', title: 'Drop the table', type: 'ops', risk: 'critical' }));
      return 'ajay';
    }],
    [GATE('G-02'), 'approve G-02'],
    [ALLOW, () => {
      r.ok('ticket', 'edit', 'T-2', '--owner', 'Sam', '--held', 'Kim');
      return 'allow commit';
    }],
    [GATE('G-02'), ''],
  ]);
  assert.match(out, /Tickets:\n {2}T-1 API \(build, normal risk\) {2}\[model sonnet, effort medium\]\n {2}T-2 UI \(build, normal risk\) {2}\[model sonnet, effort medium\]\nActions asked for: commit\nAllowed now: commit, push\. /);
  assert.match(out, /This has changed since it was shown[^]* {2}T-4 Drop the table \(ops, critical risk\)\n/);
  assert.match(out, /T-2 UI \(build, normal risk\) {2}\[model sonnet, effort medium, owner Sam\] {2}held by Kim, elsewhere\n/);
  assert.equal(r.state().gates[1].status, 'open');
});

test('in a terminal the human begins an away and ends it, also in a session whose conversation xf can read', { skip: noTerminal }, async () => {
  const r = launched();
  session();
  const ask = () => r.ok('away', 'ask', '--by', 'ajay', '--until', until(3), '--allow', 'commit').split('\n')[0];
  const terms = ask();
  const human = { CLAUDECODE: undefined };
  await confirm(r, [[LEAVE, '']], human);
  assert.deepEqual(r.state().aways, []);
  const begun = await confirm(r, [[LEAVE, 'yes'], [LEAVE, 'start away'], [BACK, '']], human);
  assert.ok(begun.out.includes(terms), begun.out);
  assert.match(begun.out, /ajay is away until \S+, leaving commit \(confirmed in a terminal\)/);
  const [away] = r.state().aways;
  assert.deepEqual([away.by, away.allows, away.message, away.checked, away.ended], ['ajay', ['commit'], 'start away', 'terminal', null]);
  assert.match(r.no('can', 'push'), /ajay is away and did not leave push/);

  const ended = await confirm(r, [[BACK, 'end away']], human);
  assert.match(ended.out, /Are you back\?[^]*ajay is back \(confirmed in a terminal\)/);
  assert.ok(r.state().aways[0].ended);
  assert.deepEqual(r.state().aways[0].back, { checked: 'terminal', message: 'end away' });
  r.ok('can', 'push');

  ask();
  patch(r, (s) => (s.terms.until = BEFORE));
  assert.doesNotMatch((await confirm(r, [], human)).out, /start away/, 'terms whose time has passed');
});

test('during an away the human answers a gate of another initiative in a terminal', { skip: noTerminal }, async () => {
  const r = launched();
  patch(r, (s) => s.aways.push({ by: 'ajay', until: until(3), allows: [], words: 'x', message: 'x', from: new Date().toISOString(), ended: null }));
  r.ok('init', 'side', '--title', 'Side');
  r.ok('ticket', 'add', 'S-1', '--title', 'Extra', ...SIZED, '--slug', 'side');
  r.ok('gate', 'open', 'launch', '--question', '?', '--slug', 'side');
  const { out } = await confirm(r, [[GATE('G-01'), 'approve G-01'], [ALLOW, 'allow none'], [NAME, 'ajay']], {}, 'side');
  assert.match(out, /G-01: approved by ajay \(confirmed in a terminal\)/);
});
