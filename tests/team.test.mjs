// Several people deliver one plan: verdicts that another side reports, and tickets that come in parts.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { NODE, approve, launched, pass, shop } from './helpers.mjs';

const theirs = (r, verdict = 'approve', by = 'xf-reviewer', ...more) => ['review', 'T-1', verdict, '--by', by, '--reported-by', 'sam lee', '--ref', '#34', ...more];
// T-1 built by Sam and taken up here for its checks and its review.
const taken = (r) => {
  r.ok('ticket', 'edit', 'T-1', '--held', 'Sam Lee', '+', 'ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review');
  return r;
};

test('a reported verdict counts for a ticket that another side built, and is told apart wherever verdicts are shown', () => {
  const r = taken(launched());
  r.ok('ticket', 'edit', 'T-1', '--risk', 'high');
  for (const role of ['xf-qa', 'xf-security']) assert.match(r.ok(...theirs(r, 'approve', role)), new RegExp(`T-1: approve by ${role}, reported by sam lee, #34`));
  approve(r, 'T-1');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /no passing run since its work last started/, 'the checks pass here');
  pass(r, 'T-1');
  assert.match(r.ok('status'), /T-1 .*approve by xf-qa, reported by sam lee, #34 {2}approve by xf-security, reported by sam lee, #34\n/);
  assert.match(r.ok('evidence', 'show', '--ticket', 'T-1'), /- Review by xf-qa, reported by sam lee, #34: approve\.\n.*\n- Review by xf-reviewer: approve\. no findings/);
  r.ok('ticket', 'set', 'T-1', 'accepted', '+', 'ticket', 'set', 'T-2', 'dropped', '--note', 'x', '+', 'ticket', 'set', 'T-3', 'dropped', '--note', 'x');
  assert.match(r.ok('gate', 'open', 'ship', '--question', 'Ship?', '--allow', 'merge'), /Ask them this: Ship\? Verdicts that another side reported and nobody made here: 2 \(T-1: 2, by sam lee\)\.\n/);
  assert.match(r.ok('status'), /gate G-02 ship \(open\): Ship\? Verdicts that another side reported and nobody made here: 2/);
});

test('a reported verdict is refused where this side started or fixed the work', () => {
  const again = ['ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'set', 'T-1', 'in-review'];
  const hold = (r, who = 'Sam Lee') => r.ok('ticket', 'edit', 'T-1', '--held', who);
  const here = /T-1 .*so its reviews run here/;
  const r = launched();
  r.ok(...again);
  hold(r);
  assert.match(r.no(...theirs(r)), here, 'a hold afterwards changes nothing');
  r.ok(...again);
  assert.match(r.no(...theirs(r)), here, 'nor before a second round');

  const other = taken(launched());
  other.ok(...theirs(other, 'changes', 'xf-reviewer', '--note', 'broken'), '+', ...theirs(other), '+', ...again);
  assert.match(other.no(...theirs(other)), here, 'a second start here is a fix here, also with the hold still set');

  const back = launched();
  hold(back);
  back.ok('ticket', 'set', 'T-1', 'in-progress');
  hold(back, 'none');
  back.ok('ticket', 'set', 'T-1', 'in-review');
  hold(back);
  assert.match(back.no(...theirs(back)), here, 'it was taken back before its review');
});

test('only who holds the ticket now reports a verdict on it', () => {
  const r = taken(launched());
  const by = (who) => ['review', 'T-1', 'approve', '--by', 'xf-security', '--reported-by', who, '--ref', '#34'];
  const not = /T-1 is held by Sam Lee, and only who holds a ticket reports a verdict on it/;
  for (const who of ['mallory', 'Sam', 'none']) assert.match(r.no(...by(who)), not);
  r.ok('ticket', 'edit', 'T-1', '--held', 'kim, sam-dev');
  r.ok(...by('Sam-Dev'));
  r.ok('ticket', 'edit', 'T-1', '--held', 'none');
  assert.match(r.no(...by('sam-dev')), /T-1 is held by nobody/);
  assert.equal(r.state().tickets[0].evidence.length, 1);
  r.ok('ticket', 'edit', 'T-1', '--held', '@Sam');
  r.ok(...by('sam'));
  r.ok(...by('@sam'));
});

test('the ship question names a ticket that was dropped with a part still open', () => {
  const r = launched();
  r.ok('ticket', 'edit', 'T-1', '--open-part', 'the import screen');
  for (const id of ['T-1', 'T-2', 'T-3']) r.ok('ticket', 'set', id, 'dropped', '--note', 'x');
  assert.match(r.ok('gate', 'open', 'ship', '--question', 'Ship?'), /Ask them this: Ship\? Dropped with a part still open: T-1 \(the import screen\)\.\n/);
});

test('a reported verdict and one made here replace each other in one direction only, and no run clears a reported one', () => {
  const r = taken(launched());
  pass(r, 'T-1');
  r.ok('review', 'T-1', 'changes', '--by', 'xf-reviewer', '--note', 'broken', '+', ...theirs(r));
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /cannot be accepted: xf-reviewer asked for changes/);
  approve(r, 'T-1');
  r.ok(...theirs(r, 'changes', 'xf-qa', '--note', 'half done'));
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /xf-qa, reported by sam lee, #34 asked for changes/);
  assert.match(r.no('review', 'T-1', 'cleared', '--by', 'xf-qa', '--run', 'unit'), /no open finding of xf-qa that a run can clear/);
  r.ok(...theirs(r, 'approve', 'xf-qa'), '+', 'ticket', 'edit', 'T-1', '--held', 'Sam Lee, kim', '+', 'ticket', 'set', 'T-1', 'accepted');
  // Who held it stays a colleague after that, also without a report.
  assert.equal(r.state().tickets[0].held, null);
  r.ok('gate', 'open', 'design', '--question', 'Which?');
  assert.match(r.no('gate', 'resolve', 'G-02', '--approved', '--by', 'kim', '--note', 'Yes', '--link', 'https://github.com/acme/shop/issues/7#issuecomment-1'), /kim is, or was, .* no answer of the human/);
});

test('a reported verdict names who and where, in plain text, and nothing beside', () => {
  const r = taken(launched());
  const no = (why, ...args) => assert.match(r.no('review', 'T-1', ...args), why);
  no(/go together/, 'approve', '--by', 'xf-qa', '--reported-by', 'Sam Lee');
  no(/go together/, 'approve', '--by', 'xf-qa', '--note', 'ok', '--ref', '#34');
  no(/go together/, 'approve', '--by', 'xf-qa', '--reported-by', ' ', '--ref', '#34');
  for (const ref of ['34 or so', '`id`', '-x', '#3\n4', '']) no(/go together/, 'approve', '--by', 'xf-qa', '--reported-by', 'Sam Lee', `--ref=${ref}`);
  no(/takes one line of text/, 'approve', '--by', 'xf-qa', '--reported-by', 'Sam Lee\u202e', '--ref', '#34');
  no(/no run and no gate goes with it/, 'waived', '--by', 'xf-qa', '--reported-by', 'Sam Lee', '--ref', '#34', '--gate', 'G-01');
  no(/no run and no gate goes with it/, 'cleared', '--by', 'xf-qa', '--reported-by', 'Sam Lee', '--ref', '#34', '--run', 'unit');
  no(/no run and no gate goes with it/, 'changes', '--by', 'xf-qa', '--reported-by', 'Sam Lee', '--ref', '#34', '--tests', 'a.js', '--commit', 'abcdef1', '--run', 'unit');
  assert.deepEqual(r.state().tickets[0].evidence, []);
  r.ok('review', 'T-1', 'approve', '--by', 'xf-qa', '--reported-by', 'Sam Lee', '--ref', 'https://github.com/acme/shop/pull/34');
});

test('a ticket with a part still open cannot be accepted, and its dependents wait', () => {
  const r = launched();
  r.ok('ticket', 'set', 'T-1', 'in-progress', '+', 'ticket', 'edit', 'T-1', '--open-part', 'the import screen', '+', 'ticket', 'set', 'T-1', 'in-review');
  pass(r, 'T-1');
  approve(r, 'T-1');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /T-1 cannot be accepted, a part is still open: the import screen\. .*xf ticket edit T-1 --open-part none/);
  assert.match(r.ok('status'), /T-1 .*in-review .*part still open: the import screen/);
  assert.match(r.ok('next'), /wait {2}T-2 {2}waits for T-1/);
  assert.match(r.no('ticket', 'edit', 'T-1', '--open-part', ''), /--open-part takes what is still to come, or none/);
  assert.match(r.no('ticket', 'edit', 'T-1', '--open-part', 'a\nb'), /--open-part takes one line/);
  r.ok('ticket', 'edit', 'T-1', '--open-part', 'None', '+', 'ticket', 'set', 'T-1', 'accepted');
  assert.match(r.no('ticket', 'edit', 'T-1', '--open-part', 'more'), /T-1 is accepted, so no part of it is open/);
  r.ok('gate', 'open', 'launch', '--question', 'Again?');
  assert.match(r.no('ticket', 'edit', 'T-2', '--open-part', 'more'), /asks the human about this plan/);
});

