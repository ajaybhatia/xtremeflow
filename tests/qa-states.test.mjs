// QA's own proof that states of 1.0 to 1.3 load and go on, and of what a hold, a plan and usage meet besides
// what tickets.test.mjs and usage.test.mjs show.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { guard, launched, pass, repo, session, SIZED, stateFile } from './helpers.mjs';

const chain = (...commands) => commands.flatMap((command, i) => [...(i ? ['+'] : []), ...command.split(' ')]);
const SIZE = SIZED.join(' ');
const at = (second) => `2026-01-01T00:00:0${second}.000Z`;
// What the released scripts wrote for the same few commands.
const VERSIONS = {
  '1.0.0': { risk: 'normal' },
  '1.1.1': { aways: true, risk: 'normal' },
  '1.2.0': { aways: true, risk: 'normal' },
  '1.3.0': { aways: true, risk: 'high' },
};
const ticket = (id, title, risk, more) => ({ type: 'build', risk, status: 'todo', reviews: 0, id, title, deps: [], files: [`src/${title}/**`], ref: null, branch: null, evidence: [], notes: [], ...more });

// `launch` is the status of the launch gate, or null when there is none yet. In flight, T-1 waits for a fix.
function old(version, launch) {
  const { aways, risk } = VERSIONS[version];
  const approved = launch === 'approved';
  const inFlight = {
    status: 'in-review',
    reviews: 1,
    started: at(3),
    evidence: [
      { kind: 'run', label: 'qa', cmd: 'node tests/total.mjs', exit: 1, ms: 61, sha: '4444b3f', dirty: false, at: at(4), log: '.xtremeflow/demo/evidence/T-1/qa.log' },
      { kind: 'review', by: 'xf-qa', verdict: 'changes', text: 'broken', at: at(5) },
    ],
  };
  const r = repo();
  fs.mkdirSync(path.dirname(stateFile(r)), { recursive: true });
  fs.writeFileSync(path.join(r.dir, '.xtremeflow/.gitignore'), '*\n');
  fs.writeFileSync(stateFile(r), JSON.stringify({
    schema: 1, slug: 'demo', title: 'Demo', track: 'full', risk: 'high', created: at(0), tracker: null, parent: null, branch: null,
    status: approved ? 'delivering' : launch ? 'waiting-human' : 'shaping',
    mandate: { allows: [], maxWriters: 3, maxFixCycles: 2, ...(approved ? { allows: ['commit', 'push'], approvedBy: 'maintainer', approvedAt: at(2) } : {}) },
    tickets: [ticket('T-1', 'api', risk, approved ? inFlight : {}), ticket('T-2', 'ui', risk, { deps: ['T-1'] }), ticket('T-3', 'docs', risk, { type: 'docs' })],
    gates: launch ? [{
      id: 'G-01', kind: 'launch', question: 'ok', recommend: null, blocks: [], ...(aways ? { asks: [] } : {}), status: launch, opened: at(1),
      ...(approved ? { by: 'maintainer', at: at(2), note: 'yes', link: null, ...(aways ? { checked: false } : {}) } : {}),
    }] : [],
    decisions: [], next: null, updated: at(5), ...(aways ? { aways: [] } : {}),
  }));
  return r;
}

