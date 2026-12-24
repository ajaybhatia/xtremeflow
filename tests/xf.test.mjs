import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { accept, approve, finish, guard, launched, NODE, pass, patch, repo, SIZED, XF_RUN } from './helpers.mjs';

test('init creates a shaping initiative and ignores local-only files', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo', '--risk', 'high');
  assert.equal(r.state().status, 'shaping');
  assert.equal(r.state().risk, 'high');
  assert.equal(fs.readFileSync(path.join(r.dir, '.xtremeflow/.gitignore'), 'utf8'), '*\n');
  assert.match(r.ok('status'), /next: Shape the work, then open the launch gate/);
  assert.match(r.no('init', 'demo', '--title', 'Again'), /already exists/);
  assert.match(r.no('init', 'Bad Slug', '--title', 'x'), /lowercase/);
});

test('an option the usage does not show is refused, and so is one without its value', () => {
  const r = launched();
  assert.match(r.no('ticket', 'add', 'T-9', '--titel', 'typo'), /unknown option --titel/);
  assert.match(r.no('ticket', 'add', 'T-9', '--title'), /--title needs a value/);
  assert.match(r.ok('status', '--slug=demo'), /status: delivering/);
  assert.match(r.ok('--help'), /^xf <command>/);
  assert.match(r.no('constructor'), /unknown command/);
});

test('the plan must be a DAG of known tickets', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  r.ok('ticket', 'add', 'A', '--title', 'a');
  r.ok('ticket', 'add', 'B', '--title', 'b', '--deps', 'A');
  assert.match(r.no('ticket', 'edit', 'A', '--deps', 'B'), /cycle: A -> B -> A/);
  assert.match(r.no('ticket', 'add', 'C', '--title', 'c', '--type', 'magic'), /ticket type must be one of/);
  r.ok('ticket', 'edit', 'B', '--deps', 'A,GHOST');
  assert.match(r.no('check'), /B depends on unknown ticket GHOST/);
  assert.match(r.no('gate', 'open', 'launch', '--question', 'Go?'), /B depends on unknown ticket GHOST/);
});

test('delivery starts only after a human approves the launch gate', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  assert.match(r.no('gate', 'open', 'launch', '--question', 'Go?'), /the plan has no tickets yet/);
  r.ok('ticket', 'add', 'T-1', '--title', 'API', ...SIZED);
  assert.match(r.no('set-status', 'delivering'), /approved launch gate/);
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress'), /only while the initiative is delivering/);
  assert.match(r.no('gate', 'open', 'ship', '--question', 'Merge?'), /follows an approved launch gate/);

  assert.match(r.ok('gate', 'open', 'launch', '--question', 'Go?'), /^G-01\nstatus: waiting-human/);
  assert.match(r.no('gate', 'open', 'launch', '--question', 'Again?'), /a launch gate is already open/);
  assert.match(r.no('gate', 'resolve', 'G-01', '--approved'), /Only a human resolves a gate/);
  assert.match(r.no('gate', 'resolve', 'G-01', '--approved', '--by', 'maintainer', '--note', 'yes', '--allow', 'deploy'), /mandate action must be one of/);
  assert.match(r.no('gate', 'resolve', 'G-01', '--approved', '--by', 'maintainer'), /quote the human's answer/);
  assert.match(r.ok('gate', 'resolve', 'G-01', '--rejected', '--by', 'maintainer', '--note', 'split T-1'), /status: shaping/);

  r.ok('gate', 'open', 'launch', '--question', 'Go now?');
  const approved = r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'yes', '--allow', 'commit,tracker-write', '--max-writers', '2');
  assert.match(approved, /mandate: commit, tracker-write \| writers <= 2 \| fix cycles <= 2\nstatus: delivering/);
  assert.deepEqual(r.state().mandate.allows, ['commit', 'tracker-write']);
  assert.equal(r.state().mandate.maxWriters, 2);
  assert.equal(r.state().mandate.approvedBy, 'maintainer');
  r.ok('can', 'tracker-write');
  assert.match(r.no('can', 'push'), /does not allow push: raise an outward gate/);
  assert.match(r.ok('status'), /next: Run the deliver loop/);
});

test('a wait ends when the last open gate is resolved', () => {
  const r = launched();
  assert.equal(r.ok('gate', 'open', 'scope', '--question', 'Drop T-3?', '--blocks', 'T-3').trim(), 'G-02', 'a partial gate leaves the status alone');
  r.ok('gate', 'open', 'design', '--question', 'Cache or not?', '--blocks', 'T-1');
  assert.equal(r.state().status, 'delivering');
  r.ok('set-status', 'waiting-human');
  r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'yes');
  assert.equal(r.state().status, 'waiting-human', 'another gate is still open');
  r.ok('gate', 'resolve', 'G-03', '--rejected', '--by', 'maintainer', '--note', 'yes');
  assert.equal(r.state().status, 'delivering');
});

test('next schedules by dependencies, writer limit, file ownership and gates', () => {
  const r = launched();
  assert.deepEqual(JSON.parse(r.ok('next', '--json')).start, ['T-1']);
  assert.match(r.no('ticket', 'set', 'T-2', 'in-progress'), /T-2 waits for T-1/);
  accept(r, 'T-1');
  assert.deepEqual(JSON.parse(r.ok('next', '--json')).start, ['T-2', 'T-3']);

  r.ok('ticket', 'add', 'T-4', '--title', 'More UI', '--files', 'src/ui/forms/**');
  r.ok('ticket', 'add', 'T-5', '--title', 'No claim');
  const plan = JSON.parse(r.ok('next', '--json'));
  assert.deepEqual(plan.start, ['T-2', 'T-3']);
  assert.deepEqual(plan.wait, [{ id: 'T-4', why: 'shares files with T-2' }, { id: 'T-5', why: 'shares files with T-2' }], 'a ticket without a claim runs alone');
  r.ok('ticket', 'set', 'T-2', 'in-progress');
  assert.match(r.no('ticket', 'set', 'T-4', 'in-progress'), /one writer per file set/);
  r.ok('ticket', 'set', 'T-2', 'in-review');
  assert.match(r.no('ticket', 'set', 'T-4', 'in-progress'), /shares files with T-2, which is in-review/, 'a ticket under review still owns its files');
  r.ok('ticket', 'set', 'T-2', 'in-progress', '--note', 'a fix cycle re-enters past its own claim');

  r.ok('gate', 'open', 'scope', '--question', 'Drop the E2E journey?', '--blocks', 'T-3');
  assert.deepEqual(JSON.parse(r.ok('next', '--json')).wait.find((w) => w.id === 'T-3'), { id: 'T-3', why: 'held by gate G-02' });
  assert.match(r.no('ticket', 'set', 'T-3', 'in-progress'), /held by open gate G-02/);
});

