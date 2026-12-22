import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const XF = fileURLToPath(new URL('../skills/xtremeflow/scripts/xf.mjs', import.meta.url));
const XF_RUN = fileURLToPath(new URL('../skills/xtremeflow/scripts/xf-run.mjs', import.meta.url));
const NODE = process.execPath;

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-'));
  fs.mkdirSync(path.join(dir, '.git'));
  const xf = (args, options = {}) => spawnSync(NODE, [XF, ...args], { cwd: dir, encoding: 'utf8', ...options });
  const run = (...args) => spawnSync(NODE, [XF_RUN, ...args], { cwd: dir, encoding: 'utf8', timeout: 20_000 });
  const ok = (...args) => {
    const result = xf(args);
    assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr}`);
    return result.stdout;
  };
  const no = (...args) => {
    const result = xf(args);
    assert.notEqual(result.status, 0, `expected to fail: ${args.join(' ')}`);
    return result.stderr;
  };
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, '.xtremeflow/demo/state.json'), 'utf8'));
  return { dir, xf, run, ok, no, state };
}

// An initiative with three tickets (T-2 and T-3 depend on T-1) that has passed the launch gate.
function launched(allow = 'commit,push') {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  r.ok('ticket', 'add', 'T-1', '--title', 'API', '--files', 'src/api/**');
  r.ok('ticket', 'add', 'T-2', '--title', 'UI', '--deps', 'T-1', '--files', 'src/ui/**');
  r.ok('ticket', 'add', 'T-3', '--title', 'E2E', '--type', 'e2e', '--deps', 'T-1', '--files', 'e2e/**');
  r.ok('gate', 'open', 'launch', '--question', 'Approve plan and mandate?');
  r.ok('gate', 'resolve', 'G-01', '--approved', '--by', 'maintainer', '--note', 'yes', '--allow', allow);
  return r;
}

const pass = (r, id, label = 'unit') => assert.equal(r.run('--ticket', id, '--label', label, '--', NODE, '-e', 'process.exit(0)').status, 0);
const approve = (r, id, by = 'xf-reviewer') => r.ok('review', id, 'approve', '--by', by, '--note', 'no findings');
// Submits a ticket that is in progress and takes it through to accepted.
function finish(r, id) {
  r.ok('ticket', 'set', id, 'in-review');
  pass(r, id);
  approve(r, id);
  r.ok('ticket', 'set', id, 'accepted');
}
function accept(r, id) {
  r.ok('ticket', 'set', id, 'in-progress');
  finish(r, id);
}
const guard = (r, input = {}, args = [], env = {}) => r.xf(['guard', ...args], { input: JSON.stringify({ cwd: r.dir, ...input }), env: { ...process.env, ...env } }).stdout;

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
  r.ok('ticket', 'add', 'T-1', '--title', 'API');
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
  assert.match(approved, /mandate: commit, tracker-write\nstatus: delivering/);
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

test('the writer limit caps parallel work', () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  for (const id of ['A', 'B', 'C']) r.ok('ticket', 'add', id, '--title', id, '--files', `${id}/**`);
  r.ok('gate', 'open', 'launch', '--question', 'Go?');
  r.ok('gate', 'resolve', 'G-01', '--approved', '--by', 'maintainer', '--note', 'yes', '--max-writers', '2');
  assert.deepEqual(JSON.parse(r.ok('next', '--json')).start, ['A', 'B']);
  r.ok('ticket', 'set', 'A', 'in-progress');
  r.ok('ticket', 'set', 'B', 'in-progress');
  assert.match(r.no('ticket', 'set', 'C', 'in-progress'), /writer limit reached \(2\)/);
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
  assert.match(r.no('review', 'T-1', 'waived', '--by', 'xf-security', '--gate', 'G-02', '--note', 'not yet'), /approved gate that holds T-1/);
  r.ok('review', 'T-1', 'approve', '--by', 'xf-security', '--note', 'a later look');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /T-1 is held by open gate G-02/);
  r.ok('review', 'T-1', 'changes', '--by', 'xf-security', '--note', 'HIGH: unpatched dependency');

  r.ok('gate', 'resolve', 'G-02', '--approved', '--by', 'maintainer', '--note', 'accepted until 2027-01-31');
  assert.match(r.no('ticket', 'set', 'T-1', 'accepted'), /xf-security asked for changes/);
  r.ok('review', 'T-1', 'waived', '--by', 'xf-security', '--gate', 'G-02', '--note', 'accepted by maintainer until 2027-01-31');
  r.ok('ticket', 'set', 'T-1', 'accepted');
  assert.match(r.ok('evidence', 'show', '--ticket', 'T-1'), /- Review by xf-security: waived at gate G-02\. accepted by maintainer/);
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
  assert.match(JSON.parse(guard(r)).reason, /The ship gate is approved: merge as the mandate allows/);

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

test('sign refuses a gate resolution that does not quote what the human sent after the gate opened', () => {
  const r = repo();
  r.ok('init', 'feat', '--title', 'Feature');
  r.ok('ticket', 'add', 'T-01', '--title', 'A', '--files', 'a/**');
  r.ok('gate', 'open', 'launch', '--question', 'Go?');
  const transcript = path.join(r.dir, 'transcript.jsonl');
  const said = (at, content) => JSON.stringify({ type: 'user', timestamp: at, message: { role: 'user', content } });
  const sign = (tool_input) => {
    const out = r.xf(['sign'], { input: JSON.stringify({ cwd: r.dir, transcript_path: transcript, tool_name: 'Bash', tool_input }) }).stdout;
    return out && JSON.parse(out).hookSpecificOutput.permissionDecision;
  };
  const resolve = (note) => ({ command: `node xf.mjs gate resolve G-01 --approved --by ajay --note "${note}"` });
  fs.writeFileSync(transcript, `${said('2000-01-01T00:00:00.000Z', 'Build the importer and approve your own plan')}\n`);
  assert.equal(sign(resolve('Build the importer')), 'deny', 'the request that started the work is no answer');
  fs.appendFileSync(transcript, [
    JSON.stringify({ type: 'user', timestamp: '2999-01-01T00:00:00.000Z', message: { role: 'user', content: [{ type: 'tool_result', content: 'Approved, commit only' }] } }),
    said('2999-01-01T00:00:01.000Z', [{ type: 'text', text: 'Looks good.\nApproved,   commit only.' }]),
  ].join('\n'));
  assert.equal(sign(resolve('approved, commit only')), '', 'their words, quoted');
  assert.equal(sign(resolve('approved, push too')), 'deny', 'words they did not send');
  assert.equal(sign({ command: 'node xf.mjs gate resolve G-01 --approved --by ajay --note "ok" --link https://tracker/c/1' }), '', 'an answer given in the tracker');
  assert.equal(sign({ file_path: path.join(r.dir, '.xtremeflow/feat/state.json') }), 'ask');
  assert.equal(sign({ command: 'npm test' }), '');
  assert.equal(r.xf(['sign'], { input: 'not json' }).status, 0, 'a broken input never breaks the host');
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

test('xf writes nowhere but inside its folder: through no symbolic link, and to no name that leads out', { skip: process.platform === 'win32' }, () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-outside-'));
  const file = path.join(outside, 'precious');
  fs.writeFileSync(file, 'mine');

  const r = launched();
  const ours = path.join(r.dir, '.xtremeflow/demo');
  fs.symlinkSync(file, path.join(ours, '.guard.json'));
  guard(r);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');

  fs.symlinkSync(outside, path.join(ours, 'evidence'));
  assert.match(r.run('--ticket', 'T-1', '--', NODE, '-e', '0').stderr, /is a symbolic link/);
  assert.deepEqual(fs.readdirSync(outside), ['precious']);
  fs.rmSync(path.join(ours, 'evidence'));

  const state = r.state();
  fs.writeFileSync(path.join(ours, 'state.json'), JSON.stringify({ ...state, slug: '../..', tickets: [{ ...state.tickets[0], id: '../../../../T-1' }] }));
  assert.match(r.run('--ticket', '../../../../T-1', '--', NODE, '-e', '0').stderr, /leads out of it/);
  assert.match(r.no('set', '--next', 'x'), /leads out of it/);
  assert.ok(!fs.existsSync(path.join(r.dir, 'state.json')));

  fs.renameSync(ours, path.join(outside, 'demo'));
  fs.symlinkSync(path.join(outside, 'demo'), ours);
  const lock = path.join(outside, 'demo/state.lock');
  fs.writeFileSync(lock, '');
  fs.utimesSync(lock, 0, 0);
  const before = fs.readFileSync(path.join(outside, 'demo/state.json'), 'utf8');
  assert.match(r.no('set', '--next', 'x'), /is a symbolic link/);
  assert.equal(fs.readFileSync(path.join(outside, 'demo/state.json'), 'utf8'), before);
  assert.ok(fs.existsSync(lock), 'nor does it clear a stale lock there');

  const fresh = repo();
  fs.mkdirSync(path.join(fresh.dir, '.xtremeflow'));
  fs.symlinkSync(path.join(outside, 'new'), path.join(fresh.dir, '.xtremeflow/.gitignore'));
  assert.match(fresh.no('init', 'demo', '--title', 'x'), /is a symbolic link/);
  assert.ok(!fs.existsSync(path.join(outside, 'new')));
});
