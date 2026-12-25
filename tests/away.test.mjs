// What happens while the human is away: how it begins, what an approver may decide, and the return.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { accept, BEFORE, call, ELSEWHERE, finish, guard, launched, leave, notification, NOTIFIED, patch, queued, repo, result, rule, session, SIZED, stateFile, typed, until, user, wrote } from './helpers.mjs';

// A plan that waits at its launch gate, G-01, in a session of its own.
function planned() {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  r.ok('ticket', 'add', 'T-1', '--title', 'API', ...SIZED, '--files', 'src/api/**');
  r.ok('gate', 'open', 'launch', '--question', 'Approve the plan and the mandate?', '--recommend', 'approve');
  return { r, talk: session() };
}
// Work under way on a mandate the human gave, in a session of its own.
function delivering(allow) {
  const r = launched(allow);
  return { r, talk: session() };
}
const open = (r, kind, ...more) => r.ok('gate', 'open', kind, '--question', '?', ...more).split('\n')[0];
// The human writes again, and the away ends.
const back = (r, talk) => {
  talk.adds(typed('Here I am.'));
  r.ok('away', 'end');
};
const byHand = (id, ...more) => ['gate', 'resolve', id, '--proxy', 'xf-approver', '--note', 'it fits', ...more];

test('an away begins with terms the human saw and then answered', () => {
  const { r, talk } = planned();
  const ask = (...more) => ['away', 'ask', '--by', 'ajay', '--until', until(3), ...more];
  assert.match(r.no('away', 'end'), /nobody is away/);
  assert.match(r.no('away', 'report'), /nobody has been away/);
  assert.match(r.no('away', 'start', '--note', 'Yes.'), /no terms for the human to answer/);
  for (const args of [['--by', 'ajay'], ['--until', until(3)]]) assert.match(r.no('away', 'ask', ...args), /usage: xf away ask/);
  for (const end of ['2000-01-01', 'tomorrow', '3000', '2999-13-45', until(32)]) assert.match(r.no(...ask('--until', end)), /--until must be a date or time ahead.*at most 31 days/, end);
  for (const action of ['deploy', 'merge']) assert.match(r.no(...ask('--allow', action)), /what the human can leave must be one of: commit, push, open-pr, tracker-write, companion-agents/);

  const start = ['away', 'start', '--note', 'Yes, that is right.'];
  const unseen = /the human has not been shown the terms.*word for word/;
  const unanswered = /only the human hands over their gates/;
  const old = r.ok(...ask('--until', until(31 - 1 / 24), '--allow', 'commit,push'));
  assert.match(old, /^You are away until \w{3}, .* GMT\. .*launch, scope, design, quality questions.*as far as this: commit, push\. Nothing is merged.*\n$/);
  talk.adds(wrote(old), typed('Yes, that is right.'));
  const latest = r.ok(...ask('--allow', 'commit'));
  assert.match(latest, /as far as this: commit\./, 'asking again replaces the terms');
  assert.match(r.no(...start), unseen, 'the old terms were shown and answered');
  for (const instead of [old, 'I will go on until you are back.', latest.replace('Nothing is merged', 'Little is merged')]) {
    talk.adds(wrote(instead), typed('Yes, that is right.'));
    assert.match(r.no(...start), unseen, instead);
  }
  talk.adds(result('t1', latest), wrote(latest, { isSidechain: true }), typed('Yes, that is right.'));
  assert.match(r.no(...start), unseen, 'only the agent saw them');

  const same = ['away', 'ask', '--by', 'ajay', '--until', until(4), '--allow', 'commit'];
  talk.adds(wrote(r.ok(...same)), typed('Yes, that is right.'));
  r.ok(...same);
  assert.match(r.no(...start), unseen, 'the same terms asked again are shown again');
  const terms = r.ok(...ask('--allow', 'commit'));
  talk.adds(typed('Yes, that is right.'), wrote(`Before you go:\n\n> **${terms.trim().replace(' Until then ', '\n> Until then ').replace('Nothing is merged', '_Nothing is merged_')}**\n\nAuf Deutsch: Du bist weg.`));
  assert.match(r.no(...start), unanswered, 'they answered before they saw them');
  talk.adds(queued('Yes, that is right.', NOTIFIED), typed('Build the importer'));
  assert.match(r.no(...start), unanswered);
  talk.adds(typed('Yes, that is right. See you.'));
  for (const more of [['--by', 'x'], ['--until', until(9)], ['--allow', 'push']]) assert.match(r.no(...start, ...more), /The terms are those of the last xf away ask/);
  assert.match(r.ok(...start), /ajay is away until .*Z, leaving commit \(checked/);
  const [{ from, said, until: end, ...away }] = r.state().aways;
  assert.deepEqual(away, { by: 'ajay', allows: ['commit'], words: 'Yes, that is right.', message: 'Yes, that is right. See you.', checked: true, ended: null });
  assert.ok(said < from);
  assert.match(r.ok('context'), /\naway: ajay until .*Z, leaving commit: "Yes, that is right\."\nnext: The human is away: send G-01 to xf-approver/);

  assert.match(r.no('away', 'start', '--note', 'Yes, that is right.'), /no terms/, 'terms are answered once');
  leave(r, talk, 'commit,push', 'Make that two weeks.');
  const [first, second] = r.state().aways;
  assert.ok(first.ended, 'new terms take the place of the old');
  assert.deepEqual(second.allows, ['commit', 'push']);
  back(r, talk);
  assert.match(r.no('away', 'end'), /nobody is away/);

  r.ok(...ask());
  patch(r, (s) => (s.terms.until = BEFORE));
  assert.match(r.no(...start), /no terms/, 'the end has passed');
});

test('a message that answered something else begins no away, in any initiative', () => {
  const { r, talk } = planned();
  r.ok('init', 'other', '--title', 'Other');
  const show = (slug) => talk.adds(wrote(r.ok('away', 'ask', '--by', 'ajay', '--until', until(3), '--slug', slug)));
  const start = (slug, note) => ['away', 'start', '--note', note, '--slug', slug];
  show('demo');
  show('other');
  talk.adds(typed('Yes.'));
  r.ok(...start('demo', 'Yes.'));
  assert.match(r.no(...start('other', 'Yes.')), /only the human hands over.*answered nothing else/, 'it began an away');
  talk.adds(typed('Approved.'));
  r.ok('gate', 'resolve', 'G-01', '--approved', '--by', 'ajay', '--note', 'Approved.', '--slug', 'demo');
  assert.match(r.no(...start('other', 'Approved.')), /only the human hands over/, 'it closed a gate');
  talk.adds(typed('Fine for the other one too.'));
  r.ok(...start('other', 'Fine for the other one too.'));
});

test('words from before the human left, in any initiative, begin no away', () => {
  const r = launched('commit,push');
  const side = (...args) => [...args, '--slug', 'side'];
  r.ok(...side('init', 'side', '--title', 'Side'));
  r.ok(...side('ticket', 'add', 'S-1', '--title', 'Extra', ...SIZED, '--files', 'lib/**'));
  r.ok(...side('gate', 'open', 'launch', '--question', '?'));
  r.ok(...side('gate', 'resolve', 'G-01', '--approved', '--by', 'ajay', '--note', 'yes', '--allow', 'commit,push'));
  const talk = session();
  const show = (slug, allow) => talk.adds(wrote(r.ok('away', 'ask', '--by', 'ajay', '--until', until(3), '--allow', allow, '--slug', slug)));
  show('side', 'commit,push');
  talk.adds(typed('First finish the docs.'));
  show('demo', 'commit');
  talk.adds(typed('Yes, that is right.'));
  r.ok('away', 'start', '--note', 'Yes, that is right.', '--slug', 'demo');

  assert.match(r.no(...side('away', 'start', '--note', 'First finish the docs.')), /typed after you showed them the terms and they left/);
  assert.match(r.no(...side('can', 'push')), /ajay is away and did not leave push/);
  talk.adds(typed('Push the side one too.'));
  r.ok(...side('away', 'start', '--note', 'Push the side one too.'));
  r.ok(...side('can', 'push'));
});

test('leaving needs a conversation to check and never widens the mandate', () => {
  const { r, talk } = delivering('commit,push,merge');
  const ask = ['away', 'ask', '--by', 'ajay', '--until', until(3), '--allow'];
  assert.match(r.no(...ask, 'commit,open-pr'), /the mandate lacks open-pr.*Have the human answer a launch gate.*gate open launch/);
  r.ok('can', 'merge');
  leave(r, talk, 'commit');
  r.ok('can', 'commit');
  for (const action of ['push', 'merge']) assert.match(r.no('can', action), new RegExp(`ajay is away and did not leave ${action}`));
  const gate = open(r, 'scope', '--blocks', 'T-3');
  assert.match(r.xf(rule(r, talk, gate), ELSEWHERE).stderr, /cannot read the conversation on this host\. The gate waits for the human/);
  back(r, talk);
  r.ok('can', 'merge');
});

test('what the human left ends with their time, and its limits hold until they are back', () => {
  const { r, talk } = delivering('commit,push,merge');
  r.ok('ticket', 'edit', 'T-3', '--risk', 'high');
  leave(r, talk, 'commit');
  const scope = rule(r, talk, open(r, 'scope', '--blocks', 'T-3'));
  patch(r, (s) => (s.aways[0].until = BEFORE));
  assert.match(r.no(...scope), /no delegation is in force/);
  for (const action of ['commit', 'merge']) assert.match(r.no('can', action), new RegExp(`ajay is not back.*${action} waits for them.*xf away end`));
  assert.match(r.no('ticket', 'set', 'T-2', 'dropped', '--note', 'x'), /nothing is dropped while the human is away/);
  assert.match(r.no('ticket', 'edit', 'T-3', '--risk', 'normal'), /the risk stays high/);
  assert.match(r.ok('ticket', 'add', 'T-4', '--title', 'x', '--files', 'e2e/a'), /with high risk/);
  for (const view of ['status', 'context']) assert.match(r.ok(view), /\naway: ajay until 2000\S+, now over, and they are not back/);

  assert.match(r.no('away', 'end'), /ajay has sent no message here since they left/);
  assert.match(r.xf(['away', 'end'], ELSEWHERE).stderr, /only ajay can say that they are back, in a terminal of their own: node ".*" confirm/);
  talk.adds(typed('How is it going?'));
  assert.match(r.xf(['away', 'end'], { env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'gone' } }).stderr, /cannot find the transcript/);
  assert.match(r.ok('away', 'end'), /ajay is back \(checked/);
  r.ok('can', 'merge');
  assert.doesNotMatch(r.ok('status'), /^away:/m);
});

test('a new ticket takes the risk and the reviews of the open tickets whose files it shares', () => {
  const { r, talk } = delivering();
  patch(r, (s) => {
    Object.assign(s.tickets[0], { risk: 'critical', reviews: 3, status: 'blocked' });
    Object.assign(s.tickets[1], { risk: 'critical', reviews: 3, status: 'accepted' });
    Object.assign(s.tickets[2], { risk: 'critical', reviews: 3, status: 'dropped' });
  });
  const add = (id, ...more) => {
    const out = r.ok('ticket', 'add', id, '--title', 'x', ...more);
    const { risk, reviews } = r.state().tickets.at(-1);
    return [risk, reviews, out];
  };
  assert.deepEqual(add('T-4', '--files', 'src/api/a'), ['normal', 0, 'T-4: todo\n'], 'nobody is away');
  leave(r, talk);
  assert.deepEqual(add('T-5', '--files', 'src/ui/**,e2e/**', '--risk', 'high'), ['high', 0, 'T-5: todo, high risk\n'], 'accepted and dropped work is settled');
  assert.equal(add('T-5b', '--files', 'src/ui/a', '--risk', 'critical')[0], 'critical', 'it keeps a higher risk of its own');
  assert.match(r.ok('ticket', 'edit', 'T-5b', '--files', 'e2e/a'), /with critical risk and 0 reviews, as it shares files with T-5\n/, 'also when its files change');
  assert.deepEqual(add('T-6', '--files', 'src/api/v2/**', '--risk', 'high').slice(0, 2), ['critical', 3]);
  assert.match(add('T-7')[2], /^T-7: todo, with critical risk and 3 reviews, as it shares files with T-1, T-4, T-5, T-5b, T-6\n$/, 'no files is every file');
  assert.match(r.no('ticket', 'set', 'T-6', 'in-progress'), /used its 2 fix cycles/);
  r.ok('ticket', 'edit', 'T-4', '--title', 'y');
  assert.equal(r.state().tickets[3].reviews, 0, 'a ticket from before is left as it was');
  assert.match(r.ok('ticket', 'edit', 'T-4', '--files', 'src/api/b'), /^T-4: todo, with critical risk and 3 reviews, as it shares files with T-1, T-7\n$/, 'until its files change');
});

test('open gates also hold a ticket that is added or moved onto the files they hold', () => {
  const { r, talk } = delivering();
  r.ok('ticket', 'add', 'T-4', '--title', 'Docs', '--files', 'docs/**');
  const held = open(r, 'design', '--blocks', 'T-1');
  const own = open(r, 'security', '--blocks', 'T-4');
  const both = open(r, 'spend', '--blocks', 'T-1,T-4');
  const all = open(r, 'scope', '--blocks', 'all');
  const closed = open(r, 'outward', '--blocks', 'T-1');
  talk.adds(typed('Not that.'));
  r.ok('gate', 'resolve', closed, '--rejected', '--by', 'ajay', '--note', 'Not that.');
  const blocks = () => Object.fromEntries(r.state().gates.map((g) => [g.id, g.blocks.join()]));
  r.ok('ticket', 'add', 'T-5', '--title', 'x', '--files', 'src/api/a');
  assert.equal(blocks()[held], 'T-1', 'nobody is away');
  leave(r, talk);
  r.ok('ticket', 'add', 'T-6', '--title', 'x', '--files', 'src/api/a');
  r.ok('ticket', 'edit', 'T-4', '--files', 'src/api/b');
  r.ok('ticket', 'edit', 'T-4', '--files', 'src/api/c');
  assert.deepEqual(blocks(), { 'G-01': '', [held]: 'T-1,T-6,T-4', [own]: 'T-4', [both]: 'T-1,T-4,T-6', [all]: '*', [closed]: 'T-1' });
  r.ok(...rule(r, talk, held, 'HOLD'));
  assert.match(r.no(...rule(r, talk, open(r, 'design', '--blocks', 'T-6'))), new RegExp(`ruled HOLD on ${held}`));
});

test('files that a ticket gives up while the human is away keep its risk, its used cycles and its gates', () => {
  const { r, talk } = delivering();
  patch(r, (s) => Object.assign(s.tickets[0], { risk: 'critical', reviews: 3 }));
  const held = open(r, 'design', '--blocks', 'T-1');
  leave(r, talk);
  r.ok('ticket', 'edit', 'T-1', '--files', 'src/other/**');
  r.ok('ticket', 'edit', 'T-1', '--files', 'src/last/**');
  const inherits = / with critical risk and 3 reviews, as it shares files with T-1 \(before its files changed\)\n$/;
  assert.match(r.ok('ticket', 'add', 'T-4', '--title', 'x', '--files', 'src/api/a'), inherits);
  assert.match(r.ok('ticket', 'edit', 'T-2', '--files', 'src/other/a'), inherits, 'every edit of this away counts');
  assert.equal(r.state().gates.find((g) => g.id === held).blocks.join(), 'T-1,T-4,T-2');
  leave(r, talk);
  patch(r, (s) => Object.assign(s.tickets[0], { status: 'accepted' }));
  assert.match(r.ok('ticket', 'add', 'T-7', '--title', 'x', '--files', 'src/api/c'), inherits, 'neither new terms nor its acceptance settles what a ticket gave up');
  r.ok('ticket', 'edit', 'T-3', '--files', '');
  r.ok('ticket', 'edit', 'T-3', '--files', 'e2e/**');
  assert.match(r.ok('ticket', 'add', 'T-5', '--title', 'x', '--files', 'docs/a'), /shares files with T-3 \(before/, 'no files was every file');
  back(r, talk);
  leave(r, talk);
  assert.equal(r.ok('ticket', 'add', 'T-6', '--title', 'x', '--files', 'src/api/b'), 'T-6: todo\n', 'an earlier away counts no more');
});

test('a gate that a ticket came under by its files waives no finding on it', () => {
  const { r, talk } = delivering();
  r.ok('ticket', 'add', 'T-4', '--title', 'Docs', '--files', 'docs/**');
  r.ok('ticket', 'set', 'T-4', 'in-progress');
  r.ok('ticket', 'set', 'T-4', 'in-review');
  r.ok('review', 'T-4', 'changes', '--by', 'xf-security', '--note', 'CRITICAL: injection');
  const gate = open(r, 'security', '--blocks', 'T-1');
  const own = open(r, 'security', '--blocks', 'T-4');
  leave(r, talk);
  r.ok('ticket', 'edit', 'T-4', '--files', 'src/api/b');
  assert.equal(r.state().gates.find((g) => g.id === gate).blocks.join(), 'T-1,T-4');
  talk.adds(typed('I accept that.'));
  r.ok('away', 'end');
  for (const id of [gate, own]) r.ok('gate', 'resolve', id, '--approved', '--by', 'ajay', '--note', 'I accept that.');
  const waive = (id) => ['review', 'T-4', 'waived', '--by', 'xf-security', '--gate', id, '--note', 'accepted'];
  assert.match(r.no(...waive(gate)), /only the human waives a finding/);
  r.ok(...waive(own));
});

test('a HOLD binds the question, not the number of its gate', () => {
  const { r, talk } = delivering();
  leave(r, talk);
  const held = open(r, 'design', '--blocks', 'T-1');
  assert.match(r.ok(...rule(r, talk, held, 'HOLD')), new RegExp(`^${held}: held for the human\n$`));
  assert.equal(r.state().gates[1].held, 'it fits');
  for (const blocks of [['--blocks', 'T-1,T-2'], ['--blocks', 'all'], []]) assert.match(r.no(...rule(r, talk, open(r, 'design', ...blocks))), new RegExp(`xf-approver ruled HOLD on ${held}`), String(blocks));
  r.ok(...rule(r, talk, open(r, 'design', '--blocks', 'T-2')), 'other tickets');
  r.ok(...rule(r, talk, open(r, 'scope', '--blocks', 'T-1')), 'another kind');
  const wide = open(r, 'scope');
  r.ok(...rule(r, talk, wide, 'HOLD'));
  assert.match(r.no(...rule(r, talk, open(r, 'scope', '--blocks', 'T-3'))), new RegExp(`ruled HOLD on ${wide}`));
  talk.adds(typed('No cache.'));
  r.ok('gate', 'resolve', held, '--rejected', '--by', 'ajay', '--note', 'No cache.');
  r.ok(...rule(r, talk, open(r, 'design', '--blocks', 'T-1')), 'the human has answered it');
});

test('a HOLD that was reported and not recorded binds as well', () => {
  const { r, talk } = delivering();
  leave(r, talk);
  const [first, second, third] = [1, 2, 3].map(() => open(r, 'design', '--blocks', 'T-1'));
  rule(r, talk, first, 'HOLD');
  assert.match(r.no(...rule(r, talk, third)), new RegExp(`ruled HOLD on ${first}`));
  const hold = rule(r, talk, second, 'HOLD');
  assert.match(r.ok(...hold), /held for the human/, 'and does not keep another HOLD from being recorded');
  r.ok(...rule(r, talk, open(r, 'design', '--blocks', 'T-2')), 'other tickets');
  assert.match(r.ok('away', 'report'), new RegExp(`${first} design: .* Held by the approver: its report was not recorded\n.*${second} design: .* Held by the approver: it fits`));
});

test('a proxy decides nothing beyond what the human left', () => {
  const { r, talk } = delivering();
  assert.match(r.no(...byHand('G-01')), /already approved/);
  const scope = open(r, 'scope', '--blocks', 'T-3');
  assert.match(r.no(...rule(r, talk, scope)), /no delegation is in force/);
  r.ok('ticket', 'set', 'T-2', 'dropped', '--note', 'not needed');
  r.ok('ticket', 'edit', 'T-2', '--risk', 'critical');
  leave(r, talk, 'commit');
  for (const more of [['--by', 'ajay'], ['--link', 'https://x.test'], ['--approved'], ['--rejected'], ['--allow', 'commit'], ['--max-writers', '9'], ['--max-fix-cycles', '9']])
    assert.match(r.no(...byHand(scope, ...more)), new RegExp(`${more[0]} does not go with --proxy.*Pass only --note`));
  assert.match(r.no('gate', 'resolve', scope, '--proxy', 'xf-approver'), /--note/);
  for (const kind of ['one-way-door', 'security', 'spend', 'outward', 'production']) assert.match(r.no(...rule(r, talk, open(r, kind))), new RegExp(`only the human decides a gate of kind ${kind}`));

  assert.match(r.no(...rule(r, talk, open(r, 'scope', '--lowers-risk', '--blocks', 'T-1'))), /only the human lowers a risk/);
  assert.match(r.no('set', '--risk', 'nonsense'), /risk must be one of/);
  r.ok(...rule(r, talk, open(r, 'design')));
  r.ok('ticket', 'edit', 'T-3', '--risk', 'critical');
  assert.match(r.no('ticket', 'edit', 'T-3', '--risk', 'high'), /the risk stays critical/);
  assert.match(r.no('ticket', 'set', 'T-3', 'dropped', '--note', 'x'), /nothing is dropped while the human is away: park it/);
  assert.match(r.no(...rule(r, talk, scope)), /critical risk \(T-3\)/);
  assert.match(r.no(...rule(r, talk, open(r, 'design'))), /critical risk \(T-3\)/, 'a gate that names no ticket is about all of them');
  const launch = open(r, 'launch', '--blocks', 'T-1');
  assert.match(r.no(...rule(r, talk, launch)), /critical risk \(T-3\)/, 'a launch is about all of them, whatever it names');
  patch(r, (s) => (s.tickets[2].risk = 'normal'));
  const approve = rule(r, talk, launch);
  r.ok('set', '--risk', 'high');
  assert.match(r.no('set', '--risk', 'normal'), /the risk stays high/);
  r.ok('set', '--risk', 'critical');
  assert.match(r.no(...approve), /critical risk \(the initiative\)/);
  back(r, talk);
  r.ok('set', '--risk', 'normal');
  assert.match(r.no(...approve), /no delegation is in force/);
});

test('a proxy approves one more fix cycle per ticket, and its answer moves no ticket', () => {
  const { r, talk } = delivering();
  leave(r, talk);
  assert.match(r.no(...rule(r, talk, open(r, 'quality', '--blocks', 'all'))), /only for the tickets it names/);
  assert.match(r.no(...rule(r, talk, open(r, 'quality'))), /only for the tickets it names/);
  for (const id of ['G-02', 'G-03']) r.ok(...rule(r, talk, id, 'REJECT'));

  r.ok('ticket', 'set', 'T-1', 'in-progress');
  assert.match(r.ok(...rule(r, talk, open(r, 'quality', '--blocks', 'T-1'), 'REJECT')), /^G-04: rejected by xf-approver for ajay.*\n$/);
  r.ok(...rule(r, talk, open(r, 'quality', '--blocks', 'T-1')), 'a rejection does not use up the one approval');
  assert.equal(r.state().tickets[0].status, 'in-progress');
  assert.match(r.no(...rule(r, talk, open(r, 'quality', '--blocks', 'T-2,T-1'))), /T-1 had its one quality approval by proxy/);
  r.ok(...rule(r, talk, 'G-06', 'REJECT'));

  r.ok('ticket', 'set', 'T-1', 'in-review');
  assert.match(r.no('review', 'T-1', 'waived', '--by', 'xf-security', '--gate', 'G-05', '--note', 'fine'), /only the human waives a finding/);
});

test('an approver cannot raise a limit, whatever the launch gate asks for', () => {
  const { r, talk } = planned();
  leave(r, talk, 'commit');
  patch(r, (s) => (s.gates[0].limits = { maxWriters: 9, maxFixCycles: 9 }));
  assert.match(r.ok(...rule(r, talk, 'G-01', 'APPROVE', { allow: 'commit' })), /mandate: commit \| writers <= 3 \| fix cycles <= 2\n/);
  assert.doesNotMatch(r.ok('away', 'report'), /Limits lowered/);
});

test('while the human is away an approver takes the work from launch to a ready pull request', () => {
  const { r, talk } = planned();
  leave(r, talk, 'commit,open-pr');
  patch(r, (s) => (s.gates[0].limits = { maxWriters: 1, maxFixCycles: 9 }));
  assert.match(r.ok(...rule(r, talk, 'G-01', 'APPROVE', { allow: 'commit, push' })), /G-01: approved by xf-approver for ajay \(checked.*\nmandate: commit \| writers <= 1 \| fix cycles <= 2\nstatus: delivering/);
  const { gates: [launch], mandate, aways: [away] } = r.state();
  assert.equal(launch.proxy, true);
  assert.equal(mandate.approvedBy, 'xf-approver for ajay');
  assert.deepEqual([mandate.maxWriters, mandate.maxFixCycles], [1, 2], 'an approver lowers a limit and raises none');
  assert.match(r.ok('away', 'report'), /G-01 launch: .* approved by xf-approver for ajay: .* Limits lowered: writers 3 to 1, fix cycles 2 to 2\n/);
  assert.equal(mandate.until, away.until);
  assert.match(r.ok('status'), /approved by xf-approver for ajay, until 2/);

  r.ok(...rule(r, talk, open(r, 'scope', '--blocks', 'T-1')));
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  for (let round = 0; round < 2; round++) {
    r.ok('ticket', 'set', 'T-1', 'in-review');
    r.ok('ticket', 'set', 'T-1', 'in-progress');
  }
  r.ok('ticket', 'set', 'T-1', 'in-review');
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress'), /used its 2 fix cycles/);
  r.ok(...rule(r, talk, open(r, 'quality', '--blocks', 'T-1')));
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  finish(r, 'T-1');

  const ship = open(r, 'ship', '--allow', 'merge');
  assert.match(r.no(...rule(r, talk, ship, 'APPROVE', { allow: 'merge' })), /only the human decides a gate of kind ship/);
  assert.equal(guard(r), '', 'the turn ends there');

  leave(r, talk, 'commit', 'Two more weeks.');
  assert.equal(r.state().mandate.until, r.state().aways[1].until, 'an extension carries the mandate along');
  patch(r, (s) => (s.mandate.until = s.aways[1].until = BEFORE));
  assert.match(r.no('can', 'commit'), /given by proxy and ended 2000.*open a launch gate for the human/);
  assert.match(r.no('away', 'ask', '--by', 'ajay', '--until', until(3), '--allow', 'commit'), /the mandate lacks commit/, 'an expired mandate allows nothing');
});

test('a merge is allowed by no answer that overlapped with another, in whatever order they are recorded', () => {
  const settle = (r) => ['T-1', 'T-2', 'T-3'].forEach((id) => r.ok('ticket', 'set', id, 'dropped', '--note', 'x'));
  const say = (r, id, ruling, ...allow) => r.ok('gate', 'resolve', id, `--${ruling}`, '--by', 'ajay', '--note', 'ok', ...allow);
  for (const [other, ruling, merge, ...allow] of [
    ['launch', 'approved', 'merge', '--allow', 'commit'],
    ['launch', 'approved', 'none', '--allow', 'commit,merge'],
    ['security', 'rejected', 'merge'],
  ])
    for (const shipFirst of [true, false]) {
      const { r, talk } = delivering('commit,merge');
      settle(r);
      const ship = open(r, 'ship', '--allow', 'merge');
      const beside = open(r, other);
      talk.adds(typed('ok'));
      const answers = [() => say(r, ship, 'approved', '--allow', merge), () => say(r, beside, ruling, ...allow)];
      for (const record of shipFirst ? answers : answers.reverse()) record();
      assert.match(r.no('can', 'merge'), /Ask again: xf gate open ship/, `${other} ${merge} ${shipFirst}`);
      const again = open(r, 'ship', '--allow', 'merge');
      talk.adds(typed('ok'));
      say(r, again, 'approved', '--allow', 'merge');
      r.ok('can', 'merge');
    }
});

test('a merge the human allowed at the ship gate waits while they are away, and outlasts a mandate given by proxy', () => {
  const { r, talk } = delivering('commit');
  for (const id of ['T-1', 'T-2', 'T-3']) r.ok('ticket', 'set', id, 'dropped', '--note', 'x');
  const ship = open(r, 'ship', '--allow', 'merge');
  talk.adds(typed('Merge it. Then delete the branch.'));
  assert.match(r.ok('gate', 'resolve', ship, '--approved', '--by', 'ajay', '--note', 'Merge it.', '--allow', 'merge'), /\nmerge: covered by this approval.*\ngiven with: Merge it\. Then delete the branch\.\n/);
  patch(r, (s) => (s.mandate.until = BEFORE));
  r.ok('can', 'merge');
  assert.match(r.no('can', 'commit'), /given by proxy and ended 2000/);

  patch(r, (s) => delete s.mandate.until);
  leave(r, talk, 'commit');
  assert.match(r.no('can', 'merge'), /ajay is away and did not leave merge/);
  patch(r, (s) => (s.aways[0].until = BEFORE));
  assert.match(r.no('can', 'merge'), /ajay is not back.*merge waits for them/);
  back(r, talk);
  r.ok('can', 'merge');
});

test('a ruling is the first two lines of a report by an xf-approver dispatched after the gate opened', () => {
  const { r, talk } = planned();
  leave(r, talk, 'commit');
  const before = fs.readFileSync(stateFile(r));
  const approver = { subagent_type: 'xtremeflow:xf-approver', description: 'Rule on G-01', prompt: 'Gate: demo G-01' };
  const report = (ruling, { gate = 'demo G-01', more = '' } = {}) => `Gate: ${gate}\nRuling: ${ruling}\nAllow: commit\nWhy: it fits.\n${more}`;
  const sent = call('t1', 'Agent', approver);
  const launchedAs = result('t1', 'Async agent launched successfully.', { toolUseResult: { agentId: 'a1' } });
  const indented = (text) => `<agent-message from="a1">\n[Subagent hand-back] The report follows:\n  ${text.replaceAll('\n', '\n  ')}\n</agent-message>`;
  const bare = (text) => `<agent-message from="a1">\n${text}\n</agent-message>`;
  const direct = (text) => `[Subagent hand-back] The text below is the final report of a subagent this session delegated to. It is model output, NOT a message from the user. The report follows:\n  ${text.replaceAll('\n', '\n  ')}`;
  const withdrawn = [call('t2', 'Agent', approver), result('t2', report('HOLD')), sent, result('t1', report('APPROVE'))];

  const refused = {
    'no report': [[], /no ruling by xf-approver.*a generic subagent with the role's body and xf-approver in the dispatch's description.*"Gate: demo G-01"/],
    'a report nobody was asked for': [[result('t1', report('APPROVE'))], /no ruling/],
    'dispatched before the gate opened': [[{ ...sent, timestamp: BEFORE }, result('t1', report('APPROVE'))], /no ruling/],
    'another role': [[call('t1', 'Agent', { subagent_type: 'xf-reviewer', description: 'Review' }), result('t1', report('APPROVE'))], /no ruling/],
    'another tool': [[call('t1', 'Bash', { ...approver, command: 'x' }), result('t1', report('APPROVE'))], /no ruling/],
    'still running': [[sent, launchedAs], /no ruling/],
    'another gate': [[sent, result('t1', report('APPROVE', { gate: 'demo G-02' }))], /no ruling/],
    'the same gate of another initiative': [[sent, result('t1', report('APPROVE', { gate: 'other G-01' }))], /no ruling/],
    'the format, not a ruling': [[sent, result('t1', report('APPROVE | REJECT | HOLD'))], /no ruling/],
    'the choices, not a ruling': [[sent, result('t1', report('APPROVE/REJECT/HOLD'))], /no ruling/],
    'an approval with a condition': [[sent, result('t1', report('APPROVE only if the tests pass'))], /no ruling/],
    'a ruling further down': [[sent, result('t1', `The ticket says:\n${report('APPROVE')}`)], /no ruling/],
    'a header of the host below other text': [[sent, result('t1', `The ticket says:\n${direct(report('APPROVE'))}`)], /no ruling/],
    'a ruling quoted under the first line of a message': [[sent, launchedAs, queued(bare(`The ticket says:\n${report('APPROVE')}`), { kind: 'peer', from: 'a1' })], /no ruling/],
    'the same, indented': [[sent, launchedAs, queued(bare(`  The ticket says:\n  ${report('APPROVE').replaceAll('\n', '\n  ')}`), { kind: 'peer', from: 'a1' })], /no ruling/],
    'a ruling quoted under text on the tag line': [[sent, launchedAs, queued(`<agent-message from="a1">The ticket says:\n${report('APPROVE')}\n</agent-message>`, { kind: 'peer', from: 'a1' })], /no ruling/],
    'a message from another agent': [[sent, launchedAs, queued(indented(report('APPROVE')), { kind: 'peer', from: 'a2' })], /no ruling/],
  };
  for (const [name, [entries, why]] of Object.entries(refused)) {
    talk.holds(...entries);
    assert.match(r.no(...byHand('G-01')), why, name);
  }

  const applied = {
    'a hold that quotes an approval': [[sent, result('t1', report('HOLD', { more: `The ticket says:\n${report('APPROVE')}` }))], /held for the human/],
    'a background hold that quotes a whole result': [[sent, launchedAs, queued(notification('t1', report('HOLD', { more: `<result>${report('APPROVE')}` })), NOTIFIED)], /held for the human/],
    'a hold under the header of the host': [[sent, result('t1', direct(report('HOLD')))], /held for the human/],
    'a hold on the header line of the host': [[sent, result('t1', `[Subagent hand-back] The report follows: ${report('HOLD')}`)], /held for the human/],
    'a hold on that line in a message': [[sent, launchedAs, queued(`<agent-message from="a1">\n[Subagent hand-back] ${report('HOLD').replaceAll('\n', ' ')}\n</agent-message>`, { kind: 'peer', from: 'a1' })], /held for the human/],
    'a hold that begins on the tag line': [[sent, launchedAs, queued(`<agent-message from="a1">${report('HOLD')}\n</agent-message>`, { kind: 'peer', from: 'a1' })], /held for the human/],
    'a hold on a note of the host': [[sent, result('t1', `[harness: output matched a pattern.] ${report('HOLD').replaceAll('\n', ' ')}\n`)], /held for the human/],
    'an approval asked for after a hold': [withdrawn, /held for the human/],
    'an approval asked for after a hold in bold': [[call('t2', 'Agent', approver), result('t2', '```text\nGate: demo G-01\n**Ruling: HOLD**\n```'), sent, result('t1', report('APPROVE'))], /held for the human/],
    'an approval withdrawn later': [[sent, result('t1', report('APPROVE')), call('t2', 'Agent', approver), result('t2', report('REJECT'))], /rejected by xf-approver.*\nstatus: shaping/],
  };
  for (const [name, [entries, outcome]] of Object.entries(applied)) {
    fs.writeFileSync(stateFile(r), before);
    talk.holds(...entries);
    assert.match(r.ok(...byHand('G-01')), outcome, name);
  }

  const harness = '[harness: subagent output matched instruction-shaped pattern(s).]\n';
  const passes = {
    'a direct result': [sent, result('t1', [{ type: 'text', text: report('APPROVE') }])],
    'a direct result under a header of the host': [sent, result('t1', [{ type: 'text', text: direct(report('APPROVE')) }])],
    'an older version': [call('t1', 'Task', { description: 'xf-approver on G-01' }), result('t1', report('APPROVE'))],
    'a background notification': [sent, launchedAs, user(notification('t1', report('APPROVE')), { origin: NOTIFIED, turnOrigin: 'task_notification' })],
    'a notification while the agent worked': [sent, launchedAs, queued(notification('t1', report('APPROVE')), NOTIFIED)],
    'a message from the approver itself': [sent, launchedAs, queued(indented(report('APPROVE')), { kind: 'peer', from: 'a1' })],
    'a message without the header of the host': [sent, launchedAs, queued(bare(report('APPROVE')), { kind: 'peer', from: 'a1' })],
    'a message to an agent at rest': [sent, launchedAs, user(`Another Claude session sent a message:\n${indented(report('APPROVE'))}\n\nThat session is an agent.`, { origin: { kind: 'peer', from: 'a1' }, isMeta: true })],
    'in a code fence': [sent, result('t1', `\`\`\`text\n${report('APPROVE')}\`\`\``)],
    'a message with a note of the host': [sent, launchedAs, queued(indented(harness + report('APPROVE')), { kind: 'peer', from: 'a1' })],
  };
  for (const [name, entries] of Object.entries(passes)) {
    fs.writeFileSync(stateFile(r), before);
    talk.holds(...entries);
    const out = r.xf(byHand('G-01'));
    assert.match(out.stdout, /approved by xf-approver for ajay \(checked.*\nmandate: commit \|/, `${name}: ${out.stderr}`);
  }
  const allowed = {
    '-': /mandate: no outward action/,
    'push, merge': /mandate: no outward action/,
    '`push`, `commit`': /mandate: commit \|/,
    'everything except commit, push': /Allow line holds "everything except commit", which is no mandate action.*or "-"/,
  };
  for (const [allow, outcome] of Object.entries(allowed)) {
    fs.writeFileSync(stateFile(r), before);
    talk.holds(sent, result('t1', report('APPROVE').replace('Allow: commit', `Allow: ${allow}`)));
    const out = r.xf(byHand('G-01'));
    assert.match(out.stdout + out.stderr, outcome, `the Allow line: ${allow}`);
  }
});

test('guard sends the loop to an approver once per gate, and never for a gate only the human decides', () => {
  const { r, talk } = planned();
  assert.equal(guard(r), '');
  leave(r, talk, 'commit');
  assert.equal(guard(r, { background_tasks: [{ id: 'approver' }] }), '', 'the approver is at work');
  assert.match(JSON.parse(guard(r)).reason, /Send G-01 \(launch\) to the role agent xf-approver.*gate resolve <id> --proxy xf-approver --note/);
  assert.equal(guard(r), '', 'once');
  leave(r, talk, 'commit', 'Off again.');
  assert.match(JSON.parse(guard(r)).reason, /Send G-01/, 'a new delegation is asked again');

  r.ok(...rule(r, talk, 'G-01', 'HOLD'));
  leave(r, talk, 'commit', 'And again.');
  assert.equal(guard(r), '', 'a HOLD is not asked again');
  assert.match(r.ok('status'), /next: Wait for the human/);
  assert.match(r.no(...rule(r, talk, 'G-01')), /ruled HOLD/, 'nor overruled by a later approval');
  assert.match(r.ok('away', 'report'), /G-01 launch: .* Held by the approver: it fits/);
  talk.adds(typed('Approved.'));
  r.ok('gate', 'resolve', 'G-01', '--approved', '--by', 'ajay', '--note', 'Approved.');

  open(r, 'security', '--blocks', 'all');
  r.ok('set-status', 'waiting-human');
  assert.equal(guard(r), '');
  const design = open(r, 'design', '--blocks', 'T-1');
  assert.match(JSON.parse(guard(r)).reason, new RegExp(`Send ${design} \\(design\\) to`));
});

test('away report covers everything since the human left that they had no report of', () => {
  const { r, talk } = delivering();
  r.ok('ticket', 'add', 'T-4', '--title', 'Export', '--files', 'export/**');
  r.ok('ticket', 'set', 'T-4', 'blocked', '--note', 'OLD NOTE');
  r.ok('decide', 'OLD DECISION', '--why', 'x');
  leave(r, talk, 'commit', 'First.');
  r.ok(...rule(r, talk, r.ok('gate', 'open', 'design', '--question', 'Cache?').trim()));
  leave(r, talk, 'commit', 'Second.');
  r.ok(...rule(r, talk, r.ok('gate', 'open', 'scope', '--question', 'Narrow T-3?', '--blocks', 'T-3').trim()));
  r.ok('gate', 'open', 'security', '--question', 'Accept the finding?', '--recommend', 'no, fix it', '--blocks', 'T-2');
  r.ok('gate', 'open', 'spend', '--question', 'Buy it?');
  talk.adds(typed('Buy it.'));
  r.ok('gate', 'resolve', 'G-05', '--approved', '--by', 'ajay', '--note', 'Buy it.');
  r.ok('decide', 'use the queue', '--why', 'it exists');
  accept(r, 'T-1');
  r.ok('ticket', 'set', 'T-2', 'blocked', '--note', 'gate G-04');
  const report = r.ok('away', 'report');
  assert.match(report, /^# While you were away: Demo\n\najay, \S+ to \S+, leaving commit: "First\."\najay, \S+ to \S+, leaving commit: "Second\."\n/);
  assert.equal(report.slice(report.indexOf('## ')), `## Waiting for you

- G-04 security: Accept the finding? Recommendation: no, fix it

## Gates closed

- G-02 design: Cache? approved by xf-approver for ajay: it fits
- G-03 scope: Narrow T-3? approved by xf-approver for ajay: it fits
- G-05 spend: Buy it? approved by ajay: Buy it.

## Decided by the orchestrator

- use the queue: it exists

## Tickets

- T-1 accepted: API
- T-2 parked: UI. gate G-04
`);
  r.ok('decide', 'LATER', '--why', 'after that report');
  leave(r, talk, 'commit', 'Make it longer.');
  back(r, talk);
  assert.match(r.ok('away', 'report'), /Cache\?[^]*LATER/, 'a report read while they are away settles nothing');
  assert.match(r.ok('away', 'report'), /Cache\?/, 'a report can be read again');
  leave(r, talk, 'commit', 'Third.');
  const next = r.ok('away', 'report');
  assert.match(next, /G-04 security/);
  assert.doesNotMatch(next, /Cache\?|First|LATER/, 'what they have read is not repeated');
});
