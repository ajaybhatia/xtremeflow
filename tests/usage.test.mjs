// What the work cost, read from transcripts that are synthetic here.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { BEFORE, launched, session, user } from './helpers.mjs';

// One answer of a model, as the transcript has it. Its id is what makes it one.
const spent = (id, input, cacheWrite, cacheRead, output, more) => ({
  type: 'assistant',
  message: { id, usage: { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead, output_tokens: output, ...more?.usage } },
  ...(more?.timestamp ? { timestamp: more.timestamp } : {}),
});

// A session in this repository, in a folder that Claude Code would name after `cwd`, and its agents.
function worked(cwd) {
  const talk = session();
  const dir = path.join(path.dirname(path.dirname(talk.file)), cwd.replace(/[^a-z0-9]/gi, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, path.basename(talk.file));
  const put = (target, entries) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entries.map((entry) => `${JSON.stringify({ timestamp: new Date().toISOString(), cwd, ...entry })}\n`).join(''));
  };
  return {
    file,
    says: (...entries) => put(file, entries),
    agent: (id, meta, prompt, ...entries) => {
      const target = path.join(file.replace('.jsonl', ''), 'subagents', `agent-${id}.jsonl`);
      put(target, [{ type: 'attachment', attachment: { type: 'user' } }, user(prompt), ...entries]);
      if (meta) fs.writeFileSync(target.replace('.jsonl', '.meta.json'), JSON.stringify(meta));
    },
  };
}
const rows = (r) => JSON.parse(r.ok('usage', '--json')).rows.map(({ ticket, role, agents, input, cacheWrite, cacheRead, output, weighted }) => [ticket, role, agents, input, cacheWrite, cacheRead, output, weighted]);

test('usage counts each message once, for the orchestrator and by ticket and role', () => {
  const r = launched();
  r.ok('ticket', 'add', 'T-10', '--title', 'Ten');
  const talk = worked(fs.realpathSync(r.dir));
  const hour = { usage: { cache_creation: { ephemeral_5m_input_tokens: 40, ephemeral_1h_input_tokens: 60 } } };
  talk.says(user('go'), spent('old', 9, 9, 9, 9, { timestamp: BEFORE }), spent('m1', 100, 100, 1000, 10, hour), spent('m1', 100, 100, 1000, 10, hour), spent('m2', 0, 0, 0, 10));
  talk.agent('a1', { agentType: 'xf-implementer', description: 'T-10: build' }, 'Work on T-1.', spent('a', 10, 0, 0, 0), spent('m1', 100, 100, 1000, 10));
  talk.agent('a2', { agentType: 'general-purpose', description: 'Review the work', spawnDepth: 2 }, [{ type: 'text', text: 'You are xf-reviewer. Read demo/contract-T-1.md\nThen T-2.' }], spent('b', 20, 100, 0, 0));
  talk.agent('a3', { agentType: 'xtremeflow:xf-reviewer', description: 'T-1 again' }, 'x', spent('c', 0, 0, 0, 1));
  talk.agent('a4', { agentType: 'Explore', description: 'Look around' }, 'Look\nfor T-2 and xf-qa', spent('d', 1, 0, 0, 0));
  talk.agent('a5', null, 'Look', spent('e', 1, 0, 0, 0));
  talk.agent('a6', { agentType: 'odd | \u202ename' }, 'x', spent('f', 0, 0, 1, 0));
  assert.deepEqual(rows(r), [
    [null, 'orchestrator', 0, 100, 100, 1000, 20, 470],
    ['T-1', 'xf-reviewer', 2, 20, 100, 0, 1, 150],
    ['T-10', 'xf-implementer', 1, 10, 0, 0, 0, 10],
    ['unassigned', 'Explore', 1, 1, 0, 0, 0, 1],
    ['unassigned', 'agent', 1, 1, 0, 0, 0, 1],
    ['unassigned', 'odd |  name', 1, 0, 0, 1, 0, 0],
  ]);
  const text = r.ok('usage');
  assert.match(text, /an estimate/);
  assert.match(text, /^\| unassigned \| odd {4}name \| 1 \|/m, 'plain text that ends no cell');
  assert.match(text, /^\| {2}\| orchestrator \| {2}\| 100 \| 100 \| 1,000 \| 20 \| 74\.4% \|$/m);
  assert.match(text, /^\| T-1 \| xf-reviewer \| 2 \| 20 \| 100 \| 0 \| 1 \| 23\.7% \|$/m);
});

test('usage takes in the worktrees of this repository, and no neighbour of a like name', () => {
  const r = launched();
  const home = fs.realpathSync(r.dir);
  assert.match(r.ok('usage'), /cannot read the usage on this host/);
  assert.deepEqual(Object.keys(JSON.parse(r.ok('usage', '--json'))), ['missing']);
  worked(`${home}-other`).says(user('go'), spent('x', 5, 0, 0, 0));
  assert.match(r.ok('usage'), /^no usage since/);
  worked(path.join(home, '.xtremeflow', 'worktrees', 'T-1')).says(user('go'), spent('y', 7, 0, 0, 0));
  assert.deepEqual(rows(r), [[null, 'orchestrator', 0, 7, 0, 0, 0, 7]]);
});

test('usage leaves out what was last written before the initiative, and says what it could not read', () => {
  const r = launched();
  const home = fs.realpathSync(r.dir);
  const talk = worked(home);
  talk.says(user('go'), spent('x', 5, 0, 0, 0));
  const old = worked(home);
  old.says(user('go'), spent('y', 50, 0, 0, 0));
  fs.utimesSync(old.file, new Date(BEFORE), new Date(BEFORE));
  // Like a file that is too long for one string: reading it throws.
  fs.mkdirSync(path.join(path.dirname(talk.file), 'long.jsonl'));
  assert.deepEqual(rows(r), [[null, 'orchestrator', 0, 5, 0, 0, 0, 5]]);
  assert.equal(JSON.parse(r.ok('usage', '--json')).skipped, 1);
  assert.match(r.ok('usage'), /^Not counted: 1 file\(s\) that could not be read whole\.\nTokens since/);
});

test('usage knows its directory in any case on Windows', { skip: process.platform !== 'win32' }, () => {
  const r = launched();
  worked(fs.realpathSync(r.dir).toUpperCase()).says(user('go'), spent('x', 5, 0, 0, 0));
  assert.deepEqual(rows(r), [[null, 'orchestrator', 0, 5, 0, 0, 0, 5]]);
});
