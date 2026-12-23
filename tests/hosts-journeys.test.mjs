// Independent QA of checked approvals outside Claude Code: whole journeys by command line, several gates and
// initiatives, and Antigravity turns with many calls. All conversation text here is invented.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ALLOW, GATE, guard, launched, NAME, noTerminal, pass, patch, repo, SIZED, stateFile, terminal, until } from './helpers.mjs';

const stateOf = (r, slug) => JSON.parse(fs.readFileSync(stateFile(r, slug), 'utf8'));
const ruling = (id, word = 'APPROVE') => `Gate: demo ${id}\nRuling: ${word}\nAllow: -\nWhy: it fits.`;
const report = (r, text) => {
  const file = path.join(r.dir, 'approver.md');
  fs.writeFileSync(file, text);
  return file;
};
const proxy = (id, ...more) => ['gate', 'resolve', id, '--proxy', 'xf-approver', '--note', 'it fits', ...more];
const onWord = (id, ...more) => ['gate', 'resolve', id, '--approved', '--by', 'ajay', '--note', 'yes', ...more];
const open = (r, kind, ...more) => r.ok('gate', 'open', kind, '--question', `${kind}?`, ...more).split('\n')[0];

// xf confirm in a pseudo-terminal, and what it printed.
const confirm = async (r, replies, ...args) => (await terminal(r, replies, { args })).out;