test('xf-ticket finish refuses a ticket with an open part before its first step', () => {
  const { r, does, stops, built, ticket, writes, branches } = shop();
  built();
  r.ok('ticket', 'edit', 'T-1', '--open-part', 'the import screen');
  const before = [branches(), writes()];
  stops(/T-1 cannot be accepted, a part is still open: the import screen/, 'finish', 'T-1');
  assert.deepEqual([ticket().status, branches(), writes()], ['in-review', ...before]);
  r.ok('ticket', 'edit', 'T-1', '--open-part', 'none');
  does('finish', 'T-1');
  assert.equal(ticket().status, 'accepted');
});

// What the commit before the work of several people printed.
const ALONE = `demo: Demo
status: delivering | track: full | risk: normal | tracker: github:acme/shop
tickets: 0/3 accepted, 0 in progress, 0 in review, 0 blocked
  T-1   todo         build     API  (#12)  [model sonnet, effort medium]
  T-2   todo         build     UI  [model sonnet, effort medium]
  T-3   todo         e2e       E2E  [model sonnet, effort medium]
start now: T-1
  T-2 waits for T-1
  T-3 waits for T-1
mandate: commit, tracker-write | writers <= 3 | fix cycles <= 2 | approved by maintainer
next: Run the deliver loop: start what \`xf next\` lists
---
start T-1  [build, normal]  API  [model sonnet, effort medium]
wait  T-2  waits for T-1  [model sonnet, effort medium]
wait  T-3  waits for T-1  [model sonnet, effort medium]
---
T-1: todo
T-1: in-progress
directory: <root>/.xtremeflow/worktrees/demo-T-1
branch: xf/demo/T-1
base: <commit>
model: sonnet
effort: medium
owner: none
---
demo: Demo
status: delivering | track: full | risk: normal | tracker: github:acme/shop
tickets: 0/3 accepted, 0 in progress, 1 in review, 0 blocked
  T-1   in-review    build     API  (#12)  [model sonnet, effort medium]
  T-2   todo         build     UI  [model sonnet, effort medium]
  T-3   todo         e2e       E2E  [model sonnet, effort medium]
start now: nothing
  T-2 waits for T-1
  T-3 waits for T-1
mandate: commit, tracker-write | writers <= 3 | fix cycles <= 2 | approved by maintainer
next: Run the deliver loop: start what \`xf next\` lists
---
| Check | Command | Result | Time | Commit |
|---|---|---|---|---|
| unit | \`node -e 0\` | pass | <time> | <commit> |

- Review by xf-reviewer: approve. no findings
---
GitHub was read, and nothing was changed there
---
T-1: accepted
depends on it: T-2, T-3. Post on each what changed for it: names, settings, rules, and what the reviews left for later
T-1 is finished. #12 is not closed by this
---
start T-2  [build, normal]  UI  [model sonnet, effort medium]
start T-3  [e2e, normal]  E2E  [model sonnet, effort medium]
a good moment to start a fresh context, unless this one is new: first post the evidence and hand-off notes, and record where to pick up (xf set --next)
---
T-2: dropped
T-3: dropped
G-02
status: waiting-human
The human answers here, or in a terminal of their own
---
demo: Demo
status: waiting-human | track: full | risk: normal | tracker: github:acme/shop
tickets: 1/1 accepted, 0 in progress, 0 in review, 0 blocked
  T-1   accepted     build     API  (#12)  [model sonnet, effort medium]
gate G-02 ship (open): Ship?
mandate: commit, tracker-write | writers <= 3 | fix cycles <= 2 | approved by maintainer
next: Wait for the human to resolve the open gate
`;