test('one claim has many spellings, and a claim that leaves the repository is a claim on everything', () => {
  const r = launched();
  const waits = (files) => {
    patch(r, (s) => Object.assign(s.tickets[1], { deps: [], files: [files] }));
    return JSON.parse(r.ok('next', '--json')).wait.some(({ id, why }) => id === 'T-2' && why === 'shares files with T-1');
  };
  for (const files of ['./src/api/**', 'src//api/a', '././src/api', 'src/ui/../api/**', 'src\\api\\**', '.\\src\\api\\a', '.', './', './**', '..', '../other/**', 'src/../../x', '/src/ui/**', 'C:\\repo\\src\\ui', 'src/ui/*/../../api/a', 'src/ui/{../api}/a', 'SRC/Api/**', 'sr?/api/**', '{src}/api/**'])
    assert.ok(waits(files), files);
  for (const files of ['./src/ui/**', 'src/api/../ui/**', 'src\\ui\\**', '..src/api/**']) assert.ok(!waits(files), files);
  patch(r, (s) => Object.assign(s.tickets[0], { files: ['app/[id]/page.tsx'] }));
  assert.ok(waits('app/[id]/**'));
  assert.ok(!waits('app/about/**'), 'a bracket is part of an ordinary path');
});

test('the writer limit caps parallel work', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  for (const id of ['A', 'B', 'C']) r.ok('ticket', 'add', id, '--title', id, ...SIZED, '--files', `${id}/**`);
  r.ok('gate', 'open', 'launch', '--question', 'Go?');
  r.ok('gate', 'resolve', 'G-01', '--approved', '--by', 'maintainer', '--note', 'yes', '--max-writers', '2');
  assert.deepEqual(JSON.parse(r.ok('next', '--json')).start, ['A', 'B']);
  r.ok('ticket', 'set', 'A', 'in-progress');
  r.ok('ticket', 'set', 'B', 'in-progress');
  assert.match(r.no('ticket', 'set', 'C', 'in-progress'), /writer limit reached \(2\)/);
});

test('the writer limit is the reason only for what a higher one would start', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  for (const id of ['A', 'B', 'C']) r.ok('ticket', 'add', id, '--title', id, ...SIZED, '--files', `${id}/**`);
  for (const id of ['D', 'E', 'F']) r.ok('ticket', 'add', id, '--title', id, ...SIZED, '--files', 'shared/**');
  const { start, wait } = JSON.parse(r.ok('next', '--json'));
  assert.deepEqual(start, ['A', 'B', 'C']);
  assert.deepEqual(wait.map(({ id, why }) => [id, why]), [['D', 'writer limit reached'], ['E', 'shares files with D'], ['F', 'shares files with D']]);

  // Kim's agent does not know what is at the limit here, so E may start there and keeps its claim on F.
  r.ok('ticket', 'edit', 'E', '--owner', 'Kim', '--files', 'shared/**,more/**', '+', 'ticket', 'edit', 'F', '--files', 'more/**');
  for (const id of ['A', 'B', 'C', 'D', 'F']) r.ok('ticket', 'edit', id, '--owner', 'Sam');
  assert.equal(JSON.parse(r.ok('next', '--owner', 'Sam', '--json')).wait.find(({ id }) => id === 'F').why, 'shares files with E');
});

test('the limits a launch gate asks for hold once it is approved, unless the answer names others', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  r.ok('ticket', 'add', 'T-1', '--title', 'API', ...SIZED);
  const limits = () => [r.state().mandate.maxWriters, r.state().mandate.maxFixCycles];
  const open = (...more) => r.ok('gate', 'open', 'launch', '--question', 'Go?', ...more).match(/G-\d+/)[0];
  const answer = (id, ...more) => r.ok('gate', 'resolve', id, '--by', 'maintainer', '--note', 'x', ...more);

  assert.match(r.no('gate', 'open', 'scope', '--question', '?', '--max-writers', '5'), /--max-writers goes with a launch gate/);
  assert.match(r.no('gate', 'open', 'launch', '--question', '?', '--max-fix-cycles', '0'), /limits must be positive integers/);

  answer(open('--max-writers', '5'), '--rejected');
  assert.deepEqual(limits(), [3, 2], 'a rejection sets nothing');
  const asked = open('--max-writers', '5');
  assert.deepEqual(limits(), [3, 2], 'nor does asking');
  answer(asked, '--approved');
  assert.deepEqual(limits(), [5, 2]);
  answer(open('--max-writers', '6', '--max-fix-cycles', '4'), '--approved', '--max-writers', '2');
  assert.deepEqual(limits(), [2, 4], 'their number wins');
  answer(open(), '--approved');
  assert.deepEqual(limits(), [2, 4], 'a gate that names none keeps them');
});