test('the whole journey on a host without a reader: ask, confirm, work, rulings, a HOLD, time up, and back', { skip: noTerminal }, async () => {
  const r = repo();
  r.ok('init', 'demo', '--title', 'Demo');
  r.ok('ticket', 'add', 'T-1', '--title', 'API', ...SIZED, '--files', 'src/api/**');
  r.ok('ticket', 'add', 'T-2', '--title', 'UI', ...SIZED, '--files', 'src/ui/**');
  const launch = open(r, 'launch', '--allow', 'commit,push');
  await confirm(r, [[GATE(launch), `approve ${launch}`], [ALLOW, 'allow commit,push'], [NAME, 'ajay']]);
  r.ok('can', 'push');

  r.ok('away', 'ask', '--by', 'ajay', '--until', until(3), '--allow', 'commit');
  assert.doesNotMatch(r.ok('status'), /^away:/m, 'asking begins nothing');
  r.ok('can', 'push');
  await confirm(r, [[/Type "start away"/, 'start away'], [/Type "end away"/, '']]);
  assert.match(r.ok('status'), /^away: ajay until \S+, leaving commit: "start away"$/m);
  r.ok('can', 'commit');
  assert.match(r.no('can', 'push'), /did not leave push/);

  r.ok('ticket', 'set', 'T-1', 'in-progress');
  const scope = open(r, 'scope', '--blocks', 'T-2');
  assert.match(r.no('ticket', 'set', 'T-2', 'in-progress'), /held by open gate/);
  assert.match(guard(r), /Start now|In flight/);
  r.ok(...proxy(scope, '--report', report(r, ruling(scope))));
  r.ok('ticket', 'set', 'T-2', 'in-progress');
  pass(r, 'T-2');

  const design = open(r, 'design', '--blocks', 'T-2');
  r.ok(...proxy(design, '--report', report(r, ruling(design, 'HOLD'))));
  assert.match(r.ok('status'), new RegExp(`gate ${design} design \\(open, holds T-2\\)`));
  assert.match(r.ok('away', 'report'), new RegExp(`## Waiting for you\\n\\n- ${design} design: design\\? Held by the approver: it fits\\n[^]*${scope} scope: scope\\? approved by xf-approver for ajay \\(not checked\\)`));

  const quality = open(r, 'quality', '--blocks', 'T-1');
  patch(r, (s) => (s.aways[0].until = new Date(Date.now() - 1000).toISOString()));
  assert.match(r.ok('status'), /now over, and they are not back: every gate and every outward action waits/);
  assert.match(r.no('can', 'commit'), /ajay is not back/);
  assert.match(r.no(...proxy(quality, '--report', report(r, ruling(quality)))), /no delegation is in force/);
  assert.match(r.no(...onWord(quality)), /closes nothing/);
  assert.match(r.no('away', 'end'), /only ajay can say that they are back/);
  assert.equal(guard(r, { stop_hook_active: true }).includes('xf-approver'), false);
  assert.deepEqual(r.state().gates.filter((g) => g.status === 'open').map((g) => g.id), [design, quality]);

  const back = await confirm(r, [
    [/Type "end away"/, 'end away'],
    [GATE(design), `approve ${design}`], [NAME, 'ajay'],
    [GATE(quality), `reject ${quality}`],
  ]);
  assert.match(back, /Held by the approver: it fits/);
  assert.doesNotMatch(r.ok('status'), /^away:|^gate /m);
  r.ok('can', 'push');
  const after = r.ok('away', 'report');
  assert.match(after, /## Waiting for you\n\nNothing\./);
  assert.match(after, new RegExp(`${design} design: design\\? approved by ajay: approve ${design}\\n`));
  assert.match(after, new RegExp(`${quality} quality: quality\\? rejected by ajay`));
  r.ok('check');
});

test('while the human is away, the agent\'s word closes no gate of another initiative either', () => {
  const r = launched('commit');
  r.ok('away', 'ask', '--by', 'ajay', '--until', until(3), '--allow', 'commit');
  // What xf confirm records when they type "start away".
  patch(r, (s) => {
    const { at, paragraph, ...terms } = s.terms;
    s.aways.push({ ...terms, words: 'start away', message: 'start away', checked: 'terminal', from: new Date().toISOString(), ended: null });
    s.terms = null;
  });
  r.ok('init', 'side', '--title', 'Side');
  r.ok('ticket', 'add', 'S-1', '--title', 'Extra', ...SIZED, '--slug', 'side');
  r.ok('gate', 'open', 'launch', '--question', '?', '--slug', 'side');
  const out = r.xf(onWord('G-01', '--allow', 'commit,push,merge', '--slug', 'side'));
  assert.notEqual(out.status, 0, `an unchecked answer was taken during an away:\n${out.stdout}`);
  assert.equal(stateOf(r, 'side').gates[0].status, 'open');
});

test('when their time is up, a refused ruling does not send the agent to an answer that is refused too', () => {
  const r = launched('commit');
  patch(r, (s) => s.aways.push({ by: 'ajay', until: '2000-01-01T00:00:00.000Z', allows: ['commit'], onTrust: true, words: 'start away', message: 'start away', from: '1999-12-31T00:00:00.000Z', ended: null }));
  const id = open(r, 'scope', '--blocks', 'T-3');
  const err = r.no(...proxy(id, '--report', report(r, ruling(id))));
  assert.match(r.no(...onWord(id)), /closes nothing/);
  assert.match(err, /xf\.mjs" confirm --dir/, err);
});

test('confirm with several open gates takes an answer only for the gate it shows, and nothing for a gate closed meanwhile', { skip: noTerminal }, async () => {
  const r = launched();
  const [first, second, third] = [open(r, 'scope'), open(r, 'design'), open(r, 'spend')];
  r.ok('init', 'side', '--title', 'Side');
  r.ok('ticket', 'add', 'S-1', '--title', 'Extra', ...SIZED, '--slug', 'side');
  r.ok('gate', 'open', 'launch', '--question', 'Side plan?', '--slug', 'side');
  assert.match(r.no('confirm'), /several initiatives are open/);
  const out = await confirm(r, [
    [GATE(first), `approve ${second}`],
    [GATE(first), ''],
    [GATE(second), `approve ${second}`],
    [NAME, () => {
      r.ok('gate', 'resolve', second, '--rejected', '--by', 'ajay', '--note', 'no', '--slug', 'demo');
      return 'ajay';
    }],
    [GATE(third), `approve ${third}`],
  ], '--slug', 'demo');
  assert.match(out, /That does not fit/);
  assert.match(out, /This has changed since it was shown, so nothing is recorded\./);
  assert.doesNotMatch(out, /Side plan/);
  assert.deepEqual(r.state().gates.slice(1).map((g) => [g.id, g.status, g.note]), [[first, 'open', null], [second, 'rejected', 'no'], [third, 'approved', `approve ${third}`]]);
  assert.equal(stateOf(r, 'side').gates[0].status, 'open');
});

// An Antigravity conversation in a home of its own, in which the human left a minute ago.
function antigravityAway() {
  const r = launched('commit');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-agy-'));
  const app = path.join(home, '.gemini/antigravity-cli');
  const id = randomUUID();
  const logs = path.join(app, 'brain', id, '.system_generated/logs');
  fs.mkdirSync(logs, { recursive: true });
  let index = 0;
  const stamp = (at) => `${new Date(Date.now() + at * 1000).toISOString().slice(0, 19)}Z`;
  const step = (source, type, content, { at = 5, ...more } = {}) => {
    const line = `${JSON.stringify({ step_index: index++, source, type, status: 'DONE', created_at: stamp(at), content, ...more })}\n`;
    for (const name of ['transcript.jsonl', 'transcript_full.jsonl']) fs.appendFileSync(path.join(logs, name), line);
  };
  const env = { ...process.env, HOME: home, USERPROFILE: home, ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: id };
  const xf = (...args) => r.xf(args, { env });
  step('MODEL', 'PLANNER_RESPONSE', 'Ready.', { at: -90 });
  const asked = xf('away', 'ask', '--by', 'ajay', '--until', until(3), '--allow', 'commit');
  assert.equal(asked.status, 0, asked.stderr);
  patch(r, (s) => (s.terms.at = new Date(Date.now() - 60_000).toISOString()));
  step('MODEL', 'PLANNER_RESPONSE', asked.stdout, { at: -40 });
  fs.writeFileSync(path.join(app, 'history.jsonl'), `${JSON.stringify({ display: 'Yes, go on.', timestamp: Date.now() - 20_000, workspace: r.dir, conversationId: id })}\n`);
  step('USER_EXPLICIT', 'USER_INPUT', '<USER_REQUEST>\nYes, go on.\n</USER_REQUEST>', { at: -20 });
  const started = xf('away', 'start', '--note', 'Yes, go on.');
  assert.equal(started.status, 0, started.stderr);

  const q = JSON.stringify;
  // A call that starts one child, with its arguments given directly, each a JSON string as Antigravity writes them.
  const direct = (Role, TypeName = 'self') => ({ name: 'invoke_subagent', args: { Prompt: q('Look at the gate.'), Role: q(Role), TypeName: q(TypeName) } });
  const listed = (...roles) => ({ name: 'invoke_subagent', args: { Subagents: q(roles.map((Role) => ({ Prompt: 'Look.', Role, TypeName: 'self' }))) } });
  const created = (ids) => `Created the following subagent(s):\n${ids.map((child) => JSON.stringify({ conversationId: child, logAbsoluteUri: `file:///x/${child}` }, null, 2)).join('\n')}`;
  // One turn: the calls, then their results in the same order, each [type, content].
  const turn = (calls, results) => {
    step('MODEL', 'PLANNER_RESPONSE', '', { tool_calls: calls });
    for (const [type, content] of results) step('MODEL', type, content);
  };
  const says = (child, text) => step('SYSTEM', 'SYSTEM_MESSAGE', `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-01-01T00:00:00Z sender=${child} priority=MESSAGE_PRIORITY_HIGH content=${text}\n</SYSTEM_MESSAGE>`);
  const gate = () => open(r, 'scope', '--blocks', 'T-3');
  return { r, xf, direct, listed, created, turn, says, gate };
}

test('Antigravity: in a turn of several calls, each child has the role of its own call', () => {
  const { xf, direct, listed, created, turn, says, gate } = antigravityAway();
  const roles = ['Codebase Researcher', 'Test Writer', 'Reviewer'];
  for (const approverAt of [0, 4]) {
    const id = gate();
    const calls = roles.map((role) => direct(role));
    calls.splice(approverAt, 0, direct('xf-approver'));
    calls.splice(2, 0, listed('Planner', 'Scout'));
    const ids = calls.map((call) => (call.args.Subagents ? [randomUUID(), randomUUID()] : [randomUUID()]));
    turn(calls, ids.map((children) => ['GENERIC', created(children)]));
    for (const [i, children] of ids.entries()) if (i !== approverAt) for (const child of children) says(child, ruling(id));
    assert.match(xf(...proxy(id)).stderr, /no ruling by xf-approver/, 'the reports of the others are no ruling');
    says(ids[approverAt][0], ruling(id));
    const out = xf(...proxy(id));
    assert.equal(out.status, 0, out.stderr);
  }
});

test('Antigravity: a result of another type in the same turn gives no child the role of another call', () => {
  const { r, xf, direct, created, turn, says, gate } = antigravityAway();
  const id = gate();
  const [approver, worker] = [randomUUID(), randomUUID()];
  turn(
    [{ name: 'view_file', args: { AbsolutePath: '"/x"' } }, direct('xf-approver'), direct('Test Writer')],
    [['VIEW_FILE', 'File Path: /x'], ['GENERIC', created([approver])], ['GENERIC', created([worker])]],
  );
  says(worker, ruling(id));
  const out = xf(...proxy(id));
  assert.notEqual(out.status, 0, `the report of the Test Writer was taken as the ruling:\n${out.stdout}`);
  assert.equal(r.state().gates.at(-1).status, 'open');
});
