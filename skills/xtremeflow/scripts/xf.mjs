#!/usr/bin/env node
// xf: the XtremeFlow state machine. It keeps the plan, gates, mandate and
// evidence of an initiative in .xtremeflow/<slug>/state.json and refuses any
// transition that breaks the workflow's rules. Zero dependencies, Node 20+.
//
// Run directly, this script only reads and writes .xtremeflow/: it executes
// nothing. Checks are executed through xf-run.mjs, so that a host can permit
// the bookkeeping here without permitting arbitrary commands.

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const STATUS = ['shaping', 'delivering', 'waiting-human', 'blocked', 'paused', 'done', 'cancelled'];
const TICKET_TYPE = ['build', 'qa', 'e2e', 'security', 'ops', 'docs'];
const GATE_KIND = ['launch', 'ship', 'scope', 'design', 'one-way-door', 'security', 'spend', 'quality', 'outward', 'production'];
const MANDATE = ['commit', 'push', 'open-pr', 'merge', 'tracker-write', 'companion-agents'];
const TRACK = ['standard', 'full'];
const RISK = ['normal', 'high', 'critical'];
const VERDICT = ['approve', 'changes', 'waived'];
const MOVES = {
  todo: ['in-progress', 'blocked', 'dropped'],
  'in-progress': ['in-review', 'todo', 'blocked', 'dropped'],
  'in-review': ['accepted', 'in-progress', 'blocked', 'dropped'],
  blocked: ['todo', 'in-progress', 'dropped'],
  accepted: [],
  dropped: ['todo'],
};
const PRE_LAUNCH = ['shaping', 'waiting-human', 'paused', 'cancelled'];
const CLOSED = ['done', 'cancelled'];
// Gates that hold the whole initiative: opening one makes it wait, resolving it ends the wait.
const WHOLE = ['launch', 'ship'];
const FLAGS = new Set(['json', 'all', 'approved', 'rejected', 'verbose', 'help']);
const LOG_LIMIT = 256 * 1024;
const TAIL_LINES = 40;

const USAGE = `xf <command> [--slug <initiative>] [--dir <repo>]

  init <slug> --title "..." [--track ${TRACK.join('|')}] [--risk ${RISK.join('|')}]
  set [--title ..] [--track ..] [--risk ..] [--tracker kind:project] [--parent ref]
      [--branch-model single|integration|trunk] [--base b] [--integration b] [--next ".."]
  status [--json]                    where the initiative stands
  set-status <${STATUS.join('|')}> [--next ".."]
             blocked, paused and cancelled need --next: why, and where to pick up
  ticket add <id> --title ".." [--type ${TICKET_TYPE.join('|')}] [--risk ..]
             [--deps a,b] [--files "glob,glob"] [--ref "#12"]
             a ticket without --files claims the whole tree, so it runs alone
  ticket edit <id> [same options as add] [--branch b]
  ticket set <id> <${Object.keys(MOVES).join('|')}> [--branch b] [--note ".."]
  ticket reopen <id> --note ".."     an accepted ticket turned out to be wrong
  next [--json]                      tickets that may start now
  review <ticket> <${VERDICT.join('|')}> --by <reviewer> --note "<findings and rulings>"
             waived records the human's decision: add --gate <id>, an approved gate that holds the ticket
  gate open <${GATE_KIND.join('|')}>
            --question ".." [--recommend ".."] [--blocks a,b|all]
            launch and ship hold the whole initiative: the status becomes waiting-human
  gate resolve <id> --approved|--rejected --by <human> --note "<their words>" [--link <tracker comment>]
            launch only: [--allow ${MANDATE.join(',')}] [--max-writers n] [--max-fix-cycles n]
            resolving the last open gate ends the wait
  can <action>                       exit 0 when the mandate allows the action
  decide "<decision>" --why "<reason>"
  evidence add --ticket <id> (--link url | --note "..") [--label name]
  evidence show --ticket <id> [--all]         markdown for the ticket comment
  check                              validate the whole state; exit 1 on problems
  context [--format antigravity]     summary of open initiatives, for session-start hooks
  guard [--format claude|codex|antigravity]   stop-hook: keep the delivery loop running
  sign                               pre-tool hook: a gate resolution must quote the human's answer
  help                               this list

xf-run --ticket <id> [--label name] [--cwd dir] [--verbose] [--slug ..] [--dir ..] -- <command...>
  Runs one check and records it as evidence; prints its last lines only on failure.
  A script of its own (xf-run.mjs), because it is the only one that executes a command.`;

// The usage text is the contract: an option it does not show is a typo, not a no-op.
const OPTIONS = new Set([...USAGE.matchAll(/--([a-z][a-z-]*)/g)].map(([, name]) => name)).add('help');

class XfError extends Error {}
const fail = (message) => {
  throw new XfError(message);
};
const now = () => new Date().toISOString();
const list = (value) => (value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const oneOf = (value, allowed, what) => (allowed.includes(value) ? value : fail(`${what} must be one of: ${allowed.join(', ')}`));
const latest = (items, key) => [...new Map(items.map((item) => [item[key], item])).values()];
const flat = (text) => String(text).toLowerCase().replace(/\s+/g, ' ').trim();

// The messages a person typed into a Claude Code session, from its transcript.
function humanMessages(file) {
  return fs.readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line);
      if (entry.type !== 'user' || entry.isMeta || entry.isSidechain || entry.isCompactSummary) return [];
      const content = entry.message.content;
      if (typeof content === 'string') return [{ at: entry.timestamp, text: content }];
      if (content.some((block) => block.type === 'tool_result')) return [];
      return [{ at: entry.timestamp, text: content.filter((block) => block.type === 'text').map((block) => block.text).join('\n') }];
    } catch {
      return [];
    }
  });
}
const say = (text) => process.stdout.write(`${text}\n`);

