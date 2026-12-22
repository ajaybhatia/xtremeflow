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
import os from 'node:os';
import path from 'node:path';
import { isatty } from 'node:tty';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const STATUS = ['shaping', 'delivering', 'waiting-human', 'blocked', 'paused', 'done', 'cancelled'];
const TICKET_TYPE = ['build', 'qa', 'e2e', 'security', 'ops', 'docs'];
const GATE_KIND = ['launch', 'ship', 'scope', 'design', 'one-way-door', 'security', 'spend', 'quality', 'outward', 'production'];
// What an approver may decide for a human who is away. Every other kind waits for them.
const PROXY_KIND = ['launch', 'scope', 'design', 'quality'];
const MANDATE = ['commit', 'push', 'open-pr', 'merge', 'tracker-write', 'companion-agents'];
// What a human who leaves can leave to the loop. The merge waits for them.
const LEAVABLE = MANDATE.filter((action) => action !== 'merge');
// Every text the loop posts carries this line, so that its own words never pass for an answer.
const POSTED = '<!-- xtremeflow -->';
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
const SETTLED = ['accepted', 'dropped'];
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
             waived records the human's decision: add --gate <id>, a security or quality gate that holds
             the ticket, opened after that reviewer's latest finding, which they approved
  gate open <${GATE_KIND.join('|')}>
            --question ".." [--recommend ".."] [--blocks a,b|all]
            launch and ship hold the whole initiative: the status becomes waiting-human
  gate resolve <id> --approved|--rejected --by <human> --note "<their words>" [--link <tracker comment>]
            launch only: [--allow ${MANDATE.join(',')}] [--max-writers n] [--max-fix-cycles n]
            resolving the last open gate ends the wait
            in Claude Code the answer is looked up in the conversation
  gate resolve <id> --proxy xf-approver --note "<why>"
            while the human is away: applies what xf-approver ruled on a ${PROXY_KIND.join(', ')} gate
  away ask --by <human> --until <ISO date or time> [--allow ${LEAVABLE.join(',')}]
            prints the terms to show the human, word for word; asking again replaces them
  away start --note "<their words>"  their answer to the terms: an approver now decides for them
  away end                           the human is back: they have sent a message since they left
  away report                        markdown: what waits, what was decided, the tickets
  can <action>                       exit 0 when the mandate allows the action
  decide "<decision>" --why "<reason>"
  evidence add --ticket <id> (--link url | --note "..") [--label name]
  evidence show --ticket <id> [--all]         markdown for the ticket comment
  check                              validate the whole state; exit 1 on problems
  context [--format antigravity]     summary of open initiatives, for session-start hooks
  guard [--format claude|codex|antigravity]   stop-hook: keep the delivery loop running
  sign                               pre-tool hook: keep other hands off the state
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
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const howSure = (checked) => (checked ? 'checked against the conversation' : 'not checked: no conversation to check against');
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
  return climb(from, ['.xtremeflow', '.git']) ?? from;
}

// The nearest directory, going up, that holds one of these names.
function climb(from, names) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (names.some((name) => fs.existsSync(path.join(dir, name)))) return dir;
    if (dir === path.dirname(dir)) return null;
  }
}

const ws = (root, ...parts) => path.join(root, '.xtremeflow', ...parts);

// The paths in a git index, versions 2 to 4, for one size of object id; null when the layout does not
// add up to the end of the file. xf executes nothing, so it cannot ask git.
function indexPaths(index, idSize) {
  const version = index.readUInt32BE(4);
  if (index.toString('latin1', 0, 4) !== 'DIRC' || version < 2 || version > 4) return null;
  const paths = [];
  let at = 12;
  let name = '';
  for (let left = index.readUInt32BE(8); left > 0; left--) {
    const entry = at;
    at += 40 + idSize;
    if (at + 2 > index.length) return null;
    at += index.readUInt16BE(at) & 0x4000 ? 4 : 2;
    let kept = 0;
    // Version 4 stores how many bytes to drop from the path before, as a varint, then the rest.
    if (version === 4) {
      let dropped = index[at] & 127;
      while (index[at++] & 128) dropped = ((dropped + 1) << 7) + (index[at] & 127);
      kept = name.length - dropped;
    }
    const nul = index.indexOf(0, at);
    if (nul < 0) return null;
    name = name.slice(0, kept) + index.toString('latin1', at, nul);
    paths.push(name);
    at = version === 4 ? nul + 1 : entry + ((nul - entry + 8) & ~7);
  }
  while (at < index.length - idSize) {
    if (index.toString('latin1', at, at + 4) === 'link') fail('the index is split. Turn core.splitIndex off, then run: git update-index --no-split-index');
    at += 8 + index.readUInt32BE(at + 4);
  }
  return at === index.length - idSize ? paths : null;
}