test('alone, without claims, parts, owners or reports, every command says and does what it did before', () => {
  const { r, dir, does, hub, writes, built } = shop();
  const said = [];
  const xf = (...args) => said.push(r.ok(...args));
  xf('status');
  xf('next');
  said.push(does('start', 'T-1'));
  built({ merge: true });
  xf('status');
  xf('evidence', 'show', '--ticket', 'T-1');
  said.push(does('sync'), does('finish', 'T-1'));
  xf('next');
  xf('ticket', 'set', 'T-2', 'dropped', '--note', 'x', '+', 'ticket', 'set', 'T-3', 'dropped', '--note', 'x', '+', 'gate', 'open', 'ship', '--question', 'Ship?', '--allow', 'merge');
  xf('status');
  const plain = said.join('---\n').replaceAll(fs.realpathSync(dir.split(`${path.sep}.xtremeflow`)[0]), '<root>').replaceAll(r.dir, '<root>').replaceAll('\\', '/')
    .replace(/\b[0-9a-f]{40}\b/g, '<commit>').replace(/\| [0-9a-f]{7,12} \|/g, '| <commit> |').replace(/\d+\.\ds/g, '<time>').replace(/(terminal of their own): .*/g, '$1').replaceAll(NODE.replaceAll('\\', '/'), 'node');
  assert.equal(plain, ALONE);
  assert.deepEqual(writes().map((line) => line.split(' ').slice(0, 2).join(' ')), ['label create', 'label create', 'issue edit', 'issue comment']);
  const state = r.state();
  assert.deepEqual([state, ...state.tickets].flatMap((o) => Object.keys(o)).filter((key) => ['claims', 'reserved', 'claim', 'elsewhere', 'openPart', 'owner'].includes(key)), []);
  assert.doesNotMatch(JSON.stringify(state), /reportedBy/);
});