function parse(argv) {
  const cut = argv.indexOf('--');
  const own = cut < 0 ? argv : argv.slice(0, cut);
  const pos = [];
  const opts = {};
  for (let i = 0; i < own.length; i++) {
    if (!own[i].startsWith('--')) {
      pos.push(own[i]);
      continue;
    }
    const [name, inline] = own[i].slice(2).split(/=(.*)/s);
    if (!OPTIONS.has(name)) fail(`unknown option --${name}: \`xf help\` lists them`);
    opts[name] = FLAGS.has(name) || (inline ?? own[++i] ?? fail(`--${name} needs a value`));
  }
  return { pos, opts, rest: cut < 0 ? [] : argv.slice(cut + 1) };
}

// ---------- workspace ----------

// A ticket worktree lives under .xtremeflow/worktrees/: its state is the repository's around it.
function findRoot(start) {
  const from = path.resolve(start).split(`${path.sep}.xtremeflow${path.sep}`)[0];
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.xtremeflow')) || fs.existsSync(path.join(dir, '.git'))) return dir;
    if (dir === path.dirname(dir)) return from;
  }
}

const ws = (root, ...parts) => path.join(root, '.xtremeflow', ...parts);

// Hand-edited state may omit fields; fill the defaults the rules rely on.
function read(root, slug) {
  const file = ws(root, slug, 'state.json');
  let s;
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`cannot read ${file}: ${error.message}`);
  }
  s.mandate = { allows: [], maxWriters: 3, maxFixCycles: 2, ...s.mandate };
  s.tickets = (s.tickets ?? []).map((t) => ({ type: 'build', risk: 'normal', status: 'todo', reviews: 0, ...t, deps: t.deps ?? [], files: t.files ?? [], evidence: t.evidence ?? [], notes: t.notes ?? [] }));
  s.gates = (s.gates ?? []).map((g) => ({ ...g, blocks: g.blocks ?? [] }));
  s.decisions ??= [];
  return s;
}
const slugs = (root) =>
  fs.existsSync(ws(root)) ? fs.readdirSync(ws(root)).filter((dir) => fs.existsSync(ws(root, dir, 'state.json'))).sort() : [];

// A path under .xtremeflow to write to. A repository can bring symbolic links, or names in its state,
// that would lead a write somewhere else.
function own(root, ...parts) {
  let at = root;
  for (const part of ['.xtremeflow', ...parts]) {
    at = path.join(at, part);
    if (part === '..' || /[\\/]/.test(part) || fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink())
      fail(`xf writes only inside .xtremeflow, and ${at} is a symbolic link or leads out of it`);
  }
  return at;
}