test('a ticket is accepted only on passing checks and an approving review, both newer than its last change', () => {
  const r = launched();
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /cannot go from in-progress to accepted/);
  assert.match(r.no('review', 'T-1', 'approve', '--by', 'xf-reviewer', '--note', 'early'), /is in-progress: a verdict is recorded while the ticket is in review/);
  r.ok('ticket', 'set', 'T-1', 'in-review');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /no passing run since its work last started/);

  const failed = r.run('--ticket', 'T-1', '--label', 'unit', '--', NODE, '-e', 'console.log("boom"); process.exit(3)');
  assert.equal(failed.status, 3, 'xf-run exits with the exit code of the command');
  assert.match(failed.stderr, /boom[\s\S]*recorded "unit" for T-1: FAIL \(exit 3\)/, 'a failing check shows its tail');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /latest run of "unit" failed/);

  const passed = r.run('--ticket', 'T-1', '--label', 'unit', '--', NODE, '-e', 'console.log("noise")');
  assert.equal(passed.stdout + passed.stderr.replace(/^xf: recorded.*\n/, ''), '', 'a passing check prints only its record');
  assert.match(r.run('--ticket', 'T-1', '--label', 'unit', '--verbose', '--', NODE, '-e', 'console.log("noise")').stdout, /noise/);
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /no review since its work last started/);

  r.ok('review', 'T-1', 'changes', '--by', 'xf-reviewer', '--note', '1 blocking: unbounded retry');
  approve(r, 'T-1', 'xf-security');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /xf-reviewer asked for changes/, 'every reviewer must approve');

  r.ok('ticket', 'set', 'T-1', 'in-progress', '--note', 'bound the retry');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /no passing run since its work last started/, 'proof from before the fix is stale');
  pass(r, 'T-1');
  approve(r, 'T-1');
  r.ok('ticket', 'set', 'T-1', 'accepted');
  const [first] = r.state().tickets[0].evidence;
  assert.equal(first.exit, 3);
  assert.match(fs.readFileSync(path.join(r.dir, first.log), 'utf8'), /boom/);

  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress'), /is accepted: use `xf ticket reopen/);
  r.ok('ticket', 'reopen', 'T-1', '--note', 'integration broke');
  assert.equal(r.state().tickets[0].status, 'in-progress');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /no passing run since its work last started/);
  pass(r, 'T-1');
  approve(r, 'T-1');
  r.ok('ticket', 'set', 'T-1', 'accepted');
});

test('a high-risk build or ops ticket is accepted only with a passing verdict from QA, the reviewer and security', () => {
  const r = launched();
  const review = (verdict, by, ...more) => r.ok('review', 'T-1', verdict, '--by', by, '--note', 'n', ...more);
  const refused = (why) => assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), why);
  r.ok('ticket', 'edit', 'T-1', '--risk', 'high');
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  pass(r, 'T-1');
  refused(/high risk needs a passing verdict from xf-qa, xf-reviewer, xf-security/);
  review('approve', 'xf-reviewer, sonnet');
  review('approve', 'the xf-qa');
  for (const by of ['xf-qa-helper', 'xf-qa skipped', 'xf-qa/x', 'xf-qa.v2', 'xf-qa; x', 'xf-qa  (x)']) review('approve', by);
  refused(/verdict from xf-qa, xf-security/);
  review('approve', 'xtremeflow:xf-security');
  refused(/verdict from xf-qa[^,]/);
  review('approve', 'xf-qa (orchestrator, second pass)');
  review('approve', 'xf-security [1m]');
  review('changes', 'someone else');
  refused(/^xf: T-1 cannot be accepted: someone else asked for changes\n$/);
  review('approve', 'someone else');

  r.ok('ticket', 'set', 'T-1', 'in-progress');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  pass(r, 'T-1');
  review('approve', 'xf-reviewer');
  review('approve', 'xf-security');
  refused(/verdict from xf-qa[^,]/);
  review('changes', 'xf-qa');
  r.ok('gate', 'open', 'quality', '--question', 'Accept it without QA?', '--blocks', 'T-1');
  r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'skip QA');
  refused(/xf-qa asked for changes/);
  review('waived', 'xf-qa', '--gate', 'G-02');
  r.ok('ticket', 'set', 'T-1', 'accepted');

  r.ok('ticket', 'reopen', 'T-1', '--note', 'new code');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  const again = ['review', 'T-1', 'waived', '--by', 'xf-qa', '--gate', 'G-02', '--note', 'n'];
  assert.match(r.no(...again), /only the human waives a finding/, 'a finding of an earlier round, and its gate, are spent');
  review('changes', 'xf-qa');
  assert.match(r.no(...again), /only the human waives a finding/);
});

test('the high-risk verdicts are owed by build and ops tickets, and not by one accepted before', () => {
  for (const [type, risk, owed] of [['build', 'critical', true], ['ops', 'high', true], ['build', 'normal', false], ['e2e', 'high', false], ['security', 'critical', false]]) {
    const r = launched();
    r.ok('ticket', 'edit', 'T-1', '--risk', risk, '--type', type);
    r.ok('ticket', 'set', 'T-1', 'in-progress');
    r.ok('ticket', 'set', 'T-1', 'in-review');
    pass(r, 'T-1');
    approve(r, 'T-1');
    if (owed) assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /verdict from xf-qa, xf-security/, type);
    else r.ok('ticket', 'set', 'T-1', 'accepted');
    patch(r, (s) => Object.assign(s.tickets[0], { status: 'accepted' }));
    r.ok('check');
  }
});

// An initiative whose T-1 owes the high-risk verdicts, and what opens and answers a gate in it.
function owing(...more) {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo', ...more);
  r.ok('ticket', 'add', 'T-1', '--title', 'API', ...SIZED, '--risk', 'high', '--files', 'a');
  r.ok('ticket', 'add', 'T-2', '--title', 'UI', ...SIZED, '--risk', 'normal', '--files', 'b');
  const gate = (kind, end, ...options) => {
    const [id] = r.ok('gate', 'open', kind, '--question', '?', ...options).split('\n');
    r.ok('gate', 'resolve', id, `--${end}`, '--by', 'maintainer', '--note', 'ok');
    return id;
  };
  return { r, gate, edit: (...change) => ['ticket', 'edit', 'T-1', ...change], drop: ['ticket', 'set', 'T-1', 'dropped', '--note', 'split up'] };
}
// The marks that make an answered gate no answer of the human's about this ticket.
const NOT_THEIRS = [{ proxy: true }, { inherited: ['T-1'] }];
function marked(r, mark, then) {
  patch(r, (s) => Object.assign(s.gates.at(-1), mark));
  then();
  patch(r, (s) => Object.keys(mark).forEach((name) => delete s.gates.at(-1)[name]));
}