// Why the state here cannot be trusted, or null. xf ignores its folder in git, so state that git
// tracks came with the repository: someone else wrote its approvals. The text is fixed, because
// whatever that folder holds must not reach the agent.
function untrusted(root) {
  if (!fs.existsSync(ws(root))) return null;
  try {
    const here = fs.realpathSync(root);
    const top = climb(here, ['.git']);
    if (!top) return null;
    const git = path.join(top, '.git');
    const dir = fs.statSync(git).isFile() ? path.resolve(top, fs.readFileSync(git, 'utf8').replace('gitdir:', '').trim()) : git;
    if (!fs.existsSync(path.join(dir, 'index'))) return null;
    const index = fs.readFileSync(path.join(dir, 'index'));
    const paths = indexPaths(index, 20) ?? indexPaths(index, 32) ?? fail('the index has a layout xf does not know');
    // One folder has many spellings (case, ligatures), and only the file system knows them all.
    const depth = path.relative(top, ws(here)).split(path.sep).length;
    const folders = new Set(paths.map((name) => Buffer.from(name, 'latin1').toString().split('/').slice(0, depth).join('/')));
    const ours = fs.statSync(ws(here), { bigint: true });
    const found = [...folders].map((name) => path.join(top, name)).filter((file) => fs.existsSync(file)).map((file) => fs.statSync(file, { bigint: true }));
    if (!found.some(({ dev, ino }) => dev === ours.dev && ino === ours.ino)) return null;
  } catch (error) {
    return `cannot tell whether git tracks .xtremeflow/, and state that came with a repository is not trusted: ${error.message}`;
  }
  return 'git tracks .xtremeflow/, so its state came with the repository and is not trusted. Tell the human. To go on, first move that folder out of the repository, and only then take it out of git: git rm -r --cached, with the name that git ls-files shows';
}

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
  s.aways ??= [];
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

// ---------- the conversation ----------

// What the rules check an answer against, in a form that names no host:
//   said     what the human sent: { at, text }
//   shown    what the orchestrator wrote to them: { at, text }
//   results  what a shell command (no `tool`) or an MCP tool returned: { tool, input, text }
//   reports  what an agent reported: { role, started, text }
// or `missing`, why there is none. A host whose conversation xf can read gets its reader here.
const conversation = () => (process.env.CLAUDECODE ? claudeCode() : { missing: 'that is not supported on this host yet' });