for (const version of Object.keys(VERSIONS)) {
  test(`QA: a state of ${version} is read by every command and goes on`, () => {
    const r = old(version, 'approved');
    const said = r.ok(...chain('status', 'status --json', 'next', 'next --json', 'check', 'usage', 'evidence show --ticket T-1', 'evidence show --ticket T-1 --all'));
    assert.match(said, /start T-3/);
    const more = [['context'], ['away', 'report']].map((args) => r.xf(args)).map(({ stdout, stderr }) => stdout + stderr);
    assert.doesNotMatch(said + more.join(''), /undefined|\bnull\]|TypeError/);
    assert.match(guard(r), /block/);
    assert.match(r.no(...chain('review T-1 cleared --by xf-qa --run qa')), /no open finding/);
    r.ok(...chain('ticket edit T-3 --held ana', 'ticket edit T-3 --held none', 'ticket set T-1 in-progress', 'ticket set T-1 in-review'));
    pass(r, 'T-1', 'qa');
    r.ok(...chain('review T-1 approve --by xf-reviewer --note ok', 'review T-1 approve --by xf-security --note ok'));
    if (VERSIONS[version].risk === 'high') assert.match(r.no(...chain('ticket set T-1 accepted')), /xf-qa/);
    r.ok(...chain('review T-1 approve --by xf-qa --note ok', 'ticket set T-1 accepted', 'ticket add T-4 --title late --files late/**', 'ticket set T-2 in-progress', 'check'));
  });

  test(`QA: a plan of ${version} is sized before its launch, and one whose gate is open can be answered`, () => {
    const plan = old(version, null);
    const said = plan.no('check');
    for (const id of ['T-1', 'T-2', 'T-3']) assert.match(said, new RegExp(`${id} has no model and no effort`));
    plan.ok(...chain(...['T-1', 'T-2', 'T-3'].map((id) => `ticket edit ${id} ${SIZE}`), 'check', 'gate open launch --question ok?'));
    old(version, 'open').ok(...chain('gate resolve G-01 --approved --by maintainer --note yes --allow commit', 'check', 'ticket set T-1 in-progress'));
  });
}

test('QA: a held ticket claims its files and stays quiet until it is accepted, and then claims nothing', () => {
  const r = launched();
  r.ok(...chain('ticket add T-4 --title Users --files src/api/users.js', 'ticket edit T-1 --held ana'));
  session();
  assert.match(r.ok('context'), /start now: nothing\n {2}T-1 held by ana/, 'a new session is not offered it');
  delete process.env.CLAUDECODE;
  r.ok(...chain('ticket set T-1 in-progress'));
  assert.match(r.no(...chain('ticket set T-4 in-progress')), /T-1/);
  r.ok(...chain('ticket set T-1 in-review', 'ticket edit T-4 --held ben', 'check'));
  assert.equal(guard(r), '', 'two teammates may hold what overlaps');
  r.ok(...chain('ticket edit T-4 --held none'));
  assert.match(r.no(...chain('ticket set T-4 in-progress')), /T-1/);
  pass(r, 'T-1');
  r.ok(...chain('review T-1 approve --by xf-reviewer --note ok', 'ticket set T-1 accepted', 'ticket set T-4 in-progress', 'check'));
});

test('QA: a hold takes nothing from a high-risk ticket: its verdicts, its open finding, its risk', () => {
  const r = launched();
  r.ok(...chain('ticket edit T-1 --risk high', 'ticket set T-1 in-progress', 'ticket set T-1 in-review', 'review T-1 changes --by xf-qa --note broken', 'ticket edit T-1 --held ana'));
  pass(r, 'T-1');
  r.no(...chain('ticket edit T-1 --held ana --risk normal'));
  r.ok(...chain('review T-1 approve --by xf-reviewer --note ok'));
  const said = r.no(...chain('ticket set T-1 accepted'));
  assert.match(said, /xf-qa asked for changes/);
  assert.match(said, /passing verdict from .*xf-security/);
});

test('QA: a ticket dropped before the launch owes no model, and a hold during it opens nothing else', () => {
  const r = repo();
  r.ok(...chain('init demo --title Demo', 'ticket add T-1 --title API', `ticket add T-2 --title UI ${SIZE}`, 'ticket set T-1 dropped --note no', 'gate open launch --question ok?', 'ticket edit T-2 --held ana'));
  r.no(...chain('ticket edit T-2 --held ana --files docs/**'));
});

test('QA: usage answers without a transcript, and passes over an entry without a message', () => {
  const r = launched();
  const { file } = session();
  assert.match(r.ok('usage'), /no usage/);
  const cwd = fs.realpathSync(r.dir);
  const home = path.join(path.dirname(path.dirname(file)), cwd.replace(/[^a-z0-9]/gi, '-'));
  const entry = (message) => `${JSON.stringify({ type: 'assistant', timestamp: '2999-01-01T00:00:00.000Z', cwd, message, about: 'usage' })}\n`;
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, path.basename(file)), entry(null) + entry({ id: 'm', usage: { input_tokens: 7 } }));
  assert.equal(JSON.parse(r.ok('usage', '--json')).rows[0].input, 7);
});