test('the plan is frozen while the launch gate asks about it', () => {
  const { r, edit, drop } = owing();
  r.ok('ticket', 'add', 'T-3', '--title', 'Old', '--files', 'c');
  r.ok('ticket', 'set', 'T-3', 'dropped', '--note', 'x');
  r.ok('gate', 'open', 'launch', '--question', 'Go?');
  const { tickets } = r.state();
  const changes = [edit('--risk', 'normal'), edit('--type', 'docs'), edit('--title', 'x'), edit('--deps', 'T-2'), edit('--files', ''), edit('--risk', 'critical', '--ref', '#1'), ['ticket', 'add', 'T-4', '--title', 'x'], drop, ['ticket', 'set', 'T-3', 'todo']];
  for (const change of changes) assert.match(r.no(...change), /G-01 asks the human about this plan/, change.join(' '));
  assert.deepEqual(r.state().tickets, tickets);
  r.ok(...edit('--ref', '#12', '--branch', 'b'));
  r.ok('gate', 'resolve', 'G-01', '--rejected', '--by', 'maintainer', '--note', 'no');
  r.ok(...edit('--risk', 'normal'));
});

test('after the launch, only a scope gate marked for it lowers a risk or ends the high-risk verdicts', () => {
  const { r, gate, edit } = owing();
  r.ok(...edit('--type', 'docs', '--risk', 'normal'));
  r.ok(...edit('--type', 'build', '--risk', 'high'));
  const refused = (why) => {
    const before = r.state().tickets;
    for (const change of [['--risk', 'normal'], ['--type', 'docs'], ['--type', 'e2e', '--risk', 'critical']])
      assert.match(r.no(...edit(...change)), /xf gate open scope --lowers-risk --blocks T-1/, `${why}: ${change}`);
    assert.deepEqual(r.state().tickets, before);
  };
  gate('scope', 'approved', '--lowers-risk', '--blocks', 'T-1');
  gate('launch', 'approved');
  refused('a gate from before the launch');
  r.ok(...edit('--type', 'ops', '--title', 'API v2'));
  r.ok(...edit('--type', 'build'));
  r.ok('ticket', 'edit', 'T-2', '--type', 'docs');
  r.ok('ticket', 'edit', 'T-2', '--risk', 'high');
  assert.match(r.no('ticket', 'edit', 'T-2', '--risk', 'normal'), /--blocks T-2/, 'of any ticket');
  r.ok(...edit('--risk', 'critical'));
  assert.match(r.no(...edit('--risk', 'high')), /--lowers-risk/, 'critical to high too');
  gate('scope', 'approved', '--blocks', 'T-1');
  gate('scope', 'approved', '--lowers-risk', '--blocks', 'T-2');
  gate('scope', 'rejected', '--lowers-risk', '--blocks', 'T-1');
  refused('gates that are not marked, about another ticket, or rejected');
  gate('scope', 'approved', '--lowers-risk', '--blocks', 'T-1');
  for (const mark of NOT_THEIRS) marked(r, mark, () => refused(JSON.stringify(mark)));
  r.ok(...edit('--risk', 'normal'));
  assert.equal(r.state().tickets[0].risk, 'normal');
  r.ok('set', '--risk', 'high');
  r.ok('ticket', 'add', 'T-3', '--title', 'Guide', '--type', 'docs');
  assert.deepEqual([r.state().tickets[2].type, r.state().tickets[2].risk], ['docs', 'high'], 'a new ticket is not a changed one');
});

test('a gate that lowers a risk names its tickets and says what approving it does', () => {
  const { r, gate } = owing();
  gate('launch', 'approved');
  const open = (kind, ...more) => ['gate', 'open', kind, '--question', 'Smaller now?', '--lowers-risk', ...more];
  for (const refused of [open('scope'), open('scope', '--blocks', 'all'), open('quality', '--blocks', 'T-1'), open('launch')])
    assert.match(r.no(...refused), /--lowers-risk goes with a scope gate that names its tickets/);
  const said = /Smaller now\? Approving this lets the agent lower the risk of T-1, or change its type, so that xf no longer asks for the QA, review and security verdicts/;
  assert.match(r.ok(...open('scope', '--blocks', 'T-1')), said);
  assert.match(r.state().gates.at(-1).question, said);
});

test('after the launch, a ticket that owes the high-risk verdicts is dropped only by an answer about it', () => {
  for (const [kind, end] of [['scope', 'approved'], ['scope', 'rejected'], ['quality', 'approved'], ['quality', 'rejected']]) {
    const { r, gate, drop } = owing();
    gate('scope', 'approved', '--blocks', 'T-1');
    gate('launch', 'approved');
    const refused = () => assert.match(r.no(...drop), /T-1 owes the high-risk verdicts.*xf gate open scope --blocks T-1/);
    refused();
    gate(kind, end, '--blocks', 'T-2');
    gate(kind, end, '--blocks', 'all');
    gate('design', end, '--blocks', 'T-1');
    refused();
    const [id] = r.ok('gate', 'open', kind, '--question', '?', '--blocks', 'T-1').split('\n');
    refused();
    r.ok('gate', 'resolve', id, `--${end}`, '--by', 'maintainer', '--note', 'ok');
    for (const mark of NOT_THEIRS) marked(r, mark, refused);
    r.ok(...drop);
    r.ok('ticket', 'set', 'T-2', 'dropped', '--note', 'normal risk is free');
    r.ok('ticket', 'edit', 'T-1', '--note', 'a later note');
    assert.match(r.ok('gate', 'open', 'ship', '--question', '?'), /^G-07\n[^]*Dropped at high risk:\n {2}T-1 API: split up; a later note\n/);
  }
  const { r, gate, drop } = owing();
  r.ok(...drop);
  r.ok('ticket', 'set', 'T-1', 'todo');
  gate('launch', 'approved');
  r.ok('set-status', 'cancelled', '--next', 'not needed');
});