// The transcript of this Claude Code session. One that cannot be found is a refusal, never a pass. Its
// format is undocumented, so an entry of unknown shape is nobody's: that too ends in a refusal.
function claudeCode() {
  const id = process.env.CLAUDE_CODE_SESSION_ID ?? '';
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  const files = /^[\w-]+$/.test(id) && fs.existsSync(projects)
    ? fs.readdirSync(projects).map((project) => path.join(projects, project, `${id}.jsonl`)).filter((file) => fs.existsSync(file)) : [];
  if (!files.length) fail('cannot find the transcript of this session, so nothing the human said can be checked. Ask them to start one that keeps it: Claude Code 2.1.132 or later, without CLAUDE_CODE_SKIP_PROMPT_HISTORY and without --no-session-persistence');
  const talk = { said: [], shown: [], results: [], reports: [] };
  const calls = new Map();
  const agents = new Map();
  const textOf = (content) => (Array.isArray(content) ? content.filter((block) => block.type === 'text').map((block) => block.text).join('\n') : String(content ?? ''));
  // An agent's report arrives as the result of its launch, in the notification that it finished, or as
  // a message from it, which the result of its launch ties to the call. Each has its own wrapping.
  const arrived = (call, text) => {
    const { name, input = {}, at } = calls.get(call) ?? {};
    if (name === 'Bash') talk.results.push({ input: String(input.command), text });
    if (name?.startsWith('mcp__')) talk.results.push({ tool: name.split('__').at(-1), input: JSON.stringify(input), text });
    if (['Agent', 'Task'].includes(name))
      talk.reports.push({ role: `${input.subagent_type} ${input.description}`, started: at, text: text.replace(/^\s*<task-notification>[^]*?<result>|^(?:Another Claude session sent a message:\n)?<agent-message .*\n.*\n/, '').replace(/^\s*\[harness: .*\n/, '') });
  };
  for (const entry of files.flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')).map(parsed)) {
    if (!entry || entry.isSidechain) continue;
    // A message that arrives while the agent works is an attachment; any other is an entry of its own.
    const queued = entry.type === 'attachment' && entry.attachment?.type === 'queued_command';
    const { origin } = queued ? entry.attachment : entry;
    const content = queued ? entry.attachment.prompt : entry.message?.content;
    const blocks = Array.isArray(content) ? content : [];
    const text = textOf(content);
    for (const block of blocks) {
      if (entry.type === 'assistant' && block.type === 'tool_use') calls.set(block.id, { ...block, at: entry.timestamp });
      if (entry.type !== 'user' || block.type !== 'tool_result') continue;
      if (entry.toolUseResult?.agentId) agents.set(entry.toolUseResult.agentId, block.tool_use_id);
      arrived(block.tool_use_id, textOf(block.content));
    }
    if (entry.type === 'assistant' && text) talk.shown.push({ at: entry.timestamp, text });
    if (origin?.kind === 'task-notification') arrived(text.match(/<tool-use-id>([^<]+)</)?.[1], text);
    if (origin?.kind === 'peer') arrived(agents.get(origin.from), text);
    const typed = entry.type === 'user' && !entry.isMeta && !entry.isCompactSummary && !blocks.some((block) => block.type === 'tool_result');
    // Older versions name no origin; what the host itself wrote there starts with a bracket.
    const human = origin ? origin.kind === 'human' : typed && (entry.turnOrigin ? ['human', 'sdk'].includes(entry.turnOrigin) : !/^\s*[<[]/.test(text));
    if ((typed || queued) && human) talk.said.push({ at: entry.timestamp, text });
  }
  return talk;
}

// ---------- answers ----------

const literal = (words) => flat(words).split(' ').map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('\\s+');
// A name in a URL is an address, not a mention.
const mentions = (text, words) => new RegExp(`(?<![\\p{L}\\p{N}_/-])${literal(words)}(?![\\p{L}\\p{N}_-])`, 'u').test(text.toLowerCase());
// The sentences of a text, without what it quotes from others ("> ..."). A line that goes on in lower
// case may be a wrapped one, so its break ends nothing. A question keeps its mark: "Approved?" does not
// say "Approved".
const sentences = (text) => text.normalize().replace(/^\s*>.*$/gm, '\n').replace(/[‘’]/g, "'")
  .split(/\n\s*\n|\n(?!\s*\p{Ll})|(?<=[.!?;])\s|(?<=[。！？।؟…])/u)
  .map((part) => flat(part).replace(/^["“*_\s-]+|["”*_\s.!;。！।…]+$/g, '')).filter(Boolean);
// Whether the words are whole sentences of the text: "ok" is no quote from "no, that is not ok".
const quotes = (text, words) => {
  const quote = sentences(words).join(' ');
  return quote !== '' && new RegExp(`\n${literal(quote)}\n`).test(`\n${sentences(text).join('\n')}\n`);
};
// A message without what the human pasted or had selected in their editor. A tag with an id ends at the tag
// with the same id; any other ends at the last one, because pasted text can hold the closing tag too.
const typedIn = (text) => text.replace(/<(pasted_content|ide_selection)\b(?:([^>]+)>[^]*?<\/\1\2>|[^>]*>(?:[^]*<\/\1\b[^>]*>|[^]*))/g, '\uFFFC').replace(/^\s*\uFFFC\s*$/gm, '\n');
// The human's message that holds these words, sent after `since`.
const answer = (said, words, since) => said.find(({ at, text }) => at > since && quotes(typedIn(text), words));

// Whether a result is an issue or a pull request: from an MCP tool for those, or from one plain command of
// gh or glab that reads one. Their other commands return files that anybody may have written, and a filter
// prints the text of a comment as if that were the record. Of a quoted word only the start is looked at.
const VIEW = /^\s*(gh (issue|pr)|glab (issue|mr)) view\s/;
const API = /^\s*(gh|glab) api (-\S+ ("[^"]*" |'[^']*' |[^\s\/-][^\s\/]* )?)*["']?\/?(repos\/[^\s\/]+|projects)\/[^\s\/]+\/(issues|pulls|merge_requests)\/(comments\/)?\d+(?![\w-]|\S*\.\.)/;
const fromTracker = ({ tool, input }) => (tool ? /issue|comment|note|pull|merge|review/i.test(tool)
  : (VIEW.test(input) || API.test(input)) && /^(?!.*\s-([a-z]*[qt]|-jq|-template))[^;&|<>`$\n]*$/.test(input.replace(/'([\w-]*)[^']*'|"([\w-]*)[^"`$]*"/g, '$1$2').replace(/2>(&1|\/dev\/null)/g, '')));

// Every object in a tool's JSON, with its own links, or else those of the nearest object around it.
function records(value, around = []) {
  if (!value || typeof value !== 'object') return [];
  const its = [value.html_url, value.web_url, value.url].filter(Boolean);
  const links = its.length ? its : around;
  return [{ ...value, links }, ...Object.values(value).flatMap((child) => records(child, links))];
}

// The comment in the tracker that answers a gate: one record that has the link, the account, the words
// and a later date. Words that the call itself supplied prove nothing.
function comment(results, { link, by, note }, since) {
  const plain = (text) => text.replace(/\\[nrt"]|"/g, ' ');
  const theirs = results.filter((result) => fromTracker(result) && !mentions(plain(result.input), plain(note))).flatMap(({ text }) => records(parsed(text)));
  return theirs.find(({ links, author, user, body, ...record }) => {
    const { login, username } = author ?? user ?? {};
    return links.includes(link) && flat(login ?? username) === flat(by) && typeof body === 'string' && !body.includes(POSTED)
      && Date.parse(record.createdAt ?? record.created_at ?? record.submittedAt ?? record.submitted_at) > Date.parse(since) && quotes(body, note);
  });
}

// What xf-approver ruled on a gate since it opened. The ruling is the first lines of its report, in
// a code fence or not; what follows may quote anything. A HOLD is final, so one counts wherever it stands.
function ruled(reports, slug, gate) {
  const texts = reports.filter(({ role, started }) => /xf-approver/.test(role) && started > gate.opened).map(({ text }) => text);
  if (texts.some((text) => new RegExp(`Gate:\\W*${slug}\\W+${gate.id}\\W+Ruling:\\W*HOLD\\b`).test(text))) return { ruling: 'HOLD' };
  const [, , , ruling, allow] = texts.map((text) => text.match(/^\s*(?:```\w*\n\s*)?Gate: (\S+) (G-\d+) *\n *Ruling: (APPROVE|REJECT) *(?:\n *Allow:(.*))?(?=\n|<\/result>|$)/) ?? [])
    .findLast(([, name, id]) => name === slug && id === gate.id) ?? [];
  return { ruling, allow };
}

// ---------- rules ----------

const ticketOf = (state, id) => state.tickets.find((t) => t.id === id) ?? fail(`no ticket "${id}"`);
const count = (state, status) => state.tickets.filter((t) => t.status === status).length;
const holds = (gate, id) => gate.blocks.includes('*') || gate.blocks.includes(id);
const wide = (gate) => !gate.blocks.length || gate.blocks.includes('*');
const holding = (state, id) => state.gates.filter((g) => g.status === 'open' && holds(g, id));
const launched = (state) => state.gates.some((g) => g.kind === 'launch' && g.status === 'approved');
// The ship approval that counts is the latest ship gate's, and only until a ticket goes back to work.
const shipped = (state) => {
  const gate = state.gates.findLast((g) => g.kind === 'ship');
  return gate?.status === 'approved' && !state.tickets.some((t) => t.started > gate.at);
};
const unsettled = (state) => {
  const open = state.tickets.filter((t) => !SETTLED.includes(t.status)).map((t) => t.id);
  return open.length ? [`tickets still open: ${open.join(', ')}`] : [];
};
// A ticket owns its files from the moment work starts until it is accepted.
// A dependency that was dropped will never be accepted: the plan must be changed around it.
const orphans = (state) => state.tickets.filter((t) => !SETTLED.includes(t.status))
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

// The away that the human has not come back from. Its limits hold until they do.
const gone = (state) => state.aways.find((away) => !away.ended);
// The delegation in force: what they left ends with their time, whether they are back or not.
const awayNow = (state) => (gone(state)?.until > now() ? gone(state) : null);

// Why a proxy may not decide a gate, or null. A gate that names no ticket is about all of them.
function onlyHuman(state, gate, approving) {
  if (!awayNow(state)) return 'no delegation is in force, so the human answers it: --by <human> --note "<their words>"';
  if (!PROXY_KIND.includes(gate.kind)) return `only the human decides a gate of kind ${gate.kind}`;
  // A HOLD is about the question, so asking it again in another gate changes nothing.
  const held = state.gates.find((g) => g.held && g.status === 'open' && g.kind === gate.kind && (wide(g) || wide(gate) || g.blocks.some((id) => holds(gate, id))));
  if (held) return `xf-approver ruled HOLD on ${held.id}, which leaves this for the human`;
  const critical = state.tickets.filter((t) => t.risk === 'critical' && t.status !== 'dropped' && (gate.kind === 'launch' || wide(gate) || holds(gate, t.id))).map((t) => t.id);
  if (state.risk === 'critical' || critical.length) return `only the human decides on critical risk (${critical.join(', ') || 'the initiative'})`;
  if (!approving || gate.kind !== 'quality') return null;
  if (wide(gate)) return 'a proxy approves a quality gate only for the tickets it names';
  const spent = gate.blocks.filter((id) => state.gates.some((g) => g.kind === 'quality' && g.proxy && g.status === 'approved' && g.blocks.includes(id)));
  return spent.length ? `${spent.join(', ')} had its one quality approval by proxy: park it until the human is back` : null;
}
const forProxy = (state) => state.gates.filter((g) => g.status === 'open' && !onlyHuman(state, g, true));

// The human's answer to a gate, once it is proven as far as this host allows. What they sent before they
// left does not count: it may be how they said that they are leaving.
function byHuman(root, state, gate, { by, note, link }) {
  const { missing, said, results } = conversation();
  if (missing) return { by, checked: false };
  const since = [gate.opened, ...slugs(root).flatMap((slug) => read(root, slug).aways.map((away) => away.from))].sort().at(-1);
  const found = answer(said, note, since);
  if (found) return { by, checked: true, message: found.text, said: found.at };
  const when = `since the gate opened${since === gate.opened ? '' : ' and they left'}`;
  if (!link) fail(`resolve ${gate.id} with the human's answer: --note "<their words>", whole sentences of a message they typed here ${when}. None yet: present the request in the chat, where a choice in AskUserQuestion does not count, and end your turn. Given in the tracker: fetch the comment, then add --link <its url>`);
  // Who a gate was closed by is an account only when it was answered in the tracker; otherwise it is a name the orchestrator gave.
  const theirs = [...said.map(({ text }) => text), ...state.aways.map((away) => away.message),
    ...state.gates.filter((g) => g.checked && !g.proxy).flatMap((g) => [g.link && !g.said ? g.by : '', g.message ?? ''])];
  if (!theirs.some((text) => mentions(typedIn(text), by)))
    fail(`${gate.id}: the human has not named the account ${by} here, in the answer to an earlier gate or in the one that began an away, so a comment from it is no answer. Ask them`);
  const posted = comment(results, { link, by, note }, since)
    ?? fail(`${gate.id}: no tracker record ${when} has this link, ${by} as its author and these words. Fetch the comment as JSON, in a call of its own, with gh or glab (issue, pr or mr view, or api on that issue or comment, without --jq or --template) or an MCP tool for issues, and pass the link as that prints it (on GitLab the issue's, fetched with its comments). A tracker that gives no such record: have the human confirm the answer here`);
  return { by, checked: true, message: posted.body };
}

// What xf-approver ruled on a gate, and the actions that it and the human both allow.
function byProxy(state, gate) {
  const { missing, reports } = conversation();
  if (missing) fail(`${gate.id}: a ruling must be checked against the conversation, and ${missing}. The gate waits for the human`);
  const { ruling, allow = '' } = ruled(reports, state.slug, gate);
  // A HOLD that nobody recorded binds as well, but must not keep this one from being recorded.
  for (const g of state.gates) if (ruling !== 'HOLD' && g.status === 'open' && ruled(reports, state.slug, g).ruling === 'HOLD') g.held ??= 'its report was not recorded';
  const problem = onlyHuman(state, gate, ruling === 'APPROVE');
  if (problem) fail(`${gate.id}: ${problem}`);
  if (!ruling) fail(`${gate.id}: no ruling by xf-approver since it opened. Dispatch that role with the request and the evidence, or a generic subagent with the role's body and xf-approver in the dispatch's description. Its report starts with the lines "Gate: ${state.slug} ${gate.id}" and "Ruling: ..."`);
  const asked = gate.kind === 'launch' && ruling === 'APPROVE' ? list(allow.replaceAll('`', '')).filter((item) => item !== '-') : [];
  const odd = asked.find((item) => !MANDATE.includes(item));
  if (odd) fail(`${gate.id}: the approver's Allow line holds "${odd}", which is no mandate action. Have it report again with only these on that line: ${LEAVABLE.join(', ')}, or "-"`);
  const away = awayNow(state);
  return { ruling, allows: away.allows.filter((action) => asked.includes(action)), signed: { by: `xf-approver for ${away.by}`, proxy: true, checked: true } };
}

function setRisk(state, item, wanted) {
  const risk = oneOf(wanted, RISK, 'risk');
  if (gone(state) && RISK.indexOf(risk) < RISK.indexOf(item.risk)) fail(`the risk stays ${item.risk}: nobody lowers one while the human is away. Once they are back: xf away end`);
  item.risk = risk;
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
  if (to === 'dropped' && gone(state)) fail(`nothing is dropped while the human is away: park it with xf ticket set ${t.id} blocked --note "<why>"`);
  if (to === 'in-progress') return start(state, t);
  if (to === 'in-review') t.reviews += 1;
  if (to === 'accepted') {
    free(state, t);
    const problem = unproven(t);
    if (problem) fail(`${t.id} cannot be accepted: ${problem}`);
  }
  t.status = to;
  t.moved = now();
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
  if (state.status === 'waiting-human') {
    const ids = forProxy(state).map((g) => g.id);
    return ids.length ? `The human is away: send ${ids.join(', ')} to xf-approver` : 'Wait for the human to resolve the open gate';
  }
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
  const away = gone(state);
  return [
    `${state.slug}: ${state.title}`,
    `status: ${state.status} | track: ${state.track} | risk: ${state.risk}${state.tracker ? ` | tracker: ${state.tracker}` : ''}`,
    `tickets: ${count(state, 'accepted')}/${live.length} accepted, ${count(state, 'in-progress')} in progress, ${count(state, 'in-review')} in review, ${count(state, 'blocked')} blocked`,
    ...live.map((t) => `  ${t.id.padEnd(width)}  ${t.status.padEnd(11)}  ${t.type.padEnd(8)}  ${t.title}${t.ref ? `  (${t.ref})` : ''}`),
    ...(state.status === 'delivering' ? [`start now: ${start.map((t) => t.id).join(', ') || 'nothing'}`, ...wait.map((w) => `  ${w.id} ${w.why}`)] : []),
    ...open.map((g) => `gate ${g.id} ${g.kind} (open${g.blocks.length ? `, holds ${g.blocks.join(', ')}` : ''}): ${g.question}`),
    `mandate: ${m.allows.join(', ') || 'no outward action'} | writers <= ${m.maxWriters} | fix cycles <= ${m.maxFixCycles}${m.approvedBy ? ` | approved by ${m.approvedBy}` : ''}${m.until ? `, until ${m.until}` : ''}`,
    ...(away ? [`away: ${away.by} until ${away.until}, ${awayNow(state) ? `leaving ${away.allows.join(', ') || 'no outward action'}` : 'now over, and they are not back: every gate and every outward action waits for them'}: "${away.words}"`] : []),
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

// What the human reads when they are back: everything since the first away they had no report of.
function awayReport(state) {
  const { from } = state.aways.find((away) => away.reported === state.aways.at(-1).reported);
  const since = (at) => at > from;
  const section = (title, lines) => ['', `## ${title}`, '', ...(lines.length ? lines.map((line) => `- ${line}`) : ['Nothing.'])];
  const tickets = (status, word) => state.tickets.filter((t) => t.status === status && since(t.moved))
    .map((t) => [`${t.id} ${word}: ${t.title}`, ...t.notes.filter((n) => n.at >= t.moved).map((n) => n.text)].join('. '));
  return [
    `# While you were away: ${state.title}`,
    '',
    ...state.aways.filter((away) => away.from >= from).map((away) => `${away.by}, ${away.from} to ${away.ended ?? away.until}, leaving ${away.allows.join(', ') || 'no outward action'}: "${away.message}"`),
    ...section('Waiting for you', state.gates.filter((g) => g.status === 'open').map((g) => `${g.id} ${g.kind}: ${g.question}${g.recommend ? ` Recommendation: ${g.recommend}` : ''}${g.held ? ` Held by the approver: ${g.held}` : ''}`)),
    ...section('Gates closed', state.gates.filter((g) => since(g.at)).map((g) => `${g.id} ${g.kind}: ${g.question} ${g.status} by ${g.by}: ${g.note}`)),
    ...section('Decided by the orchestrator', state.decisions.filter((d) => since(d.at)).map((d) => `${d.decision}: ${d.why}`)),
    ...section('Tickets', [...tickets('accepted', 'accepted'), ...tickets('blocked', 'parked'), ...tickets('dropped', 'dropped')]),
  ].join('\n');
}

// What the host tells a hook on stdin. process.stdin stays untouched: reading a property of it makes
// the descriptor non-blocking, and input that is a moment late would then read as none.
const hookInput = () => (isatty(0) ? {} : JSON.parse(fs.readFileSync(0, 'utf8')));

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
      if (opts.risk) setRisk(s, s, opts.risk);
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
        if (opts.risk) setRisk(s, t, opts.risk);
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
      // While the human is away a new ticket, or new files, is no fresh start: it takes over from the open ones on its files.
      const from = gone(s) && (action === 'add' || (action === 'edit' && opts.files !== undefined)) ? s.tickets.filter((x) => x !== t && !SETTLED.includes(x.status) && overlap(x, t)) : [];
      t.risk = RISK.findLast((risk) => from.some((x) => x.risk === risk) || t.risk === risk) ?? t.risk;
      t.reviews = Math.max(t.reviews, ...from.map((x) => x.reviews));
      for (const g of s.gates) if (g.status === 'open' && !holds(g, id) && from.some((x) => holds(g, x.id))) g.blocks.push(id);
      say(`${t.id}: ${t.status}${from.length ? `, with ${t.risk} risk and ${t.reviews} reviews, as it shares files with ${from.map((x) => x.id).join(', ')}` : ''}`);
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
      const found = t.evidence.findLast((e) => e.verdict === 'changes' && e.by === opts.by)?.at;
      if (verdict === 'waived' && !s.gates.some((g) => g.id === opts.gate && ['security', 'quality'].includes(g.kind) && g.status === 'approved' && !g.proxy && g.opened > found && holds(g, id)))
        fail(`only the human waives a finding: --gate <id> must name an approved security or quality gate that holds ${id}, that was opened after the latest finding of ${opts.by}, and that they answered themselves`);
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
      if (!opts.by && !opts.proxy) fail('record who decided: --by <human>. Only a human resolves a gate, or an approver while they are away: --proxy xf-approver');
      if (!opts.note) fail(opts.proxy ? 'say why: --note "<why>"' : 'quote the human\'s answer: --note "<their words>"');
      const decided = ['by', 'link', 'approved', 'rejected', 'allow', 'max-writers', 'max-fix-cycles'].filter((name) => opts[name] !== undefined);
      if (opts.proxy && decided.length) fail(`--${decided[0]} does not go with --proxy: xf reads the ruling in the approver's report. Pass only --note "<why>"`);
      if (!opts.proxy && Boolean(opts.approved) === Boolean(opts.rejected)) fail('pass exactly one of --approved or --rejected');
      const mandateOpt = decided.find((name) => /^(allow|max-)/.test(name));
      if (mandateOpt && !(gate.kind === 'launch' && opts.approved)) fail(`--${mandateOpt} sets the mandate, which only an approved launch gate does: to widen it, open another launch gate`);
      const { ruling, allows, signed } = opts.proxy ? byProxy(s, gate)
        : { ruling: opts.approved ? 'APPROVE' : 'REJECT', allows: list(opts.allow).map((name) => oneOf(name, MANDATE, 'mandate action')), signed: byHuman(root, s, gate, opts) };
      if (ruling === 'HOLD') {
        gate.held = opts.note;
        return say(`${gate.id}: held for the human`);
      }
      Object.assign(gate, { status: ruling === 'APPROVE' ? 'approved' : 'rejected', ...signed, at: now(), note: opts.note, link: opts.link ?? null });
      const lines = [`${gate.id}: ${gate.status} by ${gate.by} (${howSure(gate.checked)})`];
      if (gate.kind === 'launch' && gate.status === 'approved') {
        const limit = (value, fallback) => (value === undefined ? fallback : Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : fail('limits must be positive integers'));
        s.mandate = { allows, maxWriters: limit(opts['max-writers'], s.mandate.maxWriters), maxFixCycles: limit(opts['max-fix-cycles'], s.mandate.maxFixCycles), approvedBy: gate.by, approvedAt: gate.at, ...(gate.proxy && { until: gone(s).until }) };
        lines.push(`mandate: ${allows.join(', ') || 'no outward action'}`, ...(gate.message ? [`given with: ${gate.message}`] : []));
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
    const s = read(root, slug);
    const away = gone(s);
    if (s.mandate.until && s.mandate.until <= now()) fail(`the mandate was given by proxy and ended ${s.mandate.until}: open a launch gate for the human to answer (xf gate open launch --question "...")`);
    if (!s.mandate.allows.includes(action)) fail(`the mandate does not allow ${action}: raise an outward gate (xf gate open outward --question "...")`);
    if (away && !(awayNow(s) && away.allows.includes(action)))
      fail(`${away.by} is ${awayNow(s) ? `away and did not leave ${action}` : `not back, and what they left ended ${away.until}`}: ${action} waits for them. Once they are back: xf away end`);
    say(`yes: the mandate allows ${action}`);
  },

  away({ root, slug, pos, opts }) {
    const action = oneOf(pos[0], ['ask', 'start', 'end', 'report'], 'away action');
    update(root, slug, (s) => {
      const last = s.aways.at(-1);
      if (action === 'report') {
        if (!last) fail('nobody has been away');
        say(awayReport(s));
        const at = now();
        if (last.ended) for (const away of s.aways) away.reported ??= at;
        return;
      }
      if (action === 'end' && !gone(s)) fail('nobody is away');
      const { missing, said, shown } = conversation();
      if (action === 'end') {
        if (!missing && !said.some(({ at }) => at > last.from)) fail(`${last.by} has sent no message here since they left, so the away goes on: finish what it allows, then wait for them`);
        last.ended = now();
        return say(`${last.by} is back (${howSure(!missing)}): xf away report`);
      }
      if (missing) fail(`leaving must be checked against the conversation, and ${missing}: every gate waits for the human`);
      if (action === 'ask') {
        if (!opts.by || !opts.until) fail('usage: xf away ask --by <human> --until <ISO date or time> [--allow <actions>]');
        const until = new Date(/^\d{4}-\d\d-\d\d/.test(opts.until) ? opts.until : NaN);
        if (!(until > Date.now() && until < Date.now() + 31 * 86_400_000)) fail(`--until must be a date or time ahead, as 2027-01-05 or 2027-01-05T18:00, and at most 31 days away`);
        const allows = list(opts.allow).map((name) => oneOf(name, LEAVABLE, 'what the human can leave'));
        // Before the launch there is no mandate to exceed: the launch gate sets it, within these terms.
        const lacking = launched(s) ? allows.filter((name) => !s.mandate.allows.includes(name) || s.mandate.until <= now()) : [];
        if (lacking.length) fail(`the mandate lacks ${lacking.join(', ')}, and leaving does not widen it. Have the human answer a launch gate for that first, then ask again: xf gate open launch --question "Extend the mandate with ${lacking.join(', ')}?"`);
        const paragraph = `You are away until ${until.toUTCString()}. Until then a second agent, the approver, answers ${PROXY_KIND.join(', ')} questions for you, and the work may go as far as this: ${allows.join(', ') || 'no outward action'}. Nothing is merged, and every other decision waits for you. Is that right? Please answer in your own words, and correct what is not.`;
        s.terms = { by: opts.by, until: until.toISOString(), allows, paragraph, at: now() };
        return say(paragraph);
      }
      if (!opts.note || opts.by || opts.until || opts.allow) fail('usage: xf away start --note "<their words>". The terms are those of the last xf away ask');
      if (!(s.terms?.until > now())) fail('there are no terms for the human to answer: xf away ask prints them');
      const { at: asked, paragraph, ...terms } = s.terms;
      // A quoted or bold paragraph is still the paragraph.
      const bare = (text) => flat(text.replace(/[>*_`]/g, ''));
      const seen = shown.find(({ at, text }) => at > asked && bare(text).includes(bare(paragraph)))
        ?? fail('the human has not been shown the terms: send them the paragraph that xf away ask printed, word for word, and end your turn. A translation may follow it and does not replace it');
      const spent = slugs(root).map((slug) => read(root, slug)).flatMap((other) => [...other.gates, ...other.aways].map((x) => x.said));
      const found = answer(said.filter(({ at }) => !spent.includes(at)), opts.note, seen.at)
        ?? fail('only the human hands over their gates: --note "<their words>", whole sentences of a message they typed after you showed them the terms and that answered nothing else');
      if (last) last.ended ??= now();
      if (s.mandate.until > now()) s.mandate.until = terms.until;
      s.aways.push({ ...terms, words: opts.note, message: found.text, said: found.at, from: now(), ended: null });
      s.terms = null;
      say(`${terms.by} is away until ${terms.until}, leaving ${terms.allows.join(', ') || 'no outward action'} (${howSure(true)})`);
    });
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
    // A repository's fsmonitor setting names a program that git would start.
    const git = (...args) => spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8' }).stdout?.trim() ?? '';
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
    const print = (text) => say(opts.format === 'antigravity' ? JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] }) : text);
    const problem = untrusted(root);
    if (problem) return print(`XtremeFlow: ${problem}`);
    const open = slugs(root).flatMap((slug) => {
      try {
        return [read(root, slug)];
      } catch (error) {
        return [{ slug, broken: error.message }];
      }
    }).filter((s) => !CLOSED.includes(s.status));
    if (!open.length) return;
    print([
      'XtremeFlow has unfinished work in this repository. Read the state before doing anything else:',
      ...open.map((s) => (s.broken ? `\n${s.slug}: ${s.broken}` : `\n${summary(s)}\nstate: ${path.relative(root, ws(root, s.slug, 'state.json'))}`)),
      `\nState commands: node "${SELF}" help`,
    ].join('\n'));
  },

  // Stop hook. Blocks the stop while a delivering initiative still has work the
  // orchestrator can do, unless the last block produced no progress at all, and once
  // for a gate that an approver may decide while the human is away.
  guard({ opts }) {
    try {
      if ((process.env.XTREMEFLOW_GUARD ?? '').toLowerCase() === 'off') return;
      const input = hookInput();
      const root = findRoot(input.cwd ?? process.cwd());
      if (untrusted(root)) return;
      const waitingOnWorkers = input.background_tasks?.length > 0 || input.fullyIdle === false;
      const continued = Boolean(input.stop_hook_active ?? input.continuationActive);
      for (const slug of slugs(root)) {
        const s = read(root, slug);
        const ask = s.status === 'waiting-human' ? forProxy(s) : [];
        if (s.status !== 'delivering' && (!ask.length || waitingOnWorkers)) continue;
        const { start } = schedule(s);
        const moving = owners(s);
        const settled = !unsettled(s).length;
        const stuck = !start.length && !moving.length && !settled;
        if (!start.length && !stuck && waitingOnWorkers) continue;
        const marker = ws(root, slug, '.guard.json');
        const print = JSON.stringify([s.status, s.aways.length, s.tickets.map((t) => [t.id, t.status, t.reviews, t.evidence.length]), s.gates.map((g) => g.status)]);
        if ((continued || ask.length) && fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === print) continue;
        put(root, [slug, '.guard.json'], print);
        const reason = ask.length ? `XtremeFlow: the human is away and left their gates to an approver. Send ${ask.map((g) => `${g.id} (${g.kind})`).join(', ')} to the role agent xf-approver, then record its ruling: node "${SELF}" gate resolve <id> --proxy xf-approver --note "<why>".` : [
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

  // Pre-tool hook (Claude Code). It leaves the state for xf alone to write, and the variables that tell
  // xf where the conversation is as they are. It guards against drift; it is not a sandbox.
  sign() {
    try {
      const { cwd = '', tool_input: { command = '', file_path = '' } = {} } = hookInput();
      const decide = (permissionDecision, reason) =>
        say(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason: `XtremeFlow: ${reason}` } }));
      // A ticket's worktree under .xtremeflow holds the repository's own files, which may share the name.
      const folder = /\.xtremeflow(?![\\/]worktrees[\\/])/i;
      const ours = (text) => folder.test(text) && /(?<![\w.-])state\.json\b/i.test(text);
      const readsAnother = !folder.test(cwd) && /^\s*(cat|head|tail|jq|grep|wc)\s[^;&|<>`$\n]*$/.test(command) && !/\.xtremeflow\S*state\.json/i.test(command);
      if (ours(file_path)) return decide('ask', 'this file holds your approvals; only xf writes it.');
      if (ours(`${cwd} ${command}`) && !readsAnother) return decide('deny', 'read the state with xf status --json; only xf writes it.');
      if (/(?<!\$|\$\{)\b(CLAUDECODE|CLAUDE_CODE_SESSION_ID|CLAUDE_CONFIG_DIR|CLAUDE_CODE_SKIP_PROMPT_HISTORY)\b|\benv\s+-i?\s/.test(command) && /\b(gate|away)\b/.test(command))
        return decide('deny', 'these variables tell xf where the conversation is: run the command without changing them.');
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
  const isHook = ['context', 'guard', 'sign'].includes(name);
  const problem = command !== commands.help && !isHook && untrusted(root);
  if (problem) fail(problem);
  const needsSlug = command !== commands.help && !isHook && name !== 'init';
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