// The one way to write a file under .xtremeflow.
function put(root, parts, data) {
  const file = own(root, ...parts);
  const temp = `${file}.${randomUUID()}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temp, data, { flag: 'wx' });
  fs.renameSync(temp, file);
  return file;
}

const write = (root, state) => put(root, [state.slug, 'state.json'], `${JSON.stringify({ ...state, updated: now() }, null, 2)}\n`);

function resolveSlug(root, wanted) {
  const all = slugs(root);
  if (wanted) return all.includes(wanted) ? wanted : fail(`no initiative "${wanted}" under ${ws(root)}`);
  const open = all.filter((slug) => !CLOSED.includes(read(root, slug).status));
  if (open.length === 1) return open[0];
  return fail(open.length ? `several initiatives are open (${open.join(', ')}): pass --slug` : 'no open initiative: xf init <slug> --title "..."');
}

// One xf process mutates a state file at a time; parallel xf-run calls queue here.
function update(root, slug, mutate) {
  const lock = own(root, slug, 'state.lock');
  for (let tries = 0; ; tries++) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx'));
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > 30_000) fs.rmSync(lock, { force: true });
      else if (tries > 400) fail('state.json is locked by another xf process');
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const state = read(root, slug);
    const result = mutate(state);
    write(root, state);
    return result;
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

// ---------- rules ----------

const ticketOf = (state, id) => state.tickets.find((t) => t.id === id) ?? fail(`no ticket "${id}"`);
const count = (state, status) => state.tickets.filter((t) => t.status === status).length;
const holds = (gate, id) => gate.blocks.includes('*') || gate.blocks.includes(id);
const holding = (state, id) => state.gates.filter((g) => g.status === 'open' && holds(g, id));
const launched = (state) => state.gates.some((g) => g.kind === 'launch' && g.status === 'approved');
// The ship approval that counts is the latest ship gate's, and only until a ticket goes back to work.
const shipped = (state) => {
  const gate = state.gates.findLast((g) => g.kind === 'ship');
  return gate?.status === 'approved' && !state.tickets.some((t) => t.started > gate.at);
};
const unsettled = (state) => {
  const open = state.tickets.filter((t) => !['accepted', 'dropped'].includes(t.status)).map((t) => t.id);
  return open.length ? [`tickets still open: ${open.join(', ')}`] : [];
};
// A ticket owns its files from the moment work starts until it is accepted.
// A dependency that was dropped will never be accepted: the plan must be changed around it.
const orphans = (state) => state.tickets.filter((t) => !['accepted', 'dropped'].includes(t.status))
  .flatMap((t) => t.deps.filter((d) => state.tickets.find((x) => x.id === d)?.status === 'dropped').map((d) => `${t.id} depends on ${d}, which was dropped: xf ticket edit ${t.id} --deps "<the rest>", or drop it too`));
const owners = (state) => state.tickets.filter((t) => ['in-progress', 'in-review'].includes(t.status));
// Proof counts from the moment work last started: a fix or a reopen makes earlier evidence stale.
const fresh = (ticket) => ticket.evidence.filter((e) => e.at > (ticket.started ?? ''));
// Two claims overlap when one glob's fixed prefix contains the other's. No claim is a claim on everything.
const stems = (ticket) => (ticket.files.length ? ticket.files.map((glob) => glob.split('*')[0]) : ['']);
const overlap = (a, b) => stems(a).some((x) => stems(b).some((y) => x.startsWith(y) || y.startsWith(x)));

function free(state, t) {
  const gates = holding(state, t.id);
  if (gates.length) fail(`${t.id} is held by open gate ${gates.map((g) => g.id).join(', ')}`);
}

function cycle(tickets) {
  const deps = new Map(tickets.map((t) => [t.id, t.deps]));
  const seen = new Map();
  const visit = (id, trail) => {
    if (!deps.has(id) || seen.get(id) === 'done') return null;
    if (seen.get(id) === 'open') return [...trail.slice(trail.indexOf(id)), id];
    seen.set(id, 'open');
    for (const dep of deps.get(id)) {
      const found = visit(dep, [...trail, id]);
      if (found) return found;
    }
    seen.set(id, 'done');
    return null;
  };
  for (const id of deps.keys()) {
    const found = visit(id, []);
    if (found) return found;
  }
  return null;
}

function graphProblems(state) {
  const ids = new Set(state.tickets.map((t) => t.id));
  const problems = state.tickets.flatMap((t) => t.deps.filter((d) => !ids.has(d)).map((d) => `${t.id} depends on unknown ticket ${d}`));
  const loop = cycle(state.tickets);
  if (loop) problems.push(`dependency cycle: ${loop.join(' -> ')}`);
  return problems;
}
const planProblems = (state) => [...(state.tickets.length ? [] : ['the plan has no tickets yet: xf ticket add ...']), ...graphProblems(state)];

// Why a ticket cannot be accepted yet, or null. Since its work last started, the latest run of
// every check must have passed, and no reviewer's latest verdict may still ask for changes.
function unproven(ticket) {
  const proof = fresh(ticket);
  const runs = latest(proof.filter((e) => e.kind === 'run'), 'label');
  const failing = runs.filter((e) => e.exit !== 0).map((e) => e.label);
  if (failing.length) return `its latest run of "${failing.join('", "')}" failed`;
  if (!runs.length && ticket.type !== 'docs') return 'it has no passing run since its work last started: record its checks with xf-run';
  const reviews = latest(proof.filter((e) => e.kind === 'review'), 'by');
  if (!reviews.length) return `it has no review since its work last started: xf review ${ticket.id} approve|changes --by <reviewer> --note "..."`;
  const against = reviews.filter((e) => e.verdict === 'changes').map((e) => e.by);
  return against.length ? `${against.join(', ')} asked for changes` : null;
}

// Which todo tickets may start now, and why the others must wait.
function schedule(state) {
  const done = new Set(state.tickets.filter((t) => t.status === 'accepted').map((t) => t.id));
  const start = [];
  const wait = [];
  for (const t of state.tickets.filter((x) => x.status === 'todo')) {
    const missing = t.deps.filter((d) => !done.has(d)).map((d) => (state.tickets.find((x) => x.id === d)?.status === 'dropped' ? `${d} (dropped)` : d));
    const gates = holding(state, t.id);
    const clash = [...owners(state), ...start].find((other) => overlap(t, other));
    if (missing.length) wait.push({ id: t.id, why: `waits for ${missing.join(', ')}` });
    else if (gates.length) wait.push({ id: t.id, why: `held by gate ${gates.map((g) => g.id).join(', ')}` });
    else if (clash) wait.push({ id: t.id, why: `shares files with ${clash.id}` });
    else if (count(state, 'in-progress') + start.length >= state.mandate.maxWriters) wait.push({ id: t.id, why: 'writer limit reached' });
    else start.push(t);
  }
  return { start, wait };
}

// Puts a ticket to work, or back to work. A ticket goes back at most maxFixCycles times
// without the human, whether it returns from review or is reopened after acceptance.
function start(state, t) {
  if (state.status !== 'delivering') fail(`work starts only while the initiative is delivering (now: ${state.status})`);
  const missing = t.deps.filter((d) => ticketOf(state, d).status !== 'accepted');
  if (missing.length) fail(`${t.id} waits for ${missing.join(', ')}`);
  free(state, t);
  const clash = owners(state).find((other) => other !== t && overlap(t, other));
  if (clash) fail(`${t.id} shares files with ${clash.id}, which is ${clash.status}: one writer per file set`);
  if (count(state, 'in-progress') >= state.mandate.maxWriters) fail(`writer limit reached (${state.mandate.maxWriters})`);
  const extended = state.gates.filter((g) => g.kind === 'quality' && g.status === 'approved' && holds(g, t.id)).length;
  if (t.reviews > state.mandate.maxFixCycles + extended)
    fail(`${t.id} has used its ${state.mandate.maxFixCycles} fix cycles: raise a quality gate (xf gate open quality --blocks ${t.id} --question "...")`);
  t.status = 'in-progress';
  t.started = now();
}

function moveTicket(state, t, to, opts) {
  oneOf(to, Object.keys(MOVES), 'ticket status');
  if (t.status === 'accepted') fail(`${t.id} is accepted: use \`xf ticket reopen ${t.id} --note "..."\` if it turned out to be wrong`);
  if (!MOVES[t.status].includes(to)) fail(`${t.id} cannot go from ${t.status} to ${to} (allowed: ${MOVES[t.status].join(', ')})`);
  if (to === 'dropped' && !opts.note) fail('dropping a ticket needs --note "<why>"');
  if (to === 'in-progress') return start(state, t);
  if (to === 'in-review') t.reviews += 1;
  if (to === 'accepted') {
    free(state, t);
    const problem = unproven(t);
    if (problem) fail(`${t.id} cannot be accepted: ${problem}`);
  }
  t.status = to;
}