test('a ticket added without a risk takes the one of the initiative', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo', '--risk', 'high');
  r.ok('ticket', 'add', 'T-1', '--title', 'a');
  r.ok('ticket', 'add', 'T-2', '--title', 'b', '--risk', 'normal');
  assert.deepEqual(r.state().tickets.map((t) => t.risk), ['high', 'normal']);
});

test('a docs ticket may be accepted on its review alone', () => {
  const r = launched();
  r.ok('ticket', 'add', 'D-1', '--title', 'Guide', '--type', 'docs', '--files', 'docs/**');
  r.ok('ticket', 'set', 'D-1', 'in-progress');
  r.ok('ticket', 'set', 'D-1', 'in-review');
  assert.match(r.no('ticket', 'set', 'D-1', 'accepted'), /no review since its work last started/);
  approve(r, 'D-1', 'orchestrator');
  r.ok('ticket', 'set', 'D-1', 'accepted');
});

test('a gate holds its ticket until the human answers, and only the human waives a finding', () => {
  const r = launched();
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  pass(r, 'T-1');
  approve(r, 'T-1');
  r.ok('review', 'T-1', 'changes', '--by', 'xf-security', '--note', 'HIGH: unpatched dependency');
  assert.match(r.no('review', 'T-1', 'waived', '--by', 'xf-security', '--note', 'fine'), /only the human waives a finding/);

  r.ok('gate', 'open', 'security', '--question', 'Accept the unpatched dependency until the vendor ships a fix?', '--blocks', 'T-1');
  assert.match(r.no('review', 'T-1', 'waived', '--by', 'xf-security', '--gate', 'G-02', '--note', 'not yet'), /only the human waives a finding/);
  r.ok('review', 'T-1', 'approve', '--by', 'xf-security', '--note', 'a later look');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /T-1 is held by open gate G-02/);
  r.ok('review', 'T-1', 'changes', '--by', 'xf-security', '--note', 'HIGH: unpatched dependency');

  r.ok('gate', 'resolve', 'G-02', '--rejected', '--by', 'maintainer', '--note', 'fix it');
  r.ok('gate', 'open', 'security', '--question', 'No fix exists. Accept it until 2027-01-31?', '--blocks', 'T-1');
  r.ok('gate', 'resolve', 'G-03', '--approved', '--by', 'maintainer', '--note', 'accepted until 2027-01-31');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /xf-security asked for changes/);
  r.ok('review', 'T-1', 'waived', '--by', 'xf-security', '--gate', 'G-03', '--note', 'accepted by maintainer until 2027-01-31');
  r.ok('ticket', 'set', 'T-1', 'accepted');
  assert.match(r.ok('evidence', 'show', '--ticket', 'T-1'), /- Review by xf-security: waived at gate G-03\. accepted by maintainer/);
});

test('a command that cannot start is recorded as a failed check', () => {
  const r = launched();
  const result = r.run('--ticket', 'T-1', '--', 'definitely-not-a-command-xf');
  // POSIX reports the missing program (127); Windows runs it through cmd.exe, which exits 1.
  assert.equal(result.status, process.platform === 'win32' ? 1 : 127);
  assert.equal(r.state().tickets[0].evidence[0].exit, result.status);
});

test('a check gets no stdin to wait on', () => {
  const r = launched();
  const result = r.run('--ticket', 'T-1', '--label', 'reads-stdin', '--', NODE, '-e', 'process.stdin.resume().on("end", () => process.exit(0))');
  assert.equal(result.status, 0, result.stderr);
});

test('an interrupted check is recorded as failed', { skip: process.platform === 'win32' }, async () => {
  const r = launched();
  const child = spawn(NODE, [XF_RUN, '--ticket', 'T-1', '--label', 'e2e', '--verbose', '--', NODE, '-e', 'console.log("up"); setInterval(() => {}, 1000)'], { cwd: r.dir });
  child.stdout.once('data', () => child.kill('SIGTERM'));
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 1);
  const [record] = r.state().tickets[0].evidence;
  assert.equal(record.exit, 1);
  assert.match(fs.readFileSync(path.join(r.dir, record.log), 'utf8'), /up/);
});

test('xf itself executes nothing: checks go through xf-run', () => {
  const r = launched();
  const marker = path.join(r.dir, 'executed');
  assert.match(r.no('run', '--ticket', 'T-1', '--', NODE, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`), /xf-run\.mjs/);
  assert.ok(!fs.existsSync(marker), 'the command did not run');
  assert.equal(r.state().tickets[0].evidence.length, 0);
});

test('evidence renders the current proof, and the whole history on request', () => {
  const r = launched();
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  pass(r, 'T-1', 'unit');
  r.ok('review', 'T-1', 'changes', '--by', 'xf-reviewer', '--note', '1 blocking: no timeout');
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  assert.equal(r.ok('evidence', 'show', '--ticket', 'T-1').trim(), '(no evidence yet)', 'a fix cycle makes earlier proof stale');

  r.ok('ticket', 'set', 'T-1', 'in-review');
  pass(r, 'T-1', 'unit');
  pass(r, 'T-1', 'lint');
  r.ok('review', 'T-1', 'approve', '--by', 'xf-reviewer', '--note', '0 blocking; 2 improvements applied');
  r.ok('evidence', 'add', '--ticket', 'T-1', '--link', 'https://example.test/issue/1#comment', '--label', 'ticket comment');
  const table = r.ok('evidence', 'show', '--ticket', 'T-1');
  assert.match(table, /\| Check \| Command \| Result \| Time \| Commit \|/);
  assert.equal(table.match(/\| unit \| .* \| pass \|/g).length, 1);
  assert.match(table, /- Review by xf-reviewer: approve\. 0 blocking; 2 improvements applied/);
  assert.doesNotMatch(table, /no timeout/);
  assert.match(table, /- ticket comment: https:\/\/example\.test/);

  const history = r.ok('evidence', 'show', '--ticket', 'T-1', '--all');
  assert.equal(history.match(/\| unit \|/g).length, 2);
  assert.match(history, /- Review by xf-reviewer: changes\. 1 blocking: no timeout/);
});

test('fix cycles are budgeted whatever the path; a human extends them through a quality gate', () => {
  const r = launched();
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  for (let cycle = 0; cycle < 2; cycle++) {
    r.ok('ticket', 'set', 'T-1', 'in-review');
    r.ok('ticket', 'set', 'T-1', 'in-progress');
  }
  r.ok('ticket', 'set', 'T-1', 'in-review');
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress'), /used its 2 fix cycles: raise a quality gate/);
  r.ok('ticket', 'set', 'T-1', 'blocked');
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress'), /used its 2 fix cycles/, 'a detour through blocked does not reset the budget');

  r.ok('gate', 'open', 'quality', '--question', 'T-1 failed review three times. Try another approach?', '--blocks', 'T-1');
  assert.match(r.no('ticket', 'set', 'T-1', 'in-progress'), /held by open gate G-02/);
  r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'yes');
  r.ok('ticket', 'set', 'T-1', 'in-progress');
  assert.equal(r.state().tickets[0].reviews, 3);
});

test('a reopened ticket draws on the same budget', () => {
  const r = launched();
  accept(r, 'T-1');
  for (let round = 0; round < 2; round++) {
    r.ok('ticket', 'reopen', 'T-1', '--note', 'integration broke again');
    finish(r, 'T-1');
  }
  assert.match(r.no('ticket', 'reopen', 'T-1', '--note', 'and again'), /used its 2 fix cycles: raise a quality gate/);
});

test('stopping states must be justified, and done needs every ticket and a standing ship approval', () => {
  const r = launched();
  assert.match(r.no('set-status', 'waiting-human'), /needs an open gate/);
  assert.match(r.no('set-status', 'blocked'), /blocked needs --next/);
  assert.match(r.no('set-status', 'paused'), /paused needs --next/);
  assert.match(r.no('set-status', 'done'), /tickets still open: T-1, T-2, T-3/);
  assert.match(r.no('gate', 'open', 'ship', '--question', 'Merge?'), /tickets still open: T-1, T-2, T-3/);
  for (const id of ['T-1', 'T-2', 'T-3']) accept(r, id);
  assert.match(r.no('set-status', 'done'), /done needs a ship gate approved/);
  assert.match(r.ok('status'), /next: Every ticket is settled: .* open the ship gate/);

  assert.match(r.ok('gate', 'open', 'ship', '--question', 'Merge PR #9?'), /status: waiting-human/);
  r.ok('set', '--next', 'Asked on PR #9');
  assert.match(r.ok('status'), /next: Asked on PR #9/);
  assert.match(r.ok('gate', 'resolve', 'G-02', '--rejected', '--by', 'maintainer', '--note', 'needs a changelog'), /status: delivering/);
  assert.match(r.ok('status'), /next: The ship gate was rejected \("needs a changelog"\)/);

  r.ok('gate', 'open', 'ship', '--question', 'Merge PR #9 now?');
  r.ok('gate', 'resolve', 'G-03', '--approved', '--by', 'maintainer', '--note', 'yes');
  assert.match(JSON.parse(guard(r)).reason, /The ship gate is approved: merge when `xf can merge` says so/);

  r.ok('ticket', 'reopen', 'T-3', '--note', 'the journey broke on the merged head');
  finish(r, 'T-3');
  assert.match(r.no('set-status', 'done'), /done needs a ship gate approved after the last ticket went back to work/, 'a change after the approval makes it stale');
  r.ok('gate', 'open', 'ship', '--question', 'Merge the fixed PR #9?');
  r.ok('gate', 'resolve', 'G-04', '--approved', '--by', 'maintainer', '--note', 'yes');
  r.ok('set-status', 'done');
  assert.equal(r.state().next, null);
  r.ok('check', '--slug', 'demo');
});

test('a cancelled initiative is closed', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  assert.match(r.no('set-status', 'cancelled'), /cancelled needs --next/);
  r.ok('set-status', 'cancelled', '--next', 'maintainer: no longer needed');
  assert.equal(r.ok('context'), '');
  assert.match(r.no('status'), /no open initiative/);
});

test('check catches state that was edited by hand into an impossible shape', () => {
  const r = launched();
  const file = path.join(r.dir, '.xtremeflow/demo/state.json');
  const state = r.state();
  state.tickets[0].status = 'accepted';
  state.gates[0].status = 'open';
  fs.writeFileSync(file, JSON.stringify(state));
  const problems = r.no('check');
  assert.match(problems, /T-1 is accepted but it has no passing run/);
  assert.match(problems, /delivering without an approved launch gate/);
});

test('check catches two tickets in flight on the same files', () => {
  const r = launched();
  accept(r, 'T-1');
  r.ok('ticket', 'set', 'T-2', 'in-progress');
  r.ok('ticket', 'set', 'T-3', 'in-progress');
  r.ok('ticket', 'edit', 'T-3', '--files', 'e2e/**,src/ui/login.tsx');
  assert.match(r.no('check'), /T-2 and T-3 are in flight on the same files/);
});

test('the state is found from inside a ticket worktree', () => {
  const r = launched();
  const worktree = path.join(r.dir, '.xtremeflow/worktrees/T-1/src');
  fs.mkdirSync(worktree, { recursive: true });
  fs.writeFileSync(path.join(r.dir, '.xtremeflow/worktrees/T-1/.git'), 'gitdir: elsewhere\n');
  const result = r.xf(['status'], { cwd: worktree });
  assert.match(result.stdout, /status: delivering/, result.stderr);
});

test('guard keeps the delivery loop running and lets legitimate stops through', () => {
  const r = repo();
  assert.equal(guard(r), '', 'no initiative: silent');

  Object.assign(r, launched());
  const block = JSON.parse(guard(r));
  assert.equal(block.decision, 'block');
  assert.match(block.reason, /Start now: T-1/);
  assert.equal(guard(r, { stop_hook_active: true }), '', 'a second stop with no progress since the block is let through');
  assert.equal(JSON.parse(guard(r, {}, ['--format', 'antigravity'])).decision, 'continue');
  assert.equal(guard(r, {}, [], { XTREMEFLOW_GUARD: 'off' }), '');

  r.ok('ticket', 'set', 'T-1', 'in-progress');
  assert.match(JSON.parse(guard(r, { stop_hook_active: true })).reason, /In flight: T-1/, 'progress re-arms the guard');
  assert.equal(guard(r, { background_tasks: [{ id: 'worker' }] }), '', 'waiting for background workers is a legitimate stop');

  r.ok('gate', 'open', 'scope', '--question', 'Change the API contract?', '--blocks', 'all');
  r.ok('set-status', 'waiting-human');
  assert.equal(guard(r), '', 'waiting at a gate is a legitimate stop');
});

test('guard asks for the ship gate once every ticket is settled', () => {
  const r = launched();
  accept(r, 'T-1');
  accept(r, 'T-2');
  r.ok('ticket', 'set', 'T-3', 'dropped', '--note', 'covered by the integration suite');
  assert.match(JSON.parse(guard(r)).reason, /Every ticket is settled: .* open the ship gate/);
});

test('context summarises open work for a new session and is silent otherwise', () => {
  const r = repo();
  assert.equal(r.ok('context'), '');
  Object.assign(r, launched());
  const text = r.ok('context');
  assert.match(text, /unfinished work/);
  assert.match(text, /status: delivering/);
  assert.match(text, /start now: T-1/);
});

test('a dropped dependency is reported, not waited for in silence', () => {
  const r = launched();
  r.ok('ticket', 'set', 'T-1', 'dropped', '--note', 'the human takes it');
  assert.match(r.ok('next'), /T-2\s+waits for T-1 \(dropped\)/);
  assert.match(r.no('check'), /T-2 depends on T-1, which was dropped/);
  r.ok('ticket', 'edit', 'T-2', '--deps', '');
  r.ok('ticket', 'set', 'T-3', 'dropped', '--note', 'out of scope');
  r.ok('check');
});

test('only an approved launch gate sets the mandate', () => {
  const r = launched();
  r.ok('gate', 'open', 'outward', '--question', 'Push the tag?');
  assert.match(r.no('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'yes', '--allow', 'merge'), /only an approved launch gate/);
  r.ok('gate', 'open', 'launch', '--question', 'Widen the mandate with merge?');
  r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'yes');
  r.ok('gate', 'resolve', 'G-03', '--approved', '--by', 'maintainer', '--note', 'yes, merge too', '--allow', 'commit,push,merge');
  r.ok('can', 'merge');
});

test('an open launch or ship gate is ended only by its answer, and cancelling waits for it too', () => {
  const r = launched();
  r.ok('gate', 'open', 'scope', '--question', 'Drop the export?', '--blocks', 'T-1');
  r.ok('gate', 'open', 'launch', '--question', 'Widen the mandate?');
  r.ok('gate', 'resolve', 'G-02', '--rejected', '--by', 'maintainer', '--note', 'keep it');
  assert.equal(r.state().status, 'waiting-human');
  assert.match(r.no('set-status', 'delivering'), /launch gate is still open/);
  assert.match(r.no('set-status', 'cancelled', '--next', 'stopped by maintainer'), /resolve the open gates first \(G-03\)/);
  r.ok('gate', 'resolve', 'G-03', '--rejected', '--by', 'maintainer', '--note', 'no');
  r.ok('set-status', 'cancelled', '--next', 'stopped by maintainer');
});

// Every ticket is settled, and the mandate lacks merge.
function settled(allow) {
  const r = launched(allow);
  for (const id of ['T-2', 'T-3']) r.ok('ticket', 'set', id, 'dropped', '--note', 'x');
  accept(r, 'T-1');
  return r;
}
const openShip = (r, ...more) => r.ok('gate', 'open', 'ship', '--question', 'Merge and close?', ...more).split('\n')[0];
const answer = (id, ruling, ...more) => ['gate', 'resolve', id, `--${ruling}`, '--by', 'maintainer', '--note', 'yes', ...more];

test('a gate asks for the merge only as a ship gate, and a ship gate for nothing else', () => {
  const r = settled();
  for (const allow of ['push', 'merge,push', 'none']) assert.match(r.no('gate', 'open', 'ship', '--question', '?', '--allow', allow), /ship gate asks for must be one of: merge/, allow);
  assert.match(r.no('gate', 'open', 'outward', '--question', '?', '--allow', 'merge'), /--allow names the actions a launch gate asks for/);
  const id = openShip(r, '--allow', 'merge');
  assert.deepEqual(r.state().gates.find((g) => g.id === id).asks, ['merge']);
});

test('approving a ship gate that asks for the merge says whether the merge is allowed', () => {
  const r = settled();
  const id = openShip(r, '--allow', 'merge');
  const before = r.state();
  for (const [refused, why] of [
    [answer(id, 'approved'), /--allow merge when their words allow the merge, or --allow none/],
    [answer(id, 'approved', '--allow', 'push'), /--allow merge when .* or --allow none/],
    [answer(id, 'approved', '--allow', 'merge,none'), /--allow merge when .* or --allow none/],
    [answer(id, 'rejected', '--allow', 'merge'), /--allow also goes with the approval of a ship gate/],
    [answer(id, 'approved', '--allow', 'merge', '--max-writers', '2'), /--max-writers sets the mandate/],
    [answer(id, 'approved', '--allow', 'merge', '--max-fix-cycles', '2'), /--max-fix-cycles sets the mandate/],
  ]) {
    assert.match(r.no(...refused), why, refused.join(' '));
    assert.deepEqual(r.state(), before);
  }
  assert.match(r.ok(...answer(id, 'approved', '--allow', 'none')), /\nmerge: not covered by this approval, whatever/);
  assert.deepEqual(r.state().gates.at(-1).allows, []);

  const silent = openShip(r);
  for (const allow of ['merge', 'none']) assert.match(r.no(...answer(silent, 'approved', '--allow', allow)), /only an approved launch gate/);
  r.ok(...answer(silent, 'approved'));

  r.ok('gate', 'open', 'launch', '--question', '?');
  assert.match(r.no(...answer('G-04', 'approved', '--allow', 'none')), /mandate action must be one of/);
});

test('a ship approval covers the merge while it stands, and leaves the mandate alone', () => {
  const r = settled();
  const { mandate } = r.state();
  assert.match(r.no('can', 'merge'), /xf gate open ship --question "\.\.\." --allow merge/);
  const cover = () => assert.match(r.ok(...answer(openShip(r, '--allow', 'merge'), 'approved', '--allow', 'merge')), /\nmerge: covered by this approval/);
  const covered = () => assert.match(r.ok('can', 'merge'), /yes: the ship approval allows merge/);
  cover();
  covered();
  assert.deepEqual(r.state().mandate, mandate);
  assert.match(r.no('can', 'open-pr'), /the mandate does not allow open-pr: raise an outward gate/);

  r.ok('ticket', 'reopen', 'T-1', '--note', 'broke');
  finish(r, 'T-1');
  assert.match(r.no('can', 'merge'), /work started again .* since G-02 allowed it.*--allow merge/);
  cover();
  covered();

  const later = openShip(r, '--allow', 'merge');
  assert.match(r.no('can', 'merge'), /G-04 asks for it and waits for the human/);
  r.ok(...answer(later, 'rejected'));
  assert.match(r.no('can', 'merge'), /G-04 was rejected.*--allow merge/);
  cover();
  r.ok(...answer(openShip(r), 'approved'));
  assert.match(r.no('can', 'merge'), /another ship gate was opened since G-05 allowed it/);
});

test('a ship approval covers no merge while a ticket is open, whatever the mandate says', () => {
  for (const mandate of ['commit', 'commit,merge']) {
    const r = settled(mandate);
    r.ok(...answer(openShip(r, '--allow', 'merge'), 'approved', '--allow', 'merge'));
    r.ok('ticket', 'add', 'T-4', '--title', 'Late', '--files', 'docs/**');
    assert.match(r.no('can', 'merge'), /G-02 allows it only once every ticket is settled \(tickets still open: T-4\)/);
    r.ok('ticket', 'set', 'T-4', 'dropped', '--note', 'not now');
    assert.match(r.ok('can', 'merge'), /yes: the ship approval allows merge \(not checked: no conversation to check against\)/, 'dropped without work, it changes nothing');
  }
});

test('once a ship gate asked for the merge, its answer decides and not the mandate, until a later launch', () => {
  const r = settled('commit,merge');
  const relaunch = (...allow) => {
    r.ok('gate', 'open', 'launch', '--question', '?');
    r.ok(...answer(r.state().gates.at(-1).id, 'approved', ...allow));
  };
  r.ok(...answer(openShip(r), 'approved'));
  assert.match(r.ok('can', 'merge'), /yes: the mandate allows merge/, 'a ship gate that did not ask leaves it to the mandate');

  const asked = openShip(r, '--allow', 'merge');
  assert.match(r.no('can', 'merge'), /G-03 asks for it and waits/);
  assert.match(r.ok(...answer(asked, 'approved', '--allow', 'none')), /\nmerge: not covered by this approval, whatever the mandate lists/);
  const refused = () => assert.match(r.no('can', 'merge'), /G-03 was approved without the merge.*--allow merge/);
  refused();
  r.ok('can', 'commit');
  r.ok('ticket', 'reopen', 'T-1', '--note', 'broke');
  refused();
  finish(r, 'T-1');
  refused();
  const plain = openShip(r);
  refused();
  r.ok(...answer(plain, 'approved'));
  refused();
  relaunch('--allow', 'commit,merge');
  assert.match(r.ok('can', 'merge'), /yes: the mandate allows merge/);

  r.ok(...answer(openShip(r, '--allow', 'merge'), 'rejected'));
  assert.match(r.no('can', 'merge'), /G-06 was rejected/);
  for (const allow of [['--allow', 'commit'], []]) {
    r.ok(...answer(openShip(r, '--allow', 'merge'), 'approved', '--allow', 'merge'));
    r.ok('can', 'merge');
    relaunch(...allow);
    assert.match(r.no('can', 'merge'), /the mandate does not allow merge/, 'a later launch without merge takes it back');
  }
});

test('a ship approval covers no merge while a gate is open, after one is rejected, or once the work stops', () => {
  const covered = () => {
    const r = settled();
    r.ok(...answer(openShip(r, '--allow', 'merge'), 'approved', '--allow', 'merge'));
    return r;
  };
  for (const kind of ['security', 'one-way-door', 'outward', 'production', 'launch']) {
    const r = covered();
    r.ok('gate', 'open', kind, '--question', '?');
    assert.match(r.no('can', 'merge'), /G-03 is still open/, kind);
    r.ok(...answer('G-03', 'rejected'));
    assert.match(r.no('can', 'merge'), /G-03 was rejected after G-02 was opened.*--allow merge/, kind);
  }
  const r = covered();
  r.ok('gate', 'open', 'security', '--question', '?');
  r.ok(...answer('G-03', 'approved'));
  r.ok('can', 'merge');
  r.ok('set-status', 'blocked', '--next', 'CI is down');
  r.ok('can', 'merge');
  r.ok('set-status', 'paused', '--next', 'later');
  assert.match(r.no('can', 'merge'), /the status is paused/);
  r.ok('set-status', 'delivering');
  r.ok('can', 'merge');
  for (const end of [['done'], ['cancelled', '--next', 'not needed']]) {
    const ended = covered();
    ended.ok('set-status', ...end);
    assert.match(ended.no('can', 'merge', '--slug', 'demo'), new RegExp(`the status is ${end[0]}`));
  }
});