function moveInitiative(state, to, opts = {}) {
  oneOf(to, STATUS, 'status');
  if (!PRE_LAUNCH.includes(to) && !launched(state))
    fail('nothing past shaping without an approved launch gate: xf gate open launch --question "...", then xf gate resolve <id> --approved --by <human> --note "<their words>"');
  if (to === 'delivering' && planProblems(state).length) fail(planProblems(state).join('; '));
  const open = state.gates.filter((g) => g.status === 'open');
  if (to === 'cancelled' && open.length) fail(`resolve the open gates first (${open.map((g) => g.id).join(', ')}): their answer is part of the record`);
  if (to === 'delivering' && open.some((g) => WHOLE.includes(g.kind))) fail(`the ${open.find((g) => WHOLE.includes(g.kind)).kind} gate is still open: its resolution ends the wait`);
  if (to === 'waiting-human' && !state.gates.some((g) => g.status === 'open'))
    fail('waiting-human needs an open gate that says what the human must decide: xf gate open <kind> --question "..."');
  if (['blocked', 'paused', 'cancelled'].includes(to) && !opts.next) fail(`${to} needs --next "<why, and what would let the work go on>"`);
  if (to === 'done') {
    if (unsettled(state).length) fail(unsettled(state)[0]);
    if (!shipped(state)) fail('done needs a ship gate approved after the last ticket went back to work: xf gate open ship --question "..."');
  }
  state.status = to;
  state.next = opts.next ?? null;
}

// ---------- views ----------

// What the state itself says should happen now, shown when the orchestrator left no note of its own.
function nextStep(state) {
  if (state.status === 'shaping') return 'Shape the work, then open the launch gate';
  if (state.status === 'waiting-human') return 'Wait for the human to resolve the open gate';
  if (state.status !== 'delivering') return null;
  if (unsettled(state).length) return 'Run the deliver loop: start what `xf next` lists';
  if (shipped(state)) return 'The ship gate is approved: merge as the mandate allows, close out, then `xf set-status done`';
  const ship = state.gates.findLast((g) => g.kind === 'ship');
  if (ship?.status === 'rejected') return `The ship gate was rejected${ship.note ? ` ("${ship.note}")` : ''}: act on that, then open a new one`;
  return 'Every ticket is settled: finish the whole-diff review and the pull request, then open the ship gate';
}

function summary(state) {
  const live = state.tickets.filter((t) => t.status !== 'dropped');
  const { start, wait } = schedule(state);
  const open = state.gates.filter((g) => g.status === 'open');
  const m = state.mandate;
  const width = Math.max(4, ...live.map((t) => t.id.length));
  const next = state.next ?? nextStep(state);
  return [
    `${state.slug}: ${state.title}`,
    `status: ${state.status} | track: ${state.track} | risk: ${state.risk}${state.tracker ? ` | tracker: ${state.tracker}` : ''}`,
    `tickets: ${count(state, 'accepted')}/${live.length} accepted, ${count(state, 'in-progress')} in progress, ${count(state, 'in-review')} in review, ${count(state, 'blocked')} blocked`,
    ...live.map((t) => `  ${t.id.padEnd(width)}  ${t.status.padEnd(11)}  ${t.type.padEnd(8)}  ${t.title}${t.ref ? `  (${t.ref})` : ''}`),
    ...(state.status === 'delivering' ? [`start now: ${start.map((t) => t.id).join(', ') || 'nothing'}`, ...wait.map((w) => `  ${w.id} ${w.why}`)] : []),
    ...open.map((g) => `gate ${g.id} ${g.kind} (open${g.blocks.length ? `, holds ${g.blocks.join(', ')}` : ''}): ${g.question}`),
    `mandate: ${m.allows.join(', ') || 'no outward action'} | writers <= ${m.maxWriters} | fix cycles <= ${m.maxFixCycles}${m.approvedBy ? ` | approved by ${m.approvedBy}` : ''}`,
    ...(next ? [`next: ${next}`] : []),
  ].join('\n');
}

// The ticket's current proof as markdown; with `all`, its whole history.
function evidenceTable(ticket, all) {
  const of = (kind, key) => {
    const items = (all ? ticket.evidence : fresh(ticket)).filter((e) => e.kind === kind);
    return all || !key ? items : latest(items, key);
  };
  const cell = (text) => String(text).replace(/\|/g, '\\|');
  const runs = of('run', 'label').map((e) => `| ${cell(e.label)} | \`${cell(e.cmd)}\` | ${e.exit === 0 ? 'pass' : `FAIL (exit ${e.exit})`} | ${(e.ms / 1000).toFixed(1)}s | ${e.sha}${e.dirty ? ' +uncommitted' : ''} |`);
  return [
    ...(runs.length ? ['| Check | Command | Result | Time | Commit |', '|---|---|---|---|---|', ...runs, ''] : []),
    ...of('review', 'by').map((e) => `- Review by ${e.by}: ${e.verdict}${e.gate ? ` at gate ${e.gate}` : ''}. ${e.text}`),
    ...[...of('link'), ...of('note')].map((e) => `- ${e.label ? `${e.label}: ` : ''}${e.url ?? e.text}`),
  ].join('\n').trimEnd();
}

// ---------- commands ----------

const commands = {
  init({ root, pos, opts }) {
    const slug = pos[0];
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug ?? '')) fail('slug must be lowercase letters, digits and hyphens');
    if (!opts.title) fail('init needs --title "..."');
    if (fs.existsSync(ws(root, slug, 'state.json'))) fail(`initiative "${slug}" already exists`);
    if (!fs.existsSync(ws(root, '.gitignore'))) put(root, ['.gitignore'], '*\n');
    write(root, {
      schema: 1,
      slug,
      title: opts.title,
      status: 'shaping',
      track: oneOf(opts.track ?? 'full', TRACK, 'track'),
      risk: oneOf(opts.risk ?? 'normal', RISK, 'risk'),
      created: now(),
      tracker: null,
      parent: null,
      branch: null,
      mandate: { allows: [], maxWriters: 3, maxFixCycles: 2 },
      tickets: [],
      gates: [],
      decisions: [],
      next: null,
    });
    say(ws(root, slug, 'state.json'));
  },

  set({ root, slug, opts }) {
    update(root, slug, (s) => {
      if (opts.title) s.title = opts.title;
      if (opts.track) s.track = oneOf(opts.track, TRACK, 'track');
      if (opts.risk) s.risk = oneOf(opts.risk, RISK, 'risk');
      if (opts.tracker) s.tracker = opts.tracker;
      if (opts.parent) s.parent = opts.parent;
      if (opts.next) s.next = opts.next;
      if (opts['branch-model'] || opts.base || opts.integration)
        s.branch = {
          ...s.branch,
          ...(opts['branch-model'] && { model: oneOf(opts['branch-model'], ['single', 'integration', 'trunk'], 'branch model') }),
          ...(opts.base && { base: opts.base }),
          ...(opts.integration && { integration: opts.integration }),
        };
    });
  },

  status({ root, slug, opts }) {
    const state = read(root, slug);
    if (!opts.json) return say(summary(state));
    const { start, wait } = schedule(state);
    say(JSON.stringify({ ...state, startNow: start.map((t) => t.id), waiting: wait }, null, 2));
  },

  'set-status'({ root, slug, pos, opts }) {
    update(root, slug, (s) => moveInitiative(s, pos[0], opts));
    say(`${slug}: ${pos[0]}`);
  },

  ticket({ root, slug, pos, opts }) {
    const [action, id, to] = pos;
    if (!['add', 'edit', 'set', 'reopen'].includes(action) || !id) fail('usage: xf ticket add|edit|set|reopen <id> ...');
    update(root, slug, (s) => {
      if (action === 'add') {
        if (!/^[A-Za-z0-9][\w.-]*$/.test(id)) fail('ticket id must be letters, digits, dot, dash or underscore');
        if (s.tickets.some((t) => t.id === id)) fail(`ticket ${id} already exists`);
        if (!opts.title) fail('ticket add needs --title "..."');
        s.tickets.push({ id, title: opts.title, type: 'build', risk: 'normal', deps: [], files: [], status: 'todo', ref: null, branch: null, reviews: 0, evidence: [], notes: [] });
      }
      const t = ticketOf(s, id);
      if (action === 'add' || action === 'edit') {
        if (opts.title) t.title = opts.title;
        if (opts.type) t.type = oneOf(opts.type, TICKET_TYPE, 'ticket type');
        if (opts.risk) t.risk = oneOf(opts.risk, RISK, 'risk');
        if (opts.deps !== undefined) t.deps = list(opts.deps);
        if (opts.files !== undefined) t.files = list(opts.files);
        if (t.deps.includes(id)) fail(`${id} cannot depend on itself`);
        const loop = cycle(s.tickets);
        if (loop) fail(`dependency cycle: ${loop.join(' -> ')}`);
      }
      if (action === 'set') moveTicket(s, t, to, opts);
      if (action === 'reopen') {
        if (t.status !== 'accepted') fail(`${id} is not accepted`);
        if (!opts.note) fail('reopening needs --note "<what was wrong>"');
        start(s, t);
      }
      if (opts.ref) t.ref = opts.ref;
      if (opts.branch) t.branch = opts.branch;
      if (opts.note) t.notes.push({ at: now(), text: opts.note });
      say(`${t.id}: ${t.status}`);
    });
  },

  next({ root, slug, opts }) {
    const state = read(root, slug);
    const { start, wait } = schedule(state);
    if (opts.json) return say(JSON.stringify({ status: state.status, start: start.map((t) => t.id), wait }, null, 2));
    if (state.status !== 'delivering') say(`(initiative is ${state.status}; tickets start only while delivering)`);
    say(start.length ? start.map((t) => `start ${t.id}  [${t.type}, ${t.risk}]  ${t.title}`).join('\n') : 'nothing can start now');
    for (const w of wait) say(`wait  ${w.id}  ${w.why}`);
  },

  review({ root, slug, pos, opts }) {
    const [id, verdict] = pos;
    if (!id || !VERDICT.includes(verdict) || !opts.by || !opts.note) fail(`usage: xf review <ticket> ${VERDICT.join('|')} --by <reviewer> --note "<findings and rulings>"`);
    update(root, slug, (s) => {
      const t = ticketOf(s, id);
      if (t.status !== 'in-review') fail(`${id} is ${t.status}: a verdict is recorded while the ticket is in review`);
      if (verdict === 'waived' && !s.gates.some((g) => g.id === opts.gate && g.status === 'approved' && holds(g, id)))
        fail(`only the human waives a finding: --gate <id> must name an approved gate that holds ${id}`);
      t.evidence.push({ kind: 'review', by: opts.by, verdict, text: opts.note, gate: opts.gate, at: now() });
    });
    say(`${id}: ${verdict} by ${opts.by}`);
  },

  gate({ root, slug, pos, opts }) {
    const [action, target] = pos;
    update(root, slug, (s) => {
      if (action === 'open') {
        oneOf(target, GATE_KIND, 'gate kind');
        if (!opts.question) fail('a gate needs --question "<the decision the human must make>"');
        const blocks = opts.blocks === 'all' ? ['*'] : list(opts.blocks).map((id) => ticketOf(s, id).id);
        const whole = WHOLE.includes(target);
        if (whole && s.gates.some((g) => g.kind === target && g.status === 'open')) fail(`a ${target} gate is already open`);
        const problems = target === 'launch' ? planProblems(s) : target === 'ship' ? [...(launched(s) ? [] : ['the ship gate follows an approved launch gate']), ...unsettled(s)] : [];
        if (problems.length) fail(problems.join('; '));
        const gate = { id: `G-${String(s.gates.length + 1).padStart(2, '0')}`, kind: target, question: opts.question, recommend: opts.recommend ?? null, blocks, status: 'open', opened: now(), by: null, at: null, note: null };
        s.gates.push(gate);
        if (whole) moveInitiative(s, 'waiting-human');
        return say(whole ? `${gate.id}\nstatus: ${s.status}` : gate.id);
      }
      if (action !== 'resolve') fail('usage: xf gate open <kind> ... | xf gate resolve <id> --approved|--rejected --by <human> --note "<their words>"');
      const gate = s.gates.find((g) => g.id === target) ?? fail(`no gate "${target}"`);
      if (gate.status !== 'open') fail(`${gate.id} is already ${gate.status}`);
      if (Boolean(opts.approved) === Boolean(opts.rejected)) fail('pass exactly one of --approved or --rejected');
      if (!opts.by) fail('record who decided: --by <human>. Only a human resolves a gate.');
      if (!opts.note) fail('quote the human\'s answer: --note "<their words>"');
      const mandateOpts = ['allow', 'max-writers', 'max-fix-cycles'].filter((name) => opts[name] !== undefined);
      if (mandateOpts.length && !(gate.kind === 'launch' && opts.approved))
        fail(`--${mandateOpts[0]} sets the mandate, which only an approved launch gate does: to widen it, open another launch gate`);
      Object.assign(gate, { status: opts.approved ? 'approved' : 'rejected', by: opts.by, at: now(), note: opts.note ?? null, link: opts.link ?? null });
      const lines = [`${gate.id}: ${gate.status} by ${gate.by}`];
      if (gate.kind === 'launch' && opts.approved) {
        const limit = (value, fallback) => (value === undefined ? fallback : Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : fail('limits must be positive integers'));
        const allows = list(opts.allow).map((action) => oneOf(action, MANDATE, 'mandate action'));
        s.mandate = { allows, maxWriters: limit(opts['max-writers'], s.mandate.maxWriters), maxFixCycles: limit(opts['max-fix-cycles'], s.mandate.maxFixCycles), approvedBy: opts.by, approvedAt: gate.at };
        lines.push(`mandate: ${allows.join(', ') || 'no outward action'}`);
      }
      if (s.status === 'waiting-human' && !s.gates.some((g) => g.status === 'open')) {
        moveInitiative(s, launched(s) ? 'delivering' : 'shaping');
        lines.push(`status: ${s.status}`);
      }
      say(lines.join('\n'));
    });
  },

  can({ root, slug, pos }) {
    const action = oneOf(pos[0], MANDATE, 'action');
    if (read(root, slug).mandate.allows.includes(action)) return say(`yes: the mandate allows ${action}`);
    fail(`the mandate does not allow ${action}: raise an outward gate (xf gate open outward --question "...")`);
  },

  decide({ root, slug, pos, opts }) {
    if (!pos[0] || !opts.why) fail('usage: xf decide "<decision>" --why "<reason>"');
    update(root, slug, (s) => s.decisions.push({ at: now(), decision: pos[0], why: opts.why }));
  },

  async run({ root, slug, opts, rest, exec }) {
    if (!exec) fail(`checks run through their own script, which hosts permit separately: node "${path.join(path.dirname(SELF), 'xf-run.mjs')}" --ticket <id> -- <command...>`);
    if (!rest.length || !opts.ticket) fail('usage: xf-run --ticket <id> [--label name] [--cwd dir] [--verbose] -- <command...>');
    ticketOf(read(root, slug), opts.ticket);
    const cwd = path.resolve(opts.cwd ?? process.cwd());
    const quoted = rest.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ');
    const label = opts.label ?? quoted;
    const started = Date.now();
    const chunks = [];
    const exit = await new Promise((resolve) => {
      const io = { cwd, stdio: ['ignore', 'pipe', 'pipe'] };
      const child = process.platform === 'win32' ? spawn(quoted, { ...io, shell: true }) : spawn(rest[0], rest.slice(1), io);
      // An interrupted check is still a result: pass the signal on and record what happened.
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
      for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]])
        stream.on('data', (data) => {
          if (opts.verbose) out.write(data);
          chunks.push(data);
        });
      child.on('error', (error) => {
        chunks.push(Buffer.from(`${error.message}\n`));
        resolve(127);
      });
      child.on('close', (code) => resolve(code ?? 1));
    });
    const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout?.trim() ?? '';
    const name = `${now().replace(/[:.]/g, '-')}-${label.replace(/[^\w.-]+/g, '-').slice(0, 40)}.log`;
    const output = Buffer.concat(chunks).subarray(-LOG_LIMIT);
    const log = put(root, [slug, 'evidence', opts.ticket, name], output);
    if (exit !== 0 && !opts.verbose) process.stderr.write(`${output.toString().trimEnd().split('\n').slice(-TAIL_LINES).join('\n')}\n`);
    update(root, slug, (s) =>
      ticketOf(s, opts.ticket).evidence.push({ kind: 'run', label, cmd: quoted, exit, ms: Date.now() - started, sha: git('rev-parse', '--short', 'HEAD') || 'no-git', dirty: Boolean(git('status', '--porcelain')), at: now(), log: path.relative(root, log) }),
    );
    process.stderr.write(`xf: recorded "${label}" for ${opts.ticket}: ${exit === 0 ? 'pass' : `FAIL (exit ${exit})`} (${path.relative(root, log)})\n`);
    process.exitCode = exit;
  },

  evidence({ root, slug, pos, opts }) {
    if (pos[0] === 'show') return say(evidenceTable(ticketOf(read(root, slug), opts.ticket), opts.all) || '(no evidence yet)');
    if (pos[0] !== 'add' || (!opts.link && !opts.note)) fail('usage: xf evidence add --ticket <id> (--link url | --note "..") [--label name] | xf evidence show --ticket <id> [--all]');
    update(root, slug, (s) =>
      ticketOf(s, opts.ticket).evidence.push(opts.link ? { kind: 'link', label: opts.label ?? null, url: opts.link, at: now() } : { kind: 'note', label: opts.label ?? null, text: opts.note, at: now() }),
    );
  },

  check({ root, slug }) {
    const s = read(root, slug);
    const ids = s.tickets.map((t) => t.id);
    const problems = [
      ...graphProblems(s),
      ...orphans(s),
      ...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `duplicate ticket id ${id}`),
      ...s.tickets.filter((t) => t.status === 'accepted' && unproven(t)).map((t) => `${t.id} is accepted but ${unproven(t)}`),
      ...owners(s).flatMap((a, i, all) => all.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.id} and ${b.id} are in flight on the same files`)),
      ...s.gates.flatMap((g) => g.blocks.filter((id) => id !== '*' && !ids.includes(id)).map((id) => `gate ${g.id} holds unknown ticket ${id}`)),
      ...(STATUS.includes(s.status) ? [] : [`unknown status "${s.status}"`]),
      ...(count(s, 'in-progress') > s.mandate.maxWriters ? [`${count(s, 'in-progress')} writers exceed the limit of ${s.mandate.maxWriters}`] : []),
      ...(!PRE_LAUNCH.includes(s.status) && !launched(s) ? [`status is ${s.status} without an approved launch gate`] : []),
      ...(s.status === 'shaping' && s.tickets.some((t) => t.status !== 'todo') ? ['tickets have moved while the initiative is still shaping'] : []),
      ...(s.status === 'waiting-human' && !s.gates.some((g) => g.status === 'open') ? ['waiting-human without an open gate'] : []),
      ...(s.status === 'done' ? [...unsettled(s).map((problem) => `done, but ${problem}`), ...(shipped(s) ? [] : ['done without a standing ship approval'])] : []),
    ];
    if (problems.length) fail(`${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    say(`${slug}: state is consistent`);
  },

  context({ root, opts }) {
    const open = slugs(root).flatMap((slug) => {
      try {
        return [read(root, slug)];
      } catch (error) {
        return [{ slug, broken: error.message }];
      }
    }).filter((s) => !CLOSED.includes(s.status));
    if (!open.length) return;
    const text = [
      'XtremeFlow has unfinished work in this repository. Read the state before doing anything else:',
      ...open.map((s) => (s.broken ? `\n${s.slug}: ${s.broken}` : `\n${summary(s)}\nstate: ${path.relative(root, ws(root, s.slug, 'state.json'))}`)),
      `\nState commands: node "${SELF}" help`,
    ].join('\n');
    say(opts.format === 'antigravity' ? JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] }) : text);
  },

  // Stop hook. Blocks the stop while a delivering initiative still has work the
  // orchestrator can do, unless the last block produced no progress at all.
  guard({ opts }) {
    try {
      if ((process.env.XTREMEFLOW_GUARD ?? '').toLowerCase() === 'off') return;
      let input = {};
      try {
        input = process.stdin.isTTY ? {} : JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
      } catch {}
      const root = findRoot(input.cwd ?? process.cwd());
      const waitingOnWorkers = input.background_tasks?.length > 0 || input.fullyIdle === false;
      const continued = Boolean(input.stop_hook_active ?? input.continuationActive);
      for (const slug of slugs(root)) {
        const s = read(root, slug);
        if (s.status !== 'delivering') continue;
        const { start } = schedule(s);
        const moving = owners(s);
        const settled = !unsettled(s).length;
        const stuck = !start.length && !moving.length && !settled;
        if (!start.length && !stuck && waitingOnWorkers) continue;
        const marker = ws(root, slug, '.guard.json');
        const print = JSON.stringify([s.tickets.map((t) => [t.id, t.status, t.reviews, t.evidence.length]), s.gates.map((g) => g.status)]);
        if (continued && fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === print) continue;
        put(root, [slug, '.guard.json'], print);
        const reason = [
          `XtremeFlow: "${s.title}" is still delivering (${count(s, 'accepted')}/${s.tickets.filter((t) => t.status !== 'dropped').length} tickets accepted). Keep the loop running.`,
          start.length ? `Start now: ${start.map((t) => t.id).join(', ')}.` : '',
          moving.length ? `In flight: ${moving.map((t) => `${t.id} (${t.status})`).join(', ')}.` : '',
          settled ? `${nextStep(s)}.` : '',
          stuck ? 'No ticket can proceed (held by a gate, blocked, or waiting on blocked work): the state must say so.' : '',
          `To stop instead, record why: node "${SELF}" set-status paused --next "<where to pick up>" (blocked for an obstacle; waiting-human needs an open gate).`,
        ].filter(Boolean).join(' ');
        return say(JSON.stringify({ decision: opts.format === 'antigravity' ? 'continue' : 'block', reason }));
      }
    } catch {
      // A guard must never break the host: on any error, let the stop through.
    }
  },

  // Pre-tool hook (Claude Code). A gate is resolved with the human's answer: the
  // resolution must quote words they sent after the gate opened, as the session
  // transcript shows them. The state file holds every approval, so only xf writes it.
  sign() {
    try {
      const input = process.stdin.isTTY ? {} : JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
      const { command = '', file_path = '' } = input.tool_input ?? {};
      const decide = (permissionDecision, permissionDecisionReason) =>
        say(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } }));
      if (/\.xtremeflow[\\/].+[\\/]state\.json$/.test(file_path)) return decide('ask', 'XtremeFlow: the state file holds your approvals; only xf writes it.');
      const id = command.match(/\bxf\b.*\bgate\s+resolve\s+(G-\d+)/s)?.[1];
      if (!id || /--link[= ]/.test(command) || !input.transcript_path) return;
      const root = findRoot(input.cwd ?? process.cwd());
      const gate = slugs(root).flatMap((slug) => read(root, slug).gates).find((g) => g.id === id && g.status === 'open');
      if (!gate) return;
      const note = flat(command.match(/--note[= ](["'])(.*?)\1/s)?.[2] ?? '');
      const answers = humanMessages(input.transcript_path).filter((m) => m.at > gate.opened);
      if (note && answers.some((m) => flat(m.text).includes(note))) return;
      decide('deny', answers.length
        ? `XtremeFlow: resolve ${id} with the human's answer, quoted from what they sent after it opened: --note "<their words>". An answer given in the tracker: --link <comment url>.`
        : `XtremeFlow: the human has not answered ${id} yet. Present the request and end your turn; their reply resolves it.`);
    } catch {
      // Like the guard, never break the host.
    }
  },

  help() {
    say(USAGE);
  },
};

async function main(argv, exec) {
  const { pos: [name = 'help', ...pos], opts, rest } = parse(argv);
  const command = opts.help ? commands.help : Object.hasOwn(commands, name) ? commands[name] : fail(`unknown command "${name}"\n\n${USAGE}`);
  const root = findRoot(opts.dir ?? process.cwd());
  const needsSlug = command !== commands.help && !['init', 'context', 'guard', 'sign'].includes(name);
  await command({ root, pos, opts, rest, exec, slug: needsSlug ? resolveSlug(root, opts.slug) : undefined });
}

// `exec` is set only by xf-run.mjs: it is what allows a command to be executed.
export function cli(argv, { exec = false } = {}) {
  return main(argv, exec).catch((error) => {
    if (!(error instanceof XfError)) throw error;
    process.stderr.write(`xf: ${error.message}\n`);
    process.exitCode = 1;
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === SELF) cli(process.argv.slice(2));
