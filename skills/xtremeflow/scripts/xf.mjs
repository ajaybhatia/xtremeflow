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
import readline from 'node:readline/promises';
import { isatty } from 'node:tty';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const STATUS = ['shaping', 'delivering', 'waiting-human', 'blocked', 'paused', 'done', 'cancelled'];
const REMOTE = /^[A-Za-z0-9][\w.-]*$/;
const TICKET_ID = /^[A-Za-z0-9][\w.-]*$/;
const TICKET_TYPE = ['build', 'qa', 'e2e', 'security', 'ops', 'docs'];
const GATE_KIND = ['launch', 'ship', 'scope', 'design', 'one-way-door', 'security', 'spend', 'quality', 'outward', 'production'];
// What an approver may decide for a human who is away. Every other kind waits for them.
const PROXY_KIND = ['launch', 'scope', 'design', 'quality'];
const MANDATE = ['commit', 'push', 'open-pr', 'merge', 'tracker-write', 'companion-agents'];
// What a human who leaves can leave to the loop. The merge waits for them.
const LEAVABLE = MANDATE.filter((action) => action !== 'merge');
// Every text the loop posts carries this line, so that its own words never pass for an answer.
const POSTED = '<!-- xtremeflow -->';
// What the agents set in every shell they start. Exact names: an editor's own terminal, where the human
// types, can carry relatives such as COPILOT_DEBUG_NONCE.
const AGENT_SHELL = ['CLAUDECODE', 'CODEX_THREAD_ID', 'GEMINI_CLI', 'OPENCODE', 'ANTIGRAVITY_AGENT', 'ANTIGRAVITY_CONVERSATION_ID', 'COPILOT_CLI', 'COPILOT_AGENT_SESSION_ID', 'CURSOR_AGENT'];
// What tells xf where it runs and where the conversation is.
const WHERE = [...AGENT_SHELL, 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SKIP_PROMPT_HISTORY'];
const TRACK = ['standard', 'full'];
const RISK = ['normal', 'high', 'critical'];
const VERDICT = ['approve', 'changes', 'waived', 'cleared'];
// What was behind a finding, in words that can be counted, and who could have prevented it.
const CAUSE = {
  'criteria-missed': 'builder',
  'edge-case': 'builder',
  'unsafe-delete': 'builder',
  'untrusted-input': 'builder',
  'wrong-api': 'builder',
  'test-gap': 'builder',
  'brittle-test': 'builder',
  'file-claim': 'orchestrator',
  environment: 'orchestrator',
  other: 'not known',
};
// Who must have passed a build or ops ticket of high or critical risk.
const HIGH_RISK_ROLES = ['xf-qa', 'xf-reviewer', 'xf-security'];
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
// What a token costs next to one of plain input. Writing to the cache for an hour costs more than for five minutes.
const WEIGHT = { input: 1, cacheRead: 0.1, cacheWrite: 1.25, cacheWriteHour: 2, output: 5 };
const FLAGS = new Set(['json', 'all', 'approved', 'rejected', 'verbose', 'help', 'lowers-risk', 'discard-ignored', 'conflict']);
// The human's own command, the hooks, and the one that executes.
const ALONE = ['confirm', 'context', 'guard', 'sign', 'run'];
const LOG_LIMIT = 256 * 1024;
const TAIL_LINES = 40;

const USAGE = `xf <command> [--slug <initiative>] [--dir <repo>]
xf <command> + <command> + ...       several in one call, in order; the first failure stops the rest
             a --slug or --dir on the first, and the slug of an init, hold for those after it
             a + inside an argument is text; an option whose whole value is + is written --note=+
             never in a chain: ${ALONE.join(', ')}; gate resolve only as its first command

  init <slug> --title "..." [--track ${TRACK.join('|')}] [--risk ${RISK.join('|')}]
  set [--title ..] [--track ..] [--risk ..] [--tracker kind:project] [--parent ref]
      [--branch-model single|integration|trunk] [--base b] [--integration b] [--next ".."]
      [--claims <remote>|none]
             --claims, when more than one person delivers: xf-ticket start first claims the ticket on that remote,
             where only one can win. xf itself never goes there
  status [--json]                    where the initiative stands
  set-status <${STATUS.join('|')}> [--next ".."]
             blocked, paused and cancelled need --next: why, and where to pick up
  ticket add <id> --title ".." [--type ${TICKET_TYPE.join('|')}] [--risk ..]
             [--deps a,b] [--files "glob,glob"] [--ref "#12"]
             [--model ".."] [--effort ".."] [--owner ".."]
             before the first approved launch every ticket needs --model and --effort
             without --risk it takes the initiative's
             a ticket without --files, or with an absolute path or one outside the repository,
             claims the whole tree, so it runs alone
  ticket edit <id> [same options as add] [--branch b] [--held <who>|none] [--open-part ".."|none]
             --held: that person builds it elsewhere. next does not start it, its files count as claimed (not
             against the tickets it still waits for), and it takes no writer's place. Accepting it needs the same proof
             --held none: it is ours again. At work, it then needs its files to itself and a free writer's place
             --open-part "<what is still to come>": a pull request of it was merged and another one follows. Until
             --open-part none it cannot be accepted, and what depends on it waits
             while a launch gate is open, only --ref, --branch, --owner, --held and --note: the human is reading the plan
             after the launch, a lower risk, or a type that ends the high-risk verdicts (below), needs
             a scope gate opened since with --lowers-risk --blocks <id>, which the human approved
  ticket set <id> <${Object.keys(MOVES).join('|')}> [--conflict] [--branch b] [--note ".."]
             accepting a build or ops ticket of high or critical risk needs a passing verdict from
             each of ${HIGH_RISK_ROLES.join(', ')}: their --by is that name, or goes on with a comma or a bracket
             dropping one after the launch needs the human's answer, approved or rejected, to a scope or
             quality gate opened since with --blocks <id>
             accepting one names the open tickets that depend on it, for the hand-off
  ticket reopen <id> --note ".."     an accepted ticket turned out to be wrong
  next [--owner <name>] [--json]     tickets that may start now
             --owner: only those that the plan gives to that person. It says how many more could start and have no owner
  review <ticket> <${VERDICT.join('|')}> --by <reviewer> --note "<findings and rulings>"
             changes: [--cause <word,word>], one word for each blocking finding, the same one again when it repeats:
             ${Object.keys(CAUSE).slice(0, 6).join(', ')},
             ${Object.keys(CAUSE).slice(6).join(', ')}
             waived sets aside a finding made since the work last started: add --gate <id>, a security or quality gate opened
             for this ticket after that reviewer's latest finding, which they approved
             changes --by xf-qa: when committed tests hold the whole finding, add --tests "<files, from the
             repository's root>" --commit <sha> --run <label>: the check with that label, whose command runs those
             files itself, has failed at that commit in this round, on a clean tree. List also what the command
             runs them through, such as a script file. Refused when anyone has recorded changes on the ticket before,
             and changes after it end what a run can clear. Only where the ticket owes the high-risk verdicts (above)
             do those of xf-reviewer and xf-security not count here
             cleared --by xf-qa --run <label>, without --note: the fix is proven, so xf-qa need not look again. The work
             has started again since, and the same command now passes in the same directory, at a later commit
             that contains that one, on a clean tree, with those files unchanged. Accepting the ticket, or a change of
             its risk or type, ends this: xf-qa looks again
  review <ticket> approve|changes --by <role> --reported-by <who> --ref <pull request> [--note ".."]
             a verdict from the side that built the ticket: only while it is held, from its only start here, and
             only by who holds it. It is shown as reported and counts beside this side's verdicts, but replaces none of
             them, and no run clears it. The checks still have to pass here
  gate open <${GATE_KIND.join('|')}>
            --question ".." [--recommend ".."] [--blocks a,b|all]
            launch and ship hold the whole initiative: the status becomes waiting-human
            launch only: [--allow ${MANDATE.join(',')}], the actions you ask for,
            and the limits: [--max-writers n] [--max-fix-cycles n]. Approving it sets them
            ship only: [--allow merge]: its answer then decides the merge, whatever the mandate lists
            scope only: [--lowers-risk], with the tickets in --blocks: approving it lets their risk go down
  gate resolve <id> --approved|--rejected --by <human> --note "<their words>" [--link <tracker comment>]
            launch only: [--allow ${MANDATE.join(',')}], and [--max-writers n] [--max-fix-cycles n]
            where they chose other limits than the gate asks for
            ship opened with --allow merge: approving it needs --allow merge or --allow none
            resolving the last open gate ends the wait
            in Claude Code and Antigravity the answer is looked up in the conversation
  gate resolve <id> --proxy xf-approver --note "<why>" [--report <file>]
            while the human is away: applies what xf-approver ruled on a ${PROXY_KIND.join(', ')} gate
            --report holds the approver's report, only where xf cannot read the conversation
  confirm                            for the human, in a terminal of their own: they answer the open gates,
            begin an away on the terms last asked, and end it. Refused in an agent's shell
  away ask --by <human> --until <ISO date or time> [--allow ${LEAVABLE.join(',')}]
            prints the terms to show the human, word for word; asking again replaces them
  away start --note "<their words>"  their answer to the terms: an approver now decides for them
  away end                           the human is back: they have sent a message since they left
  away report                        markdown: what waits, what was decided, the tickets
  can <action>                       exit 0 when the mandate allows the action. For merge, the latest ship gate
             that asked for it decides instead, unless a launch was approved after it
  decide "<decision>" --why "<reason>"
  evidence add --ticket <id> (--link url | --note "..") [--label name]
  evidence show --ticket <id> [--all]         markdown for the ticket comment
  check                              validate the whole state; exit 1 on problems
             warns when a risk's Id in design.md, table under "## Risks", is in no "- [ ] .. (<Id>)" line of its Ticket's file
  usage [--json]                     an estimate of the tokens spent on this repository since the initiative began, until it closed: the
             orchestrator's, and each agent's by role and by the ticket that its description, or else the first
             line of its prompt, names first. Read from Claude Code's transcripts; on another host it says it cannot
             it says how many files it could not read whole: what they hold is not counted, nor are the agents of such a session
  retro [--json]                     what went wrong, counted: findings by cause, and each ticket's fix cycles and failed
             runs next to its plan. Every initiative here, closed ones too, or the one that --slug names. It only reads
  context [--format antigravity]     summary of open initiatives, for session-start hooks
  guard [--format claude|codex|antigravity]   stop-hook: keep the delivery loop running
  sign                               pre-tool hook: keep other hands off the state
  help                               this list

xf-run --ticket <id> [--label name] [--cwd dir] [--verbose] [--slug ..] [--dir ..] -- <command...>
  Runs one check and records it as evidence; prints its last lines only on failure.
  A script of its own (xf-run.mjs), because it is the only one that executes a command.

xf-ticket start|finish|sync
  Takes a ticket through the steps around the work, with git and gh. Also a script of its own
  (xf-ticket.mjs): its help lists the options.`;

// The usage text is the contract: an option it does not show is a typo, not a no-op.
export const optionsIn = (usage) => new Set([...usage.matchAll(/--([a-z][a-z-]*)/g)].map(([, name]) => name)).add('help');
const OPTIONS = optionsIn(USAGE);

class XfError extends Error {}
const fail = (message) => {
  throw new XfError(message);
};
const now = () => new Date().toISOString();
const list = (value) => (value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const oneOf = (value, allowed, what) => (allowed.includes(value) ? value : fail(`${what} must be one of: ${allowed.join(', ')}`));
const latest = (items, key) => [...new Map(items.map((item) => [item[key], item])).values()];
const flat = (text) => String(text).toLowerCase().replace(/\s+/g, ' ').trim();
// The name of an account, however it was written.
const bare = (name) => flat(name).replace(/^@/, '');
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const howSure = (checked) => (checked === 'terminal' ? 'confirmed in a terminal' : checked ? 'checked against the conversation' : 'not checked: no conversation to check against');
// How the human answers outside the agent, on any host.
const confirmBy = (root, slug) => `node "${SELF}" confirm --dir "${root}" --slug ${slug}`;
// What is printed comes from the state and the tracker too: none of it may move the cursor or hide text.
const say = (text) => process.stdout.write(`${plain(text)}\n`);

export function parse(argv, known = OPTIONS, help = 'xf help') {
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
    if (!known.has(name)) fail(`unknown option --${name}: \`${help}\` lists them`);
    opts[name] = FLAGS.has(name) || (inline ?? own[++i] ?? fail(`--${name} needs a value (a + that stands alone separates commands: as a value, write --${name}=+)`));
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
  const file = own(root, slug, 'state.json');
  let s;
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    // The parser's own message would quote the file.
    if (!(error instanceof SyntaxError)) fail(`cannot read ${file}: ${error.message}`);
  }
  if (Object(s) !== s) fail(`cannot read ${file}: it does not hold a JSON object`);
  s.mandate = { allows: [], maxWriters: 3, maxFixCycles: 2, ...s.mandate };
  s.tickets = (s.tickets ?? []).map((t) => ({ type: 'build', risk: 'normal', status: 'todo', reviews: 0, ...t, deps: t.deps ?? [], files: t.files ?? [], evidence: t.evidence ?? [], notes: t.notes ?? [] }));
  s.gates = (s.gates ?? []).map((g) => ({ ...g, blocks: g.blocks ?? [] }));
  s.decisions ??= [];
  s.aways ??= [];
  return s;
}
const slugs = (root) =>
  fs.existsSync(ws(root)) ? fs.readdirSync(ws(root)).filter((dir) => fs.existsSync(ws(root, dir, 'state.json'))).sort() : [];

// A path under .xtremeflow to read the state from or to write to. A repository can bring symbolic links,
// or names in its state, that would lead somewhere else.
function own(root, ...parts) {
  let at = root;
  for (const part of ['.xtremeflow', ...parts]) {
    at = path.join(at, part);
    if (part === '..' || /[\\/]/.test(part) || fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink())
      fail(`xf reads and writes only inside .xtremeflow, and ${at} is a symbolic link or leads out of it`);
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
//   results  what a shell command (no `tool`) or an MCP tool returned: { tool, input, text };
//            null on a host where xf does not read them
//   reports  what an agent reported: { role, started, text }, and `cut` when the rest of it is lost
// or `missing`, why there is none. A host whose conversation xf can read gets its reader here.
function conversation(confirm) {
  if (process.env.CLAUDECODE) return claudeCode(confirm);
  if ((process.env.ANTIGRAVITY_AGENT ?? process.env.ANTIGRAVITY_CONVERSATION_ID) !== undefined) return antigravity(confirm);
  return { missing: 'xf cannot read the conversation on this host' };
}

const textOf = (content) => (Array.isArray(content) ? content.filter((block) => block.type === 'text').map((block) => block.text).join('\n') : String(content ?? ''));
const transcripts = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

// The transcript of this Claude Code session. One that cannot be found is a refusal, never a pass. Its
// format is undocumented, so an entry of unknown shape is nobody's: that too ends in a refusal.
function claudeCode(confirm) {
  const id = process.env.CLAUDE_CODE_SESSION_ID ?? '';
  const projects = transcripts();
  const files = /^[\w-]+$/.test(id) && fs.existsSync(projects)
    ? fs.readdirSync(projects).map((project) => path.join(projects, project, `${id}.jsonl`)).filter((file) => fs.existsSync(file)) : [];
  if (!files.length) fail(`cannot find the transcript of this session, so nothing the human said can be checked. Ask them to start one that keeps it: Claude Code 2.1.132 or later, without CLAUDE_CODE_SKIP_PROMPT_HISTORY and without --no-session-persistence. Or they answer in a terminal of their own: ${confirm}`);
  const talk = { said: [], shown: [], results: [], reports: [] };
  const calls = new Map();
  const agents = new Map();
  // An agent's report arrives as the result of its launch, which may begin with a header line, in the
  // notification that it finished, or as a message from it, which the result of its launch ties to the
  // call. Each has its own wrapping, and only that is taken off: what the agent wrote above a ruling stays,
  // and so does a header line that names a gate, which may hold it.
  const arrived = (call, text) => {
    const { name, input = {}, at } = calls.get(call) ?? {};
    if (name === 'Bash') talk.results.push({ input: String(input.command), text });
    if (name?.startsWith('mcp__')) talk.results.push({ tool: name.split('__').at(-1), input: JSON.stringify(input), text });
    if (['Agent', 'Task'].includes(name))
      talk.reports.push({ role: `${input.subagent_type} ${input.description}`, started: at, text: text.replace(/^\s*<task-notification>[^]*?<result>|^(?:Another Claude session sent a message:\n)?<agent-message [^>\n]*>\n(?:\[Subagent hand-back\] (?!.*Gate:).*\n)?|^\[Subagent hand-back\] (?!.*Gate:).*\n/, '').replace(/^\s*\[harness: (?!.*Gate:).*\n/, '') });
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

// The transcript of this Antigravity conversation. It marks a prompt from `agy -p`, or from a parent agent,
// as the human's, so a message counts only when the history of typed prompts has it too. Its format is
// undocumented: a step of unknown shape is nobody's.
function antigravity(confirm) {
  const home = path.join(os.homedir(), '.gemini', 'antigravity-cli');
  const id = process.env.ANTIGRAVITY_CONVERSATION_ID ?? '';
  const lines = (...parts) => {
    const file = path.join(home, ...parts);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').map(parsed).filter(Boolean) : [];
  };
  const log = (name) => (/^[\w-]+$/.test(id) ? lines('brain', id, '.system_generated', 'logs', name) : []);
  const briefs = log('transcript.jsonl').filter((step) => Number.isInteger(step.step_index) && Date.parse(step.created_at));
  if (!briefs.length) fail(`cannot find the transcript of this Antigravity conversation in a form xf knows, so nothing the human said can be checked. They answer in a terminal of their own: ${confirm}`);
  // The transcript cuts long steps short; its full version has them whole.
  const nameOf = ({ step_index, type }) => `${step_index} ${type}`;
  const full = new Map(log('transcript_full.jsonl').map((step) => [nameOf(step), step]));
  const steps = briefs.map((brief) => ({ ...((brief.truncated_fields?.length && full.get(nameOf(brief))) || brief), time: Date.parse(brief.created_at) }));
  const history = lines('history.jsonl').filter((entry) => entry.conversationId === id);
  const talk = { said: [], shown: [], results: null, reports: [] };
  const children = launchedIn(steps);
  for (const { source, type, content, truncated_fields: cut, time } of steps) {
    const text = String(content ?? '');
    if (source === 'USER_EXPLICIT' && type === 'USER_INPUT') {
      const [, sent = ''] = text.match(/^\s*<USER_REQUEST>([^]*?)<\/USER_REQUEST>/) ?? [];
      const entry = history.find(({ display, timestamp }) => flat(display) === flat(sent) && Math.abs(timestamp - time) < 5000);
      if (entry) talk.said.push({ at: new Date(Number(entry.timestamp)).toISOString(), text: sent.trim() });
    }
    // The time has whole seconds, and a reply may follow a command within the same one.
    if (type === 'PLANNER_RESPONSE' && text) talk.shown.push({ at: new Date(time + 999).toISOString(), text });
    if (source === 'SYSTEM' && type === 'SYSTEM_MESSAGE') {
      const [, sender, report] = text.match(/\[Message\] .*?\bsender=(\S+).*?\bcontent=([^]*)/) ?? [];
      // The output of a shell task is nobody's ruling, and a notice from the host counts only when it is whole.
      if (!sender || /\/task-\d+$/.test(sender) || (sender === 'system' && cut?.length)) continue;
      // An approval needs a known sender and the whole text, and starts the report. A child's HOLD needs neither.
      const child = children.get(sender) ?? { role: 'xf-approver', started: new Date(time).toISOString(), unknown: true };
      talk.reports.push({ ...child, cut: Boolean(cut?.length) && (!child.unknown || /Gate:/.test(report)), text: `${child.unknown || cut?.length ? '(not a ruling)\n' : ''}${report.replace(/\s*<\/SYSTEM_MESSAGE>\s*$/, '')}` });
    }
  }
  return talk;
}

// The children that an Antigravity conversation launched, by id. A result names no call: the results of a turn
// are the model's own steps after the calls, in the same order. A failed call leaves none, so a turn with
// another number of them is not paired, and its children have no role.
function launchedIn(steps) {
  const children = new Map();
  const value = (arg) => (typeof arg === 'string' ? parsed(arg) ?? arg : arg);
  const turns = [];
  for (const step of steps) {
    if (step.type === 'PLANNER_RESPONSE') turns.push({ calls: Array.isArray(step.tool_calls) ? step.tool_calls : [], results: [] });
    else if (step.source === 'MODEL') turns.at(-1)?.results.push(step);
  }
  for (const { calls, results } of turns.filter((turn) => turn.calls.length === turn.results.length))
    calls.forEach((call, i) => {
      const { content, time } = results[i];
      const text = String(content);
      if (call?.name !== 'invoke_subagent' || !/Created the following subagent/.test(text)) return;
      const args = value(call.args);
      const launches = [value(args?.Subagents) ?? args].flat();
      const ids = [...text.matchAll(/"conversationId"\s*:\s*"([\w-]+)"/g)].map(([, child]) => child);
      if (ids.length === launches.length)
        launches.forEach((launch, k) => children.set(ids[k], { role: `${value(launch?.TypeName)} ${value(launch?.Role)}`, started: new Date(time).toISOString() }));
    });
  return children;
}

// ---------- answers ----------

const escaped = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
const literal = (words) => flat(words).split(' ').map(escaped).join('\\s+');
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
// a code fence or not; what follows may quote anything. A HOLD is final, so one counts wherever it stands,
// and a report on this gate, or on none it still names, counts as one when the rest of it is lost.
function ruled(reports, slug, gate) {
  const theirs = reports.filter(({ role, started }) => /xf-approver/.test(role) && started > gate.opened);
  const named = `Gate:\\W*${slug}\\W+${gate.id}\\b`;
  if (theirs.some(({ text, cut }) => new RegExp(`${named}\\W+Ruling:\\W*HOLD\\b`).test(text) || (cut && (new RegExp(named).test(text) || !/Gate:\W*\S+\W+G-\d/.test(text))))) return { ruling: 'HOLD' };
  const [, , , ruling, allow] = theirs.map(({ text }) => text.match(/^\s*(?:```\w*\n\s*)?Gate: (\S+) (G-\d+) *\n *Ruling: (APPROVE|REJECT) *(?:\n *Allow:(.*))?(?=\n|<\/result>|$)/) ?? [])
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
// The ship approval that counts, or null: the latest ship gate's, and only until a ticket goes back to work.
const shipped = (state) => {
  const gate = state.gates.findLast((g) => g.kind === 'ship');
  return gate?.status === 'approved' && !state.tickets.some((t) => t.started > gate.at) ? gate : null;
};
const unsettled = (state) => {
  const open = state.tickets.filter((t) => !SETTLED.includes(t.status)).map((t) => t.id);
  return open.length ? [`tickets still open: ${open.join(', ')}`] : [];
};
const ASK_MERGE = 'xf gate open ship --question "..." --allow merge';
// Why the latest ship gate that asked for the merge does not cover it now, or null.
function uncovered(state, asked) {
  const again = `. Ask again: ${ASK_MERGE}`;
  if (asked.status === 'open') return `${asked.id} asks for it and waits for the human's answer`;
  if (asked.status === 'rejected') return `${asked.id} was rejected${again}`;
  if (!asked.allows?.includes('merge')) return `${asked.id} was approved without the merge${again}`;
  if (shipped(state) !== asked) return `work started again or another ship gate was opened since ${asked.id} allowed it${again}`;
  const [tickets] = unsettled(state);
  if (tickets) return `${asked.id} allows it only once every ticket is settled (${tickets})`;
  const open = state.gates.find((g) => g.status === 'open');
  if (open) return `${open.id} is still open: the human answers it first`;
  // Which of two answers was said last cannot be told from when they were recorded, so neither is a yes.
  const other = state.gates.find((g) => g.at > asked.opened && (g.status === 'rejected' || g.kind === 'launch'));
  if (other) return `${other.id} was ${other.status} after ${asked.id} was opened${again}`;
  return ['delivering', 'blocked'].includes(state.status) ? null : `the status is ${state.status}, and ${asked.id} allows it only while the work is delivering or blocked`;
}
// A ticket owns its files from the moment work starts until it is accepted.
// A dependency that was dropped will never be accepted: the plan must be changed around it.
const orphans = (state) => state.tickets.filter((t) => !SETTLED.includes(t.status))
  .flatMap((t) => t.deps.filter((d) => state.tickets.find((x) => x.id === d)?.status === 'dropped').map((d) => `${t.id} depends on ${d}, which was dropped: xf ticket edit ${t.id} --deps "<the rest>", or drop it too`));
const moving = (ticket) => ['in-progress', 'in-review'].includes(ticket.status);
// A ticket that someone else holds may be at work whatever its status says here.
const heldElsewhere = (ticket) => Boolean(ticket.held) && !SETTLED.includes(ticket.status);
const owners = (state) => state.tickets.filter((t) => moving(t) || heldElsewhere(t));
const writers = (state) => state.tickets.filter((t) => t.status === 'in-progress' && !t.held).length;
// Proof counts from the moment work last started: a fix or a reopen makes earlier evidence stale.
const fresh = (ticket) => ticket.evidence.filter((e) => e.at > (ticket.started ?? ''));
// The fixed prefix of a glob, in one spelling. An absolute path, one that leaves the repository, or one
// that goes up behind a wildcard claims everything. A bracket is part of ordinary paths: app/[id]/page.tsx.
const stem = (glob) => {
  const [fixed, ...rest] = glob.replaceAll('\\', '/').toLowerCase().split(/[*?{]/);
  const at = path.posix.normalize(fixed);
  return /^(\/|[a-z]:|\.\/?$|\.\.(\/|$))/.test(at) || /(^|[/*,])\.\.([/*,}]|$)/.test(rest.join('*')) ? '' : at;
};
// Two claims overlap when one glob's fixed prefix contains the other's. No claim is a claim on everything.
const stems = (ticket) => (ticket.files.length ? ticket.files.map(stem) : ['']);
const overlap = (a, b) => stems(a).some((x) => stems(b).some((y) => x.startsWith(y) || y.startsWith(x)));
// Everything a ticket waits for, directly or not.
function needs(state, ticket, seen = new Set()) {
  for (const dep of ticket.deps.filter((d) => !seen.has(d))) {
    seen.add(dep);
    needs(state, state.tickets.find((t) => t.id === dep) ?? { deps: [] }, seen);
  }
  return seen;
}
// Whether two tickets may not be at work at once. One held elsewhere that has not started here claims
// nothing against what it waits for, or both would wait forever. Two held ones are not ours to order.
const clash = (state, a, b) => overlap(a, b) && !(a.held && b.held)
  && ![[a, b], [b, a]].some(([held, other]) => held.held && !moving(held) && needs(state, held).has(other.id));

function free(state, t) {
  const gates = holding(state, t.id);
  if (gates.length) fail(`${t.id} is held by open gate ${gates.map((g) => g.id).join(', ')}`);
}

// Who holds a ticket, in small letters: sync writes several with commas between them.
const holdersOf = (t) => [t.held ?? '', ...list(t.held)].map(bare);

// Remembers who owned or held a ticket until now: they stay somebody of this plan.
function parted(state, name) {
  if (name) state.people = [...new Set([...(state.people ?? []), name])];
}

// Refuses to accept a ticket whose last part is still to come.
function whole(t) {
  if (t.openPart) fail(`${t.id} cannot be accepted, a part is still open: ${t.openPart}. Once that is merged too: xf ticket edit ${t.id} --open-part none`);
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

// Why the loop may take an outward step now; refuses when it may not.
function mandated(root, slug, action) {
  oneOf(action, MANDATE, 'action');
  const s = read(root, slug);
  const away = limiting(root, s).find(({ until, allows }) => !(until > now() && allows.includes(action)));
  const asked = action === 'merge' && s.gates.findLast((g) => g.kind === 'ship' && g.asks);
  // That gate decides, until a launch that was asked for after its answer is approved.
  const byShip = asked && !s.gates.some((g) => g.kind === 'launch' && g.status === 'approved' && g.opened > asked.at);
  if (byShip) {
    const why = uncovered(s, asked);
    if (why) fail(`merge is not allowed: ${why}`);
  } else {
    const how = action === 'merge' && `ask for it at the ship gate (${ASK_MERGE})`;
    if (s.mandate.until <= now()) fail(`the mandate was given by proxy and ended ${s.mandate.until}: ${how || 'open a launch gate for the human to answer (xf gate open launch --question "...")'}`);
    if (!s.mandate.allows.includes(action)) fail(`the mandate does not allow ${action}: ${how || 'raise an outward gate (xf gate open outward --question "...")'}`);
  }
  if (away)
    fail(`${away.by} is ${away.until > now() ? `away and did not leave ${action}` : `not back, and what they left ended ${away.until}`}: ${action} waits for them. Once they are back: xf away end --slug ${away.slug}`);
  return `yes: the ${byShip ? `ship approval allows merge (${howSure(asked.checked)})` : `mandate allows ${action}`}`;
}

// The file of a program on Windows, or null. Windows itself would look in the working folder first, where a
// repository could bring a git.exe of its own.
export function onWindowsPath(name, PATH, cwd, exists = fs.existsSync) {
  const { isAbsolute, join, parse, relative } = path.win32;
  const dirs = PATH.split(';').map((dir) => dir.replaceAll('"', '')).filter((dir) => isAbsolute(dir) && parse(dir).root.length > 1 && relative(cwd, dir));
  return dirs.map((dir) => join(dir, `${name}.exe`)).find((file) => exists(file)) ?? null;
}
const programs = {};
// Runs git or gh with its arguments as they are. Only xf-run and xf-ticket come here.
function tool(name, args, options) {
  programs[name] ??= process.platform === 'win32' ? onWindowsPath(name, process.env.PATH ?? '', process.cwd()) : name;
  if (!programs[name]) return { status: null, error: new Error(`there is no ${name}.exe on the PATH`) };
  return spawnSync(programs[name], args, { encoding: 'utf8', maxBuffer: 1 << 26, ...options });
}
// A repository's fsmonitor setting names a program that git would start.
const gitRun = (cwd, args) => tool('git', ['-c', 'core.fsmonitor=false', ...args], { cwd });

// The later of a time and the last time the human left, in any initiative: what they sent before they left
// may be how they said that they are leaving.
const sinceLeft = (root, time) => [time, ...slugs(root).flatMap((slug) => read(root, slug).aways.map((away) => away.from))].sort().at(-1);
// The away that the human has not come back from. Its limits hold until they do.
const gone = (state) => state.aways.find((away) => !away.ended);
// The aways that limit an initiative: its own, or else those from every other, because the human is one person.
const limiting = (root, state) => (gone(state) ? [state] : slugs(root).map((slug) => read(root, slug))).filter(gone).map((s) => ({ slug: s.slug, ...gone(s) }));
const endFirst = (root, state, away) => (away.slug === state.slug ? '' : `. If they are back, they first end that away: ${confirmBy(root, away.slug)}`);
// The delegation in force: what they left ends with their time, whether they are back or not.
const awayNow = (state) => (gone(state)?.until > now() ? gone(state) : null);

// Why a proxy may not decide a gate, or null. A gate that names no ticket is about all of them.
function onlyHuman(state, gate, approving) {
  if (!awayNow(state)) return 'no delegation is in force, so the human answers it: --by <human> --note "<their words>"';
  if (!PROXY_KIND.includes(gate.kind)) return `only the human decides a gate of kind ${gate.kind}`;
  if (gate.lowersRisk) return 'only the human lowers a risk';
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

// Whether the human answered this gate from the account that it was closed by. In the chat, that is only a name the orchestrator gave.
const byLink = (g) => Boolean(g.checked && !g.proxy && g.link && !g.said);

// Whether an account is a colleague's: it is one that the plan names, now or before, as owner, holder or reporter
// of a ticket. It is the human's own when they answered by link from it or typed it in xf confirm, or when they
// work alone: claims are off, the plan names no other account, and it owns a ticket that was not dropped.
function colleague(state, by) {
  const shown = (name) => bare(name.replace(/\p{Cf}/gu, ''));
  const names = [...(state.people ?? []), ...state.tickets.flatMap((t) => [t.owner, t.held, ...t.evidence.map((e) => e.reportedBy)])].filter(Boolean).map(shown);
  const is = (name) => shown(name) === shown(by);
  if (!names.some((name) => is(name) || mentions(name.replaceAll('/', ' '), shown(by)))) return false;
  if (state.gates.some((g) => (byLink(g) || g.checked === 'terminal') && is(g.by))) return false;
  return Boolean(state.claims) || !names.every(is) || !state.tickets.some((t) => t.status !== 'dropped' && t.owner);
}

// The human's answer to a gate, once it is proven as far as this host allows.
function byHuman(root, state, gate, { by, note, link }) {
  const confirm = confirmBy(root, state.slug);
  const { missing, said, results } = conversation(confirm);
  const [away] = missing ? limiting(root, state) : [];
  if (away) fail(`${gate.id}: ${away.by} is away (${away.slug}), and ${missing}, so an answer given here closes nothing. They answer in a terminal of their own: ${confirm}${endFirst(root, state, away)}`);
  const other = link && colleague(state, by);
  const notTheirs = () => fail(`${gate.id}: ${by} is, or was, an owner, holder or reporter of a ticket in this plan, so a comment from it is no answer of the human, also when they named it here. They answer in the chat, which you record with their own name as --by, or in a terminal of their own: ${confirm}`);
  if (missing) return other ? notTheirs() : { by, checked: false };
  const since = sinceLeft(root, gate.opened);
  const found = answer(said, note, since);
  if (found) return { by, checked: true, message: found.text, said: found.at };
  const when = `since the gate opened${since === gate.opened ? '' : ' and they left'}`;
  if (!link) fail(`resolve ${gate.id} with the human's answer: --note "<their words>", whole sentences of a message they typed here ${when}. None yet: present the request in the chat, where a choice in AskUserQuestion does not count, and end your turn. Given in the tracker: fetch the comment, then add --link <its url>. On any host they can also answer in a terminal of their own: ${confirm}`);
  if (!results) fail(`${gate.id}: xf cannot check a tracker answer on this host. The human confirms it here, or in a terminal of their own: ${confirm}`);
  // Who a gate was closed by is an account only when it was answered in the tracker; otherwise it is a name the orchestrator gave.
  const theirs = [...said.map(({ text }) => text), ...state.aways.map((away) => away.message),
    ...state.gates.filter((g) => g.checked && !g.proxy).flatMap((g) => [byLink(g) ? g.by : '', g.message ?? ''])];
  if (!theirs.some((text) => mentions(typedIn(text), by)))
    fail(`${gate.id}: the human has not named the account ${by} here, in the answer to an earlier gate or in the one that began an away, so a comment from it is no answer. Ask them, or have them answer in a terminal of their own: ${confirm}`);
  if (other) notTheirs();
  const posted = comment(results, { link, by, note }, since)
    ?? fail(`${gate.id}: no tracker record ${when} has this link, ${by} as its author and these words. Fetch the comment as JSON, in a call of its own, with gh or glab (issue, pr or mr view, or api on that issue or comment, without --jq or --template) or an MCP tool for issues, and pass the link as that prints it (on GitLab the issue's, fetched with its comments). A tracker that gives no such record: have the human confirm the answer here, or in a terminal of their own: ${confirm}`);
  return { by, checked: true, message: posted.body };
}

// What xf-approver ruled on a gate, and the actions that it and the human both allow.
function byProxy(root, state, gate, file) {
  const { missing, reports = file ? [reportIn(file)] : [] } = conversation(confirmBy(root, state.slug));
  if (!missing && file) fail('--report is only for a host whose conversation xf cannot read: here it finds the report itself');
  const [left] = missing && !awayNow(state) ? limiting(root, state) : [];
  if (left) fail(`${gate.id}: no delegation is in force, and ${left.by} is not back (${left.slug}). They answer in a terminal of their own: ${confirmBy(root, state.slug)}${endFirst(root, state, left)}`);
  // Terms that were agreed where rulings are checked did not leave the gates to an unchecked one.
  if (missing && awayNow(state) && !awayNow(state).onTrust) fail(`${gate.id}: a ruling must be checked against the conversation, and ${missing}. The gate waits for the human`);
  if (missing && !file) fail(`${gate.id}: ${onlyHuman(state, gate, false) ?? `${missing}, so save the report of xf-approver as it is and add --report <file>. The ruling is recorded as not checked`}`);
  const { ruling, allow = '' } = ruled(reports, state.slug, gate);
  // A HOLD that nobody recorded binds as well, but must not keep this one from being recorded.
  for (const g of state.gates) if (ruling !== 'HOLD' && g.status === 'open' && ruled(reports, state.slug, g).ruling === 'HOLD') g.held ??= 'its report was not recorded';
  const problem = onlyHuman(state, gate, ruling === 'APPROVE');
  if (problem) fail(`${gate.id}: ${problem}`);
  if (!ruling) fail(`${gate.id}: no ruling by xf-approver since it opened. Dispatch that role with the request and the evidence, or a generic subagent with the role's body and xf-approver in the dispatch's description (in Antigravity: its Role). Its report starts with the lines "Gate: ${state.slug} ${gate.id}" and "Ruling: ..."`);
  const asked = gate.kind === 'launch' && ruling === 'APPROVE' ? list(allow.replaceAll('`', '')).filter((item) => item !== '-') : [];
  const odd = asked.find((item) => !MANDATE.includes(item));
  if (odd) fail(`${gate.id}: the approver's Allow line holds "${odd}", which is no mandate action. Have it report again with only these on that line: ${LEAVABLE.join(', ')}, or "-"`);
  const away = awayNow(state);
  return { ruling, allows: away.allows.filter((action) => asked.includes(action)), signed: { by: `xf-approver for ${away.by}`, proxy: true, checked: !missing } };
}

// An approver's report that the orchestrator saved. The file's own time stands in for the dispatch's.
function reportIn(file) {
  try {
    return { role: 'xf-approver', started: fs.statSync(file).mtime.toISOString(), text: fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') };
  } catch (error) {
    return fail(`cannot read the report: ${error.message}`);
  }
}

// Closes a gate with an answer that was proven as far as it can be, and returns what to tell.
function close(state, gate, { approved, allows, limits, ...answer }) {
  Object.assign(gate, { status: approved ? 'approved' : 'rejected', link: null, ...answer, at: now() });
  const lines = [`${gate.id}: ${gate.status} by ${gate.by} (${howSure(gate.checked)})`];
  if (gate.kind === 'launch' && approved) {
    // The human who comes back is told, since the lower limit stays.
    const { maxWriters, maxFixCycles } = state.mandate;
    if (gate.proxy && (limits.maxWriters < maxWriters || limits.maxFixCycles < maxFixCycles)) gate.lowered = `writers ${maxWriters} to ${limits.maxWriters}, fix cycles ${maxFixCycles} to ${limits.maxFixCycles}`;
    state.mandate = { allows, ...limits, approvedBy: gate.by, approvedAt: gate.at, ...(gate.proxy && { until: gone(state).until }) };
    lines.push(mandateLine(state.mandate));
  }
  if (gate.kind === 'ship' && gate.asks && approved) {
    gate.allows = allows;
    lines.push(`merge: ${allows.length ? 'covered by this approval. Run `xf can merge` right before it: a later answer, an open gate or an open ticket can take it back' : 'not covered by this approval, whatever the mandate lists, until a later ship or launch approval allows it'}`);
  }
  if (lines.length > 1 && gate.message) lines.push(`given with: ${gate.message}`);
  if (state.status === 'waiting-human' && !state.gates.some((g) => g.status === 'open')) {
    moveInitiative(state, launched(state) ? 'delivering' : 'shaping');
    lines.push(`status: ${state.status}`);
  }
  const extra = gate.asks?.length && approved ? allows.filter((action) => !gate.asks.includes(action)) : [];
  if (extra.length) lines.push(`more than the gate asked for: ${extra.join(', ')}`);
  return lines.join('\n');
}

// Begins an away on the terms that were asked, and returns what to tell.
function leave(state, answer) {
  const { at, paragraph, ...terms } = state.terms;
  const last = state.aways.at(-1);
  // New terms while they are away extend it: what counts is when they really left.
  const extended = last && !last.ended && { since: last.since ?? last.from };
  if (last) last.ended ??= now();
  if (state.mandate.until > now()) state.mandate.until = terms.until;
  state.aways.push({ ...terms, ...answer, from: now(), ...extended, ended: null });
  state.terms = null;
  return `${terms.by} is away until ${terms.until}, leaving ${terms.allows.join(', ') || 'no outward action'} (${howSure(answer.checked)})`;
}

// Text without control and formatting characters, which could hide or repaint what the human reads.
const HIDDEN = /[^\P{Cc}\n]|[^\P{Cf}\u200c\u200d]|[\u2028\u2029]/gu;
const plain = (text) => text.replace(HIDDEN, ' ');
// In JSON they are written as escapes, so that who parses it gets what the state holds.
const asJson = (value) => JSON.stringify(value, null, 2).replace(HIDDEN, (found) => found.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));

// The text of an option that takes one line, trimmed. Two joiners are part of how some names are written.
function oneLine(name, value) {
  const text = ['owner', 'held', 'reported-by'].includes(name) ? value.replace(/[\u200c\u200d]/g, '') : value;
  if (/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text)) fail(`--${name} takes one line of text, without formatting characters`);
  return text.trim();
}

const mandateLine = (m) => `mandate: ${m.allows.join(', ') || 'no outward action'} | writers <= ${m.maxWriters} | fix cycles <= ${m.maxFixCycles}`;

// The limits that the options name, over those that hold without them.
function limited(opts, { maxWriters, maxFixCycles }) {
  const limit = (name, current) => (opts[name] === undefined ? current : Number.isInteger(Number(opts[name])) && Number(opts[name]) > 0 ? Number(opts[name]) : fail('limits must be positive integers'));
  return { maxWriters: limit('max-writers', maxWriters), maxFixCycles: limit('max-fix-cycles', maxFixCycles) };
}

// What waits for the human, as `xf confirm` shows it: the text, the answers it takes, and how one is recorded.
function questions(state) {
  const { allows: allowed, maxWriters, maxFixCycles } = state.mandate;
  const limits = (g) => ({ maxWriters, maxFixCycles, ...g.limits });
  // Every further line of a text that an agent wrote is marked, so that it cannot pass for one of ours.
  const quoted = (text) => String(text).replace(/\n/g, '\n  | ');
  const held = (g) => (WHOLE.includes(g.kind) ? 'the whole initiative' : g.blocks.map((id) => (id === '*' ? 'every ticket' : quoted(`${id} ${state.tickets.find((t) => t.id === id)?.title ?? ''}`))).join('; ') || 'no ticket');
  const more = '(?![\\w-])[^?？؟]*';
  const away = gone(state);
  const all = [
    away && {
      text: `${quoted(away.by)} is away until ${away.until}, leaving ${away.allows.join(', ') || 'no outward action'}. Are you back?`,
      form: 'end away',
      fits: /^end away$/i,
      record: (s, { typed }) => {
        Object.assign(gone(s), { ended: now(), back: { checked: 'terminal', message: typed } });
        return `${away.by} is back (${howSure('terminal')})`;
      },
    },
    ...state.gates.filter((g) => g.status === 'open').map((g) => ({
      text: [
        `${g.id} ${g.kind}: ${quoted(g.question)}`,
        `Recommendation: ${quoted(g.recommend ?? 'none')}`,
        `Holds: ${held(g)}`,
        ...(g.held ? [`Held by the approver: ${quoted(g.held)}`] : []),
        ...(g.kind === 'launch' ? [
          'Tickets:',
          ...state.tickets.filter((x) => x.status !== 'dropped').map((x) => `  ${x.id} ${quoted(x.title)} (${x.type}, ${x.risk} risk)${quoted(bracketed(assigned(x)))}${x.held ? `  held by ${quoted(x.held)}, elsewhere` : ''}`),
          `Actions asked for: ${g.asks?.join(', ') || 'none named'}`,
          `Allowed now: ${allowed.join(', ') || 'none'}. What you allow replaces that list.`,
          `Limits: ${limits(g).maxWriters} writers at a time, ${limits(g).maxFixCycles} fix cycles per ticket. Approving sets them. For other numbers, reject it and say which.`,
        ] : []),
        ...(g.kind === 'ship' ? droppedAtRisk(state).map(quoted) : []),
        ...(g.kind === 'ship' && g.asks ? ['Approving it allows the merge. If you have a condition, reject it and say why.'] : []),
      ].join('\n'),
      form: `approve ${g.id}" or "reject ${g.id}`,
      // An approval that allows the merge takes no further words: they could say not to merge.
      fits: new RegExp(`^(?:approve ${literal(g.id)}${g.kind === 'ship' && g.asks ? '' : more}|reject ${literal(g.id)}${more})$`, 'i'),
      gate: g,
      record: (s, { typed, by, allows }) => close(s, s.gates.find((x) => x.id === g.id), { approved: /^approve/i.test(typed), allows: g.kind === 'ship' ? g.asks : allows, limits: limits(g), by, checked: 'terminal', note: typed, message: typed }),
    })),
    state.terms?.until > now() && {
      text: `${quoted(state.terms.by)} wants to leave. The terms:\n  | ${quoted(state.terms.paragraph)}\nIf they are wrong, skip this and tell the agent what to correct.`,
      form: 'start away',
      fits: /^start away$/i,
      record: (s, { typed }) => leave(s, { words: typed, message: typed, checked: 'terminal' }),
    },
  ];
  return all.filter(Boolean).map((question) => ({ ...question, text: plain(`${state.slug}: ${quoted(state.title)}\n${question.text}`) }));
}

function setRisk(root, state, item, wanted) {
  const risk = oneOf(wanted, RISK, 'risk');
  const [away] = limiting(root, state);
  if (away && RISK.indexOf(risk) < RISK.indexOf(item.risk)) fail(`the risk stays ${item.risk}: nobody lowers one while the human is away. Once they are back: xf away end --slug ${away.slug}`);
  item.risk = risk;
}

function graphProblems(state) {
  const ids = new Set(state.tickets.map((t) => t.id));
  const problems = state.tickets.flatMap((t) => t.deps.filter((d) => !ids.has(d)).map((d) => `${t.id} depends on unknown ticket ${d}`));
  const loop = cycle(state.tickets);
  if (loop) problems.push(`dependency cycle: ${loop.join(' -> ')}`);
  return problems;
}
// Tickets without the model and effort that the human approves with the plan. Work that was launched is never asked.
const unsized = (state) => (launched(state) ? [] : state.tickets.filter((t) => t.status !== 'dropped' && !(t.model && t.effort)).map((t) => {
  const lacks = ['model', 'effort'].filter((name) => !t[name]);
  return `${t.id} has no ${lacks.join(' and no ')}: xf ticket edit ${t.id} ${lacks.map((name) => `--${name} ".."`).join(' ')}`;
}));
const planProblems = (state) => [...(state.tickets.length ? [] : ['the plan has no tickets yet: xf ticket add ...']), ...graphProblems(state), ...unsized(state)];

// The verdicts that count: the latest of each reviewer. One that another side reported replaces none made here.
const verdicts = (evidence) => {
  const all = evidence.filter((e) => e.kind === 'review');
  return [...new Set([...latest(all, 'by'), ...latest(all.filter((e) => !e.reportedBy), 'by')])];
};
const whose = (e) => `${e.by}${e.reportedBy ? `, reported by ${e.reportedBy}, ${e.ref}` : ''}`;
const reported = (ticket) => verdicts(fresh(ticket)).filter((e) => e.reportedBy);

// Why a ticket cannot be accepted yet, or null. Since its work last started, the latest run of
// every check must have passed, and no reviewer's latest verdict may still ask for changes.
function unproven(ticket) {
  const proof = fresh(ticket);
  const runs = latest(proof.filter((e) => e.kind === 'run'), 'label');
  const failing = runs.filter((e) => e.exit !== 0).map((e) => e.label);
  if (failing.length) return `its latest run of "${failing.join('", "')}" failed`;
  if (!runs.length && ticket.type !== 'docs') return 'it has no passing run since its work last started: record its checks with xf-run';
  const reviews = verdicts(proof);
  if (!reviews.length) return `it has no review since its work last started: xf review ${ticket.id} approve|changes --by <reviewer> --note "..."`;
  const against = reviews.filter((e) => e.verdict === 'changes').map(whose);
  return against.length ? `${against.join(', ')} asked for changes` : null;
}

// Whether a verdict's --by is this role: its name alone, or followed by a comma or a bracket.
const speaksAs = (role, by) => new RegExp(`^(xtremeflow:)?${role}(?=$|,| ?[[(])`).test(by);
const sameCommit = (a, b) => a.startsWith(b) || b.startsWith(a);

// Findings that may be QA's: a name that is nearly xf-qa counts, so that clearing one finding hides no other.
// Those of the reviewer and of security are left aside only where accepting the ticket needs their own passing verdict.
const findings = (ticket) => ticket.evidence.filter((e) => e.verdict === 'changes' && !(owesVerdicts(ticket) && ['xf-reviewer', 'xf-security'].some((role) => speaksAs(role, e.by))));
// QA's finding that a run can clear, or undefined: its latest verdict, when that names a run and is the only
// finding. Accepting the ticket, or a change of its risk or type, ends it.
const testable = (ticket) => {
  const verdict = ticket.evidence.findLast((e) => e.kind === 'review' && !e.reportedBy && speaksAs('xf-qa', e.by));
  return verdict?.run && findings(ticket).length === 1 && verdict.at > (ticket.settled ?? '') ? verdict : undefined;
};
// The finding that the latest run with this label clears, and that run. Refuses when anything is missing.
function clearance(ticket, label) {
  const finding = testable(ticket);
  if (!finding) fail(`${ticket.id} has no open finding of xf-qa that a run can clear: only xf-qa itself passes it`);
  const refuse = (why) => fail(`the run "${label}" does not clear the finding of ${finding.by}: ${why}`);
  if (label !== finding.run) refuse(`its tests failed in the run "${finding.run}"`);
  if (!(ticket.started > finding.at)) refuse('the work has not started again since');
  const run = ticket.evidence.findLast((e) => e.kind === 'run' && e.label === label);
  if (!fresh(ticket).includes(run)) refuse('it ran before the work last started');
  if (run.cmd !== finding.cmd || run.dir !== finding.dir) refuse(`it is not the command, in the directory, that failed at ${finding.commit}`);
  if (run.exit !== 0) refuse('it failed');
  if (run.dirty) refuse('it ran with uncommitted changes, or while the commit changed');
  if (sameCommit(run.sha, finding.commit)) refuse('it ran at the commit of the finding');
  if (!run.contains) refuse(`its commit does not contain ${finding.commit}. After a rebase or a squash xf-qa looks again`);
  if (run.changed.length) refuse(`${run.changed.join(', ')} changed since ${finding.commit}, or was not in it`);
  return { finding, run };
}

const owesVerdicts = (ticket) => ticket.risk !== 'normal' && ['build', 'ops'].includes(ticket.type);
// Whether the human, and no approver, answered a gate that fits about this very ticket since the launch
// they last approved. Before a launch there is nothing to ask about.
const answeredFor = (state, id, fits) => {
  const launch = state.gates.findLast((g) => g.kind === 'launch' && g.status === 'approved');
  return !launch || state.gates.some((g) => g.status !== 'open' && !g.proxy && g.opened > launch.at && g.blocks.includes(id) && !g.inherited?.includes(id) && fits(g));
};
// What a human who closes the work must know was left out.
const droppedAtRisk = (state) => {
  const dropped = state.tickets.filter((t) => t.status === 'dropped' && t.risk !== 'normal');
  return dropped.length ? ['Dropped at high risk:', ...dropped.map((t) => `  ${t.id} ${t.title}: ${t.notes.filter((n) => n.at >= t.moved).map((n) => n.text).join('; ')}`)] : [];
};

// Which of the verdicts that high risk owes are missing since the work last started, or null.
function unchecked(ticket) {
  if (!owesVerdicts(ticket)) return null;
  const passed = verdicts(fresh(ticket)).filter((e) => e.verdict !== 'changes');
  const missing = HIGH_RISK_ROLES.filter((role) => !passed.some((e) => speaksAs(role, e.by)));
  return missing.length ? `${ticket.risk} risk needs a passing verdict from ${missing.join(', ')} since its work last started, by that name alone or followed by a comma or a bracket. Only the human leaves one out: references/gates.md, Leaving out a high-risk check` : null;
}

// Risks that design.md gives to a ticket whose own file has no acceptance criterion about them.
// A table without an Id column is from an earlier version: nothing to compare.
function unguarded(root, state) {
  const text = (...parts) => {
    const file = own(root, state.slug, ...parts);
    try {
      return fs.readFileSync(file, 'utf8').split(/\r?\n/);
    } catch {
      return null;
    }
  };
  const design = text('design.md') ?? [];
  const from = design.findIndex((line) => /^## Risks\s*$/.test(line)) + 1;
  if (!from) return [];
  const to = design.findIndex((line, i) => i >= from && /^##? /.test(line));
  const [head, , ...rows] = design.slice(from, to < 0 ? undefined : to).filter((line) => /^\s*\|/.test(line)).map((line) => line.split(/(?<!\\)\|/).slice(1).map((cell) => cell.trim()));
  const [risk, ticket] = ['Id', 'Ticket'].map((name) => head?.indexOf(name) ?? -1);
  if (risk < 0 || ticket < 0) return [];
  return rows.filter((row) => row[risk]).flatMap((row) => state.tickets
    .filter((t) => row[ticket]?.split(/[\s,]+/).includes(t.id))
    .filter((t) => text('tickets', `${t.id}.md`)?.every((line) => !(/^\s*[-*] \[[ xX]\] /.test(line) && [...line.matchAll(/\(([^()]*)\)/g)].some(([, ids]) => list(ids).includes(row[risk])))))
    .map((t) => `warning: design.md gives risk ${row[risk]} to ${t.id}, and no acceptance criterion in tickets/${t.id}.md names it as (${row[risk]})`)).map(plain);
}

// Which todo tickets may start now, and why the others must wait. With an owner, only that owner's:
// what another could start claims its files as before, but it is started elsewhere and takes no writer's place here.
function schedule(state, owner) {
  const done = new Set(state.tickets.filter((t) => t.status === 'accepted').map((t) => t.id));
  const start = [];
  const wait = [];
  const others = [];
  const capped = [];
  for (const t of state.tickets.filter((x) => x.status === 'todo')) {
    const missing = t.deps.filter((d) => !done.has(d)).map((d) => (state.tickets.find((x) => x.id === d)?.status === 'dropped' ? `${d} (dropped)` : d));
    const gates = holding(state, t.id);
    const theirs = owner && t.owner?.toLowerCase() !== owner.toLowerCase();
    // One at the limit counts too, so that the limit is the reason only for what a higher one would start.
    const rival = [...owners(state), ...start, ...others, ...(theirs ? [] : capped)].find((other) => clash(state, t, other));
    if (theirs) {
      if (!(t.held || missing.length || gates.length || rival)) others.push(t);
    } else if (t.held) wait.push({ id: t.id, why: `held by ${t.held}, elsewhere` });
    else if (missing.length) wait.push({ id: t.id, why: `waits for ${missing.join(', ')}` });
    else if (gates.length) wait.push({ id: t.id, why: `held by gate ${gates.map((g) => g.id).join(', ')}` });
    else if (rival) wait.push({ id: t.id, why: `shares files with ${rival.id}` });
    else if (writers(state) + start.length >= state.mandate.maxWriters) {
      wait.push({ id: t.id, why: 'writer limit reached' });
      capped.push(t);
    } else start.push(t);
  }
  return { start, wait, others };
}

// Refuses a ticket at work whose files another one claims.
function unshared(state, t) {
  const rival = owners(state).find((other) => other !== t && clash(state, t, other));
  if (rival) fail(`${t.id} shares files with ${rival.id}, which is ${rival.held ? `held by ${rival.held}, elsewhere` : rival.status}: one writer per file set`);
}

// Puts a ticket to work, or back to work. A ticket goes back at most maxFixCycles times
// without the human, whether it returns from review or is reopened after acceptance.
function start(state, t) {
  if (state.status !== 'delivering') fail(`work starts only while the initiative is delivering (now: ${state.status})`);
  const missing = t.deps.filter((d) => ticketOf(state, d).status !== 'accepted');
  if (missing.length) fail(`${t.id} waits for ${missing.join(', ')}`);
  free(state, t);
  unshared(state, t);
  if (!t.held && writers(state) >= state.mandate.maxWriters) fail(`writer limit reached (${state.mandate.maxWriters})`);
  const extended = state.gates.filter((g) => g.kind === 'quality' && g.status === 'approved' && holds(g, t.id)).length;
  if (t.reviews > state.mandate.maxFixCycles + extended)
    fail(`${t.id} has used its ${state.mandate.maxFixCycles} fix cycles: raise a quality gate (xf gate open quality --blocks ${t.id} --question "...")`);
  // Built elsewhere: somebody else held it at its first start here. A second one is a fix made here.
  if (t.held && !t.started) t.elsewhere = true;
  else delete t.elsewhere;
  t.status = 'in-progress';
  t.started = now();
}

// An approved ticket that another change now conflicts with goes back without spending a fix cycle: nothing was
// wrong with its work. Git has to show the conflict, so that the word cannot stand for one.
function spare(root, state, t, to) {
  if (t.status !== 'in-review' || to !== 'in-progress') fail('--conflict goes with a ticket in review that goes back: xf ticket set <id> in-progress --conflict');
  // Once: a conflict can be left unresolved, or made anew, and the branches it is read from are the agent's to name.
  if (t.spared) fail(`${t.id} has had its one round for a conflict: the next is a fix cycle, without --conflict`);
  // Only a ticket that could be accepted as it stands: nothing about its own work is open.
  const open = [unproven(t), unchecked(t)].filter(Boolean);
  if (open.length) fail(`${t.id} goes back as a fix cycle, without --conflict: ${open.join('; ')}`);
  const { base, integration } = state.branch ?? {};
  const mine = t.branch ?? integration;
  if (!mine || !base) fail('--conflict needs the branches: xf set --branch-model <model> --base <branch> --integration <branch>');
  // git answers 1 for a ref it cannot merge too, so only refs that name a commit are asked about.
  const known = (ref) => gitRun(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status === 0;
  const others = [base, `origin/${base}`, integration].filter((ref) => ref && ref !== mine && known(ref));
  // Exit 1 is a conflict; a git that cannot tell shows none.
  if (!known(mine) || !others.some((ref) => gitRun(root, ['merge-tree', '--write-tree', mine, ref]).status === 1))
    fail(`git shows no conflict between ${mine} and ${others.join(', ')}: ${t.id} goes back as a fix cycle, without --conflict`);
  t.reviews -= 1;
  t.spared = true;
}

function moveTicket(root, state, t, to, opts) {
  oneOf(to, Object.keys(MOVES), 'ticket status');
  if (t.status === 'accepted') fail(`${t.id} is accepted: use \`xf ticket reopen ${t.id} --note "..."\` if it turned out to be wrong`);
  if (!MOVES[t.status].includes(to)) fail(`${t.id} cannot go from ${t.status} to ${to} (allowed: ${MOVES[t.status].join(', ')})`);
  if (to === 'dropped' && !opts.note) fail('dropping a ticket needs --note "<why>"');
  const [away] = to === 'dropped' ? limiting(root, state) : [];
  if (away) fail(`nothing is dropped while the human is away: park it with xf ticket set ${t.id} blocked --note "<why>". Once they are back: xf away end --slug ${away.slug}`);
  if (to === 'dropped' && owesVerdicts(t) && !answeredFor(state, t.id, (g) => ['scope', 'quality'].includes(g.kind)))
    fail(`${t.id} owes the high-risk verdicts, so after the launch it is dropped only on the human's answer: xf gate open scope --blocks ${t.id} --question "..."`);
  if (opts.conflict) spare(root, state, t, to);
  if (to === 'in-progress') return start(state, t);
  if (to === 'in-review') t.reviews += 1;
  if (to === 'accepted') {
    free(state, t);
    whole(t);
    const problems = [unproven(t), unchecked(t)].filter(Boolean);
    if (problems.length) fail(`${t.id} cannot be accepted: ${problems.join('; ')}`);
    parted(state, t.held);
    t.held = null;
    t.settled = now();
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
  if (shipped(state)) return 'The ship gate is approved: merge when `xf can merge` says so, close out, then `xf set-status done`';
  const ship = state.gates.findLast((g) => g.kind === 'ship');
  if (ship?.status === 'rejected') return `The ship gate was rejected${ship.note ? ` ("${ship.note}")` : ''}: act on that, then open a new one`;
  return 'Every ticket is settled: finish the whole-diff review and the pull request, then open the ship gate';
}

// What a ticket runs on and whose it is, as far as that is set.
const assigned = (t) => ['model', 'effort', 'owner'].filter((name) => t[name]).map((name) => `${name} ${t[name]}`).join(', ');
const bracketed = (text) => (text ? `  [${text}]` : '');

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
    `status: ${state.status} | track: ${state.track} | risk: ${state.risk}${state.tracker ? ` | tracker: ${state.tracker}` : ''}${state.claims ? ` | claims: ${state.claims}` : ''}`,
    `tickets: ${count(state, 'accepted')}/${live.length} accepted, ${count(state, 'in-progress')} in progress, ${count(state, 'in-review')} in review, ${count(state, 'blocked')} blocked`,
    ...live.map((t) => `  ${t.id.padEnd(width)}  ${t.status.padEnd(11)}  ${t.type.padEnd(8)}  ${t.title}${t.ref ? `  (${t.ref})` : ''}${t.risk !== 'normal' ? `  [${t.risk} risk]` : ''}${t.spared ? '  [1 round for a conflict]' : ''}${bracketed(assigned(t))}${heldElsewhere(t) ? `  held by ${t.held}, elsewhere` : ''}${t.openPart ? `  part still open: ${t.openPart}` : ''}${reported(t).map((e) => `  ${e.verdict} by ${whose(e)}`).join('')}`),
    ...(state.status === 'delivering' ? [`start now: ${start.map((t) => t.id).join(', ') || 'nothing'}`, ...wait.map((w) => `  ${w.id} ${w.why}`)] : []),
    ...open.map((g) => `gate ${g.id} ${g.kind} (open${g.blocks.length ? `, holds ${g.blocks.join(', ')}` : ''}): ${g.question}`),
    `${mandateLine(m)}${m.approvedBy ? ` | approved by ${m.approvedBy}` : ''}${m.until ? `, until ${m.until}` : ''}`,
    ...(away ? [`away: ${away.by} until ${away.until}, ${awayNow(state) ? `leaving ${away.allows.join(', ') || 'no outward action'}` : 'now over, and they are not back: every gate and every outward action waits for them'}: "${away.words}"`] : []),
    ...(next ? [`next: ${next}`] : []),
  ].join('\n');
}

// The ticket's current proof as markdown; with `all`, its whole history.
function evidenceTable(ticket, all) {
  const of = (kind, key) => {
    const items = (all ? ticket.evidence : fresh(ticket)).filter((e) => e.kind === kind);
    return all || !key ? items : kind === 'review' ? verdicts(items) : latest(items, key);
  };
  // It is posted on issues, where a quoted @name would call that person.
  const quiet = (text) => String(text).replace(/@(?=\w)/g, '@ ');
  const cell = (text) => quiet(text).replace(/\|/g, '\\|');
  const runs = of('run', 'label').map((e) => `| ${cell(e.label)} | \`${cell(e.cmd)}\` | ${e.exit === 0 ? 'pass' : `FAIL (exit ${e.exit})`} | ${(e.ms / 1000).toFixed(1)}s | ${e.sha}${e.dirty ? ' +uncommitted' : ''} |`);
  return [
    ...(runs.length ? ['| Check | Command | Result | Time | Commit |', '|---|---|---|---|---|', ...runs, ''] : []),
    ...of('review', 'by').map((e) => `- Review by ${quiet(whose(e))}: ${e.verdict}${e.gate ? ` at gate ${e.gate}` : ''}${e.causes ? ` (${tally(e.causes)})` : ''}.${e.text ? ` ${quiet(e.text)}` : ''}`),
    ...[...of('link'), ...of('note')].map((e) => `- ${e.label ? `${quiet(e.label)}: ` : ''}${/^https?:\S+$/.test(e.url) ? e.url : quiet(e.url ?? e.text)}`),
  ].join('\n').trimEnd();
}

// The files of every Claude Code session that worked in this repository or in a worktree inside it:
// the sessions themselves first, then the agents they launched, whatever the depth.
function sessions(root, since) {
  const projects = transcripts();
  const skipped = [];
  if (!fs.existsSync(projects)) return { all: [], skipped };
  // A transcript that was last written before the time in question holds nothing of it.
  const load = (file, from = '') => {
    try {
      return fs.statSync(file).mtime.toISOString() < from ? '' : fs.readFileSync(file, 'utf8');
    } catch {
      skipped.push(file);
      return '';
    }
  };
  const session = (file) => ({ file, lines: load(file, since).split('\n') });
  const homes = [...new Set([path.resolve(root), fs.realpathSync(root)])];
  const inside = (cwd) => cwd && homes.map((home) => path.relative(home, cwd)).some((way) => !path.isAbsolute(way) && way.split(path.sep)[0] !== '..');
  // A folder is named after the directory, cut when it is long, and other directories share its beginning.
  const names = homes.map((home) => home.replace(/[^a-z0-9]/gi, '-').slice(0, 200).toLowerCase());
  const own = fs.readdirSync(projects).filter((name) => names.some((start) => name.toLowerCase().startsWith(start)))
    .flatMap((name) => fs.readdirSync(path.join(projects, name)).filter((file) => file.endsWith('.jsonl')).map((file) => path.join(projects, name, file)))
    .map(session)
    .filter(({ lines }) => inside(parsed(lines.find((line) => line.includes('"cwd"')) ?? '')?.cwd));
  const agents = own.flatMap(({ file }) => {
    const dir = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => /^agent-.*\.jsonl$/.test(name)).map((name) => path.join(dir, name)) : [];
  }).map((file) => {
    const about = file.replace(/jsonl$/, 'meta.json');
    return { ...session(file), agent: (fs.existsSync(about) && parsed(load(about))) || {} };
  });
  return { all: [...own, ...agents], skipped };
}

// Words with how often each occurs: "edge-case x2, test-gap".
const tally = (words) => [...new Set(words)].map((word) => [word, words.filter((w) => w === word).length]).map(([word, n]) => (n > 1 ? `${word} x${n}` : word)).join(', ');

// What the evidence of these initiatives says went wrong. The first word of a verdict's --by is the role that found it.
function lookedBack(states) {
  const several = states.length > 1;
  const name = (state, t) => (several ? `${state.slug} ${t.id}` : t.id);
  const all = states.flatMap((state) => state.tickets.map((t) => ({ t, ticket: name(state, t), against: t.evidence.filter((e) => e.kind === 'review' && e.verdict === 'changes') })));
  const found = all.flatMap(({ ticket, against }) => against.flatMap((e) => (e.causes ?? []).map((cause) => ({ cause, ticket, by: plain(e.by).replace(/^xtremeflow:/, '').split(/[ ,([]/)[0] }))));
  const causes = Object.entries(CAUSE).map(([cause, preventer]) => {
    const those = found.filter((f) => f.cause === cause);
    return { cause, findings: those.length, tickets: [...new Set(those.map((f) => f.ticket))], foundBy: [...new Set(those.map((f) => f.by))], preventer };
  }).filter((row) => row.findings).sort((a, b) => b.tickets.length - a.tickets.length || b.findings - a.findings);
  const tickets = all.map(({ t, ticket, against }) => {
    const failed = t.evidence.filter((e) => e.kind === 'run' && e.exit !== 0 && !against.some((f) => f.run === e.label && sameCommit(e.sha, f.commit)));
    return {
      ticket, type: t.type, status: t.status, model: t.model ?? null, effort: t.effort ?? null,
      // It goes to review once without a fix; one that is being worked on again is in a cycle not yet reviewed.
      fixCycles: Math.max(0, t.reviews - (t.carried ?? 0) - (t.status === 'in-progress' ? 0 : 1)),
      changes: against.length, uncaused: against.filter((e) => !e.causes).length, failedRuns: failed.length,
    };
  });
  return { causes, tickets };
}

// When the work of an initiative ended. One that is open sorts after every time.
const ended = (state) => (CLOSED.includes(state.status) ? state.updated ?? '~' : '~');

// Tokens by who spent them. The transcript repeats a message, with its usage, for each of its blocks, and
// a resumed session repeats those before it.
function spent(root, state) {
  const ids = state.tickets.map((t) => t.id).sort((a, b) => b.length - a.length).map(escaped);
  const named = ids.length ? new RegExp(`(?<![A-Za-z0-9])(?:${ids.join('|')})(?![A-Za-z0-9])`) : /(?!)/;
  const counted = new Set();
  const rows = new Map();
  const { all, skipped } = sessions(root, state.created);
  for (const { lines, agent } of all) {
    const tokens = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, weighted: 0 };
    for (const entry of lines.filter((line) => line.includes('"usage"')).map(parsed)) {
      const { id, usage } = entry?.message ?? {};
      if (entry?.type !== 'assistant' || !usage || entry.timestamp < state.created || entry.timestamp > ended(state) || (id && counted.has(id))) continue;
      counted.add(id);
      const { input_tokens: input = 0, cache_creation_input_tokens: cacheWrite = 0, cache_read_input_tokens: cacheRead = 0, output_tokens: output = 0 } = usage;
      const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
      const weighted = input * WEIGHT.input + cacheRead * WEIGHT.cacheRead + (cacheWrite - hour) * WEIGHT.cacheWrite + hour * WEIGHT.cacheWriteHour + output * WEIGHT.output;
      for (const [name, count] of Object.entries({ input, cacheWrite, cacheRead, output, weighted })) tokens[name] += count;
    }
    if (!tokens.weighted) continue;
    let who = { ticket: null, role: 'orchestrator' };
    if (agent) {
      // What the host attaches may come before the prompt.
      const prompt = textOf(parsed(lines.find((line) => line.includes('"user"') && parsed(line)?.type === 'user') ?? '')?.message?.content).trim().split('\n')[0];
      const says = [agent.description ?? '', prompt];
      const role = [agent.agentType ?? '', ...says].map((text) => text.match(/\bxf-(?!run\b)[a-z]+/)?.[0]).find(Boolean);
      who = { ticket: says.map((text) => text.match(named)?.[0]).find(Boolean) ?? 'unassigned', role: plain(role ?? agent.agentType ?? 'agent') };
    }
    const key = JSON.stringify(who);
    const row = rows.get(key) ?? { ...who, agents: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, weighted: 0 };
    if (agent) row.agents++;
    for (const name of Object.keys(tokens)) row[name] += tokens[name];
    rows.set(key, row);
  }
  const total = [...rows.values()].reduce((sum, row) => sum + row.weighted, 0);
  const order = [null, ...state.tickets.map((t) => t.id), 'unassigned'];
  const sorted = [...rows.values()].map((row) => ({ ...row, weighted: Math.round(row.weighted), share: Math.round((row.weighted / total) * 1000) / 1000 }))
    .sort((a, b) => order.indexOf(a.ticket) - order.indexOf(b.ticket) || b.weighted - a.weighted);
  return { rows: sorted, skipped: skipped.length };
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
    ...section('Gates closed', state.gates.filter((g) => since(g.at)).map((g) => `${g.id} ${g.kind}: ${g.question} ${g.status} by ${g.by}${g.checked ? '' : ' (not checked)'}: ${g.note}${g.lowered ? ` Limits lowered: ${g.lowered}` : ''}`)),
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
      if (opts.risk) setRisk(root, s, s, opts.risk);
      if (opts.tracker) s.tracker = opts.tracker;
      if (opts.parent) s.parent = opts.parent;
      if (opts.next) s.next = opts.next;
      if (opts.claims !== undefined) s.claims = opts.claims.toLowerCase() === 'none' ? undefined : REMOTE.test(opts.claims) ? opts.claims : fail('--claims takes the name of a git remote, such as origin, or none');
      if (opts['branch-model'] || opts.base || opts.integration)
        s.branch = {
          ...s.branch,
          ...(opts['branch-model'] && { model: oneOf(opts['branch-model'], ['single', 'integration', 'trunk'], 'branch model') }),
          ...(opts.base && { base: opts.base }),
          ...(opts.integration && { integration: opts.integration }),
        };
      if (s.claims && s.branch?.model && s.branch.model !== 'trunk' && (opts.claims || opts['branch-model'])) say(`claims are for several people, who deliver on the branch model trunk, and this one is ${s.branch.model} (references/team.md)`);
    });
  },

  status({ root, slug, opts }) {
    const state = read(root, slug);
    if (!opts.json) return say(summary(state));
    const { start, wait } = schedule(state);
    say(asJson({ ...state, startNow: start.map((t) => t.id), waiting: wait }));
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
        if (!TICKET_ID.test(id)) fail('ticket id must be letters, digits, dot, dash or underscore');
        if (s.tickets.some((t) => t.id === id)) fail(`ticket ${id} already exists`);
        if (!opts.title) fail('ticket add needs --title "..."');
        s.tickets.push({ id, title: opts.title, type: 'build', risk: oneOf(opts.risk ?? s.risk, RISK, 'risk'), deps: [], files: [], status: 'todo', ref: null, branch: null, reviews: 0, evidence: [], notes: [] });
      }
      const t = ticketOf(s, id);
      const asking = s.gates.find((g) => g.kind === 'launch' && g.status === 'open');
      if (asking && (action === 'add' || (action === 'edit' && ['title', 'type', 'risk', 'deps', 'files', 'model', 'effort', 'open-part'].some((name) => opts[name] !== undefined)) || (action === 'set' && [t.status, to].includes('dropped'))))
        fail(`${asking.id} asks the human about this plan, so it stays as it is. To change it, first record that they reject it: xf gate resolve ${asking.id} --rejected --by <human> --note "<their words>". Then ask again`);
      const since = limiting(root, s).map((away) => away.since ?? away.from).sort()[0];
      const { risk, type, held } = t;
      if (action === 'add' || action === 'edit') {
        if (opts.title) t.title = opts.title;
        if (opts.type) t.type = oneOf(opts.type, TICKET_TYPE, 'ticket type');
        if (opts.risk && action === 'edit') setRisk(root, s, t, opts.risk);
        const less = RISK.indexOf(t.risk) < RISK.indexOf(risk) || (owesVerdicts({ risk, type }) && !owesVerdicts(t));
        if (action === 'edit' && less && !answeredFor(s, id, (g) => g.lowersRisk && g.status === 'approved'))
          fail(`${id} was launched as ${type} at ${risk} risk, and only the human lowers that: xf gate open scope --lowers-risk --blocks ${id} --question "..."`);
        if (opts.deps !== undefined) t.deps = list(opts.deps);
        if (opts.files !== undefined) {
          if (since && action === 'edit') (t.released ??= []).push({ at: now(), files: t.files });
          t.files = list(opts.files);
        }
        for (const name of ['model', 'effort', 'owner', 'held'].filter((name) => opts[name] !== undefined)) {
          const text = oneLine(name, opts[name]);
          if (name === 'held' && !text) fail('--held takes who builds it, or none');
          if (['owner', 'held'].includes(name)) parted(s, t[name]);
          t[name] = text && !(name === 'held' && text.toLowerCase() === 'none') ? opts[name].trim() : null;
          // xf-ticket sync ends only the holds that it set. No option of the command line sets this, or `worktree`.
          if (name === 'held') t.synced = opts.synced;
        }
        if (opts['open-part'] !== undefined) {
          const part = oneLine('open-part', opts['open-part']) || fail('--open-part takes what is still to come, or none');
          const none = part.toLowerCase() === 'none';
          if (!none && SETTLED.includes(t.status)) fail(`${id} is ${t.status}, so no part of it is open`);
          t.openPart = none ? undefined : part;
        }
        // Taken back while at work, it is a writer here like any other.
        if (held && !t.held && moving(t)) {
          if (t.status === 'in-progress') delete t.elsewhere;
          unshared(s, t);
          if (writers(s) > s.mandate.maxWriters) fail(`writer limit reached (${s.mandate.maxWriters}): ${id} stays with ${held}`);
        }
        if (t.deps.includes(id)) fail(`${id} cannot depend on itself`);
        const loop = cycle(s.tickets);
        if (loop) fail(`dependency cycle: ${loop.join(' -> ')}`);
      }
      if (action === 'set') moveTicket(root, s, t, to, opts);
      if (action === 'reopen') {
        if (t.status !== 'accepted') fail(`${id} is not accepted`);
        if (!opts.note) fail('reopening needs --note "<what was wrong>"');
        start(s, t);
        t.branch = null; // The accepted work is on it: what comes now gets one of its own.
      }
      if (opts.ref) t.ref = opts.ref;
      if (opts.branch) t.branch = opts.branch;
      if (opts.worktree) t.worktree = opts.worktree;
      if (opts.note) t.notes.push({ at: now(), text: opts.note });
      // While the human is away a new ticket, or new files, is no fresh start: it takes over from the open ones
      // that claim its files, and from any that gave them up in this away: accepting the rest settled nothing there.
      const claimed = (x) => (!SETTLED.includes(x.status) && overlap(x, t)) || x.released?.some((claim) => claim.at >= since && overlap(claim, t));
      const from = since && (action === 'add' || (action === 'edit' && opts.files !== undefined)) ? s.tickets.filter((x) => x !== t && claimed(x)) : [];
      t.risk = RISK.findLast((risk) => from.some((x) => x.risk === risk) || t.risk === risk) ?? t.risk;
      const before = t.reviews;
      t.reviews = Math.max(before, ...from.map((x) => x.reviews));
      if (t.reviews > before) t.carried = (t.carried ?? 0) + t.reviews - before; // They count for the limit, and are no work of its own.
      for (const g of s.gates) if (g.status === 'open' && !holds(g, id) && from.some((x) => holds(g, x.id))) {
        g.blocks.push(id);
        (g.inherited ??= []).push(id);
      }
      // A finding was made for the checks that the ticket owed then.
      if (action !== 'add' && (t.risk !== risk || t.type !== type)) t.settled = now();
      say(`${t.id}: ${t.status}${action === 'add' && t.risk !== 'normal' && !from.length ? `, ${t.risk} risk` : ''}${from.length ? `, with ${t.risk} risk and ${t.reviews} reviews, as it shares files with ${from.map((x) => (overlap(x, t) ? x.id : `${x.id} (before its files changed)`)).join(', ')}` : ''}`);
      const after = to === 'accepted' ? s.tickets.filter((x) => x.deps.includes(id) && !SETTLED.includes(x.status)).map((x) => x.id) : [];
      if (after.length) say(`depends on it: ${after.join(', ')}. Post on each what changed for it: names, settings, rules, and what the reviews left for later`);
    });
  },

  next({ root, slug, opts }) {
    const state = read(root, slug);
    const owner = opts.owner?.trim();
    if (owner === '') fail('--owner takes a name');
    const { start, wait, others } = schedule(state, owner);
    const unowned = others.filter((t) => !t.owner).length;
    const tickets = [...start, ...wait].map(({ id }) => ticketOf(state, id));
    if (opts.json) return say(asJson({ status: state.status, start: start.map((t) => t.id), wait, ...(owner && { unowned }), tickets: tickets.map(({ id, model, effort, owner, held }) => ({ id, model, effort, owner, held })) }));
    if (state.status !== 'delivering') say(`(initiative is ${state.status}; tickets start only while delivering)`);
    say(start.length ? start.map((t) => `start ${t.id}  [${t.type}, ${t.risk}]  ${t.title}${bracketed(assigned(t))}`).join('\n') : `nothing can start now${owner && !state.tickets.some((t) => t.owner?.toLowerCase() === owner.toLowerCase()) ? `: no ticket has the owner ${owner}` : ''}`);
    for (const w of wait) say(`wait  ${w.id}  ${w.why}${bracketed(assigned(ticketOf(state, w.id)))}`);
    if (unowned) say(`${unowned} more could start and ${unowned === 1 ? 'has' : 'have'} no owner`);
    if (state.status === 'delivering' && count(state, 'accepted') && start.length && !state.tickets.some((t) => moving(t) && !t.held) && !state.gates.some((g) => g.status === 'open'))
      say('a good moment to start a fresh context, unless this one is new: first post the evidence and hand-off notes, and record where to pick up (xf set --next)');
  },

  review({ root, slug, pos, opts }) {
    const [id, verdict] = pos;
    if (!id || !VERDICT.includes(verdict) || !opts.by || !(verdict === 'cleared' ? opts.run : opts.note ?? opts['reported-by'])) fail(`usage: xf review <ticket> ${VERDICT.join('|')} --by <reviewer> --note "<findings and rulings>" (cleared takes --run <label> instead of --note)`);
    const qa = speaksAs('xf-qa', opts.by);
    if (verdict === 'cleared' && !qa) fail('only a finding of xf-qa is cleared by a run: any other reviewer looks again');
    const tests = list(opts.tests).map((file) => path.posix.normalize(file.replaceAll('\\', '/')).replace(/\/$/, ''));
    const commit = opts.commit?.toLowerCase();
    if (opts.tests !== undefined || commit !== undefined || (opts.run !== undefined && verdict !== 'cleared')) {
      if (verdict !== 'changes' || !qa) fail('--tests, --commit and --run go with changes by xf-qa, and --run alone with cleared');
      if (!tests.length || !/^[0-9a-f]{7,64}$/.test(commit ?? '') || !opts.run) fail('--tests, --commit and --run go together: the test files, the commit (7 digits or more) at which they fail, and the label of the check that failed there');
      const outside = tests.find((file) => file === '.' || /^(\/|[a-z]:|\.\.(\/|$))/i.test(file));
      if (outside) fail(`--tests takes files from the repository's root, not "${outside}"`);
    }
    if (opts.cause !== undefined && verdict !== 'changes') fail('--cause goes with changes: it names what was behind the findings');
    const causes = list(opts.cause).map((word) => oneOf(word, Object.keys(CAUSE), 'a cause'));
    if (opts.cause !== undefined && !causes.length) fail(`--cause takes one or more of: ${Object.keys(CAUSE).join(', ')}`);
    const source = {};
    if (opts['reported-by'] !== undefined || opts.ref !== undefined) {
      if (!oneLine('reported-by', opts['reported-by'] ?? '') || !/^[\w#!][\w#!./:=?&%~+-]{0,199}$/.test(opts.ref ?? '')) fail('--reported-by <who> and --ref <pull request> go together: who reports the verdict, and the number or address of the pull request it is on, such as "#34"');
      if (!['approve', 'changes'].includes(verdict) || tests.length || opts.gate !== undefined) fail('a reported verdict is approve or changes: no run and no gate goes with it');
      Object.assign(source, { reportedBy: opts['reported-by'].trim(), ref: opts.ref });
    }
    update(root, slug, (s) => {
      const t = ticketOf(s, id);
      if (source.ref && !t.elsewhere) fail(`${id} has no record that somebody else held it (--held <who>) at its only start here and until its review, so its reviews run here`);
      if (source.ref && !holdersOf(t).includes(bare(source.reportedBy))) fail(`${id} is held by ${t.held ?? 'nobody'}, and only who holds a ticket reports a verdict on it: otherwise its reviews run here`);
      if (t.status !== 'in-review') fail(`${id} is ${t.status}: a verdict is recorded while the ticket is in review`);
      const found = fresh(t).findLast((e) => e.verdict === 'changes' && e.by === opts.by)?.at;
      if (verdict === 'waived' && !s.gates.some((g) => g.id === opts.gate && ['security', 'quality'].includes(g.kind) && g.status === 'approved' && !g.proxy && g.opened > found && holds(g, id) && !g.inherited?.includes(id)))
        fail(`only the human waives a finding: --gate <id> must name an approved security or quality gate that holds ${id}, not only through files it shares, that was opened after the latest finding of ${opts.by}, and that they answered themselves`);
      if (verdict === 'cleared') {
        const { finding, run } = clearance(t, opts.run);
        const text = `"${run.label}" failed at ${finding.commit} and passes at ${run.sha}, with ${finding.tests.join(', ')} unchanged`;
        t.evidence.push({ kind: 'review', by: finding.by, verdict, text, at: now() });
        return;
      }
      const held = {};
      if (tests.length) {
        const [before] = findings(t);
        if (before)
          fail(`${before.by} has recorded changes on ${id} before, and a run clears only the first and only finding${owesVerdicts(t) ? ', those of xf-reviewer and xf-security aside' : ''}. Record this one without --tests, --commit and --run: xf-qa then looks again`);
        // The check that shows the finding: the last one of this round with that label, at that commit, on a clean tree.
        // One that could not start (126, 127) or was stopped says nothing about the tests.
        const failed = fresh(t).findLast((e) => e.kind === 'run' && e.label === opts.run && !e.dirty && sameCommit(e.sha, commit));
        if (!failed || [0, 126, 127].includes(failed.exit) || failed.signal)
          fail(`no run "${opts.run}" stands as failed at ${commit}, a commit of this round, on a clean tree. Check out that commit, run the tests with xf-run --ticket ${id} --label "${opts.run}" -- <command>, and record this again`);
        // Earlier versions recorded no directory: the root is what they were told to use.
        Object.assign(held, { tests, commit, run: opts.run, cmd: failed.cmd, dir: failed.dir ?? '' });
      }
      t.evidence.push({ kind: 'review', by: opts.by, verdict, text: opts.note, gate: opts.gate, ...(causes.length ? { causes } : {}), ...held, ...source, at: now() });
    });
    const t = ticketOf(read(root, slug), id);
    const owed = owesVerdicts(t) ? HIGH_RISK_ROLES.filter((role) => !verdicts(fresh(t)).some((e) => e.verdict !== 'changes' && speaksAs(role, e.by))) : [];
    say(`${id}: ${verdict} by ${whose({ by: opts.by, ...source })}${owed.length ? `. ${t.risk} risk, still owed: ${owed.join(', ')}` : ''}`);
  },

  gate({ root, slug, pos, opts }) {
    const [action, target] = pos;
    update(root, slug, (s) => {
      if (action === 'open') {
        oneOf(target, GATE_KIND, 'gate kind');
        if (!opts.question) fail('a gate needs --question "<the decision the human must make>"');
        const blocks = opts.blocks === 'all' ? ['*'] : list(opts.blocks).map((id) => ticketOf(s, id).id);
        const whole = WHOLE.includes(target);
        const lowers = opts['lowers-risk'];
        if (lowers && (target !== 'scope' || !blocks.length || blocks.includes('*'))) fail('--lowers-risk goes with a scope gate that names its tickets: --blocks <ids>');
        if (whole && s.gates.some((g) => g.kind === target && g.status === 'open')) fail(`a ${target} gate is already open`);
        const problems = target === 'launch' ? planProblems(s) : target === 'ship' ? [...(launched(s) ? [] : ['the ship gate follows an approved launch gate']), ...unsettled(s)] : [];
        if (problems.length) fail(problems.join('; '));
        if (opts.allow !== undefined && !whole) fail('--allow names the actions a launch gate asks for: to widen the mandate, open another launch gate');
        const capped = ['max-writers', 'max-fix-cycles'].find((name) => opts[name] !== undefined);
        if (capped && target !== 'launch') fail(`--${capped} goes with a launch gate, which sets the limits`);
        const asks = list(opts.allow).map((name) => (target === 'ship' ? oneOf(name, ['merge'], 'what a ship gate asks for') : oneOf(name, MANDATE, 'mandate action')));
        const given = target === 'ship' ? s.tickets.filter((t) => t.status === 'accepted').map((t) => [t.id, reported(t)]).filter(([, all]) => all.length) : [];
        const parts = target === 'ship' ? s.tickets.filter((t) => t.status === 'dropped' && t.openPart).map((t) => `${t.id} (${t.openPart})`) : [];
        const said = [
          opts.question,
          ...(given.length ? [`Verdicts that another side reported and nobody made here: ${given.reduce((sum, [, all]) => sum + all.length, 0)} (${given.map(([ticket, all]) => `${ticket}: ${all.length}, by ${[...new Set(all.map((e) => e.reportedBy))].join(' and ')}`).join('; ')}).`] : []),
          ...(parts.length ? [`Dropped with a part still open: ${parts.join(', ')}.`] : []),
        ].join(' ');
        const gate = { id: `G-${String(s.gates.length + 1).padStart(2, '0')}`, kind: target, question: lowers ? `${opts.question} Approving this lets the agent lower the risk of ${blocks.join(', ')}, or change its type, so that xf no longer asks for the QA, review and security verdicts.` : said, recommend: opts.recommend ?? null, blocks, ...(lowers && { lowersRisk: true }), ...((target === 'launch' || asks.length) && { asks }), ...(capped && { limits: limited(opts, s.mandate) }), status: 'open', opened: now(), by: null, at: null, note: null };
        s.gates.push(gate);
        if (whole) moveInitiative(s, 'waiting-human');
        const ask = `Ask them this: ${gate.question}`;
        if (lowers) return say(`${gate.id}\n${ask}`);
        return say(whole ? `${[gate.id, `status: ${s.status}`, ...(said === opts.question ? [] : [ask]), ...(target === 'ship' ? droppedAtRisk(s) : [])].join('\n')}\nThe human answers here, or in a terminal of their own: ${confirmBy(root, slug)}` : gate.id);
      }
      if (action !== 'resolve') fail('usage: xf gate open <kind> ... | xf gate resolve <id> --approved|--rejected --by <human> --note "<their words>"');
      const gate = s.gates.find((g) => g.id === target) ?? fail(`no gate "${target}"`);
      if (gate.status !== 'open') fail(`${gate.id} is already ${gate.status}`);
      if (!opts.by && !opts.proxy) fail('record who decided: --by <human>. Only a human resolves a gate, or an approver while they are away: --proxy xf-approver');
      if (!opts.note) fail(opts.proxy ? 'say why: --note "<why>"' : 'quote the human\'s answer: --note "<their words>"');
      const decided = ['by', 'link', 'approved', 'rejected', 'allow', 'max-writers', 'max-fix-cycles'].filter((name) => opts[name] !== undefined);
      if (opts.proxy && decided.length) fail(`--${decided[0]} does not go with --proxy: xf reads the ruling in the approver's report. Pass only --note "<why>"`);
      if (!opts.proxy && Boolean(opts.approved) === Boolean(opts.rejected)) fail('pass exactly one of --approved or --rejected');
      if (opts.report && !opts.proxy) fail('--report holds what an approver ruled: it goes with --proxy xf-approver');
      const shipAsks = gate.kind === 'ship' && gate.asks && opts.approved;
      const mandateOpt = decided.find((name) => /^(allow|max-)/.test(name) && !(shipAsks && name === 'allow'));
      if (mandateOpt && !(gate.kind === 'launch' && opts.approved)) fail(`--${mandateOpt} sets the mandate, which only an approved launch gate does: to widen it, open another launch gate. --allow also goes with the approval of a ship gate that was opened with --allow merge`);
      if (shipAsks && !['merge', 'none'].includes(opts.allow)) fail(`${gate.id} asks for the merge, so say what they answered to that: --allow merge when their words allow the merge, or --allow none`);
      const { ruling, allows, signed } = opts.proxy ? byProxy(root, s, gate, opts.report)
        : { ruling: opts.approved ? 'APPROVE' : 'REJECT', allows: list(shipAsks && opts.allow === 'none' ? '' : opts.allow).map((name) => oneOf(name, MANDATE, 'mandate action')), signed: byHuman(root, s, gate, opts) };
      if (ruling === 'HOLD') {
        gate.held = opts.note;
        return say(`${gate.id}: held for the human`);
      }
      const asked = { ...s.mandate, ...gate.limits };
      // An approver can lower the limits that the human set, and never raise them.
      const limits = opts.proxy ? { maxWriters: Math.min(asked.maxWriters, s.mandate.maxWriters), maxFixCycles: Math.min(asked.maxFixCycles, s.mandate.maxFixCycles) } : limited(opts, asked);
      say(close(s, gate, { approved: ruling === 'APPROVE', allows, limits, ...signed, note: opts.note, link: opts.link ?? null }));
    });
  },

  can({ root, slug, pos }) {
    say(mandated(root, slug, pos[0]));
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
      const confirm = confirmBy(root, slug);
      const { missing, said, shown } = conversation(confirm);
      if (action === 'end') {
        if (missing) fail(`${missing}, so only ${last.by} can say that they are back, in a terminal of their own: ${confirm}`);
        if (!said.some(({ at }) => at > last.from)) fail(`${last.by} has sent no message here since they left, so the away goes on: finish what it allows, then wait for them. They can also end it in a terminal of their own: ${confirm}`);
        last.ended = now();
        return say(`${last.by} is back (${howSure(true)}): xf away report`);
      }
      if (action === 'ask') {
        if (!opts.by || !opts.until) fail('usage: xf away ask --by <human> --until <ISO date or time> [--allow <actions>]');
        const until = new Date(/^\d{4}-\d\d-\d\d/.test(opts.until) ? opts.until : NaN);
        if (!(until > Date.now() && until < Date.now() + 31 * 86_400_000)) fail(`--until must be a date or time ahead, as 2027-01-05 or 2027-01-05T18:00, and at most 31 days away`);
        const allows = list(opts.allow).map((name) => oneOf(name, LEAVABLE, 'what the human can leave'));
        // Before the launch there is no mandate to exceed: the launch gate sets it, within these terms.
        const lacking = launched(s) ? allows.filter((name) => !s.mandate.allows.includes(name) || s.mandate.until <= now()) : [];
        if (lacking.length) fail(`the mandate lacks ${lacking.join(', ')}, and leaving does not widen it. Have the human answer a launch gate for that first, then ask again: xf gate open launch --question "Extend the mandate with ${lacking.join(', ')}?"`);
        const paragraph = `You are away until ${until.toUTCString()}. Until then a second agent, the approver, answers ${PROXY_KIND.join(', ')} questions for you, and the work may go as far as this: ${allows.join(', ') || 'no outward action'}. Nothing is merged, and every other decision waits for you. ${missing
          ? 'On this agent xf cannot prove that a separate approver decided: it records what I report to it, marked as not checked. Is that right? If so, begin it with the command below, in a terminal of your own. If not, tell me what to correct.'
          : 'Is that right? Please answer in your own words, and correct what is not.'}`;
        s.terms = { by: opts.by, until: until.toISOString(), allows, ...(missing && { onTrust: true }), paragraph, at: now() };
        return say(missing ? `${paragraph}\n\n${confirm}` : paragraph);
      }
      if (missing) fail(`${missing}, so only the human can begin an away, in a terminal of their own: ${confirm}`);
      if (!opts.note || opts.by || opts.until || opts.allow) fail('usage: xf away start --note "<their words>". The terms are those of the last xf away ask');
      if (!(s.terms?.until > now())) fail('there are no terms for the human to answer: xf away ask prints them');
      const { at: asked, paragraph } = s.terms;
      // A quoted or bold paragraph is still the paragraph.
      const bare = (text) => flat(text.replace(/[>*_`]/g, ''));
      const seen = shown.find(({ at, text }) => at > asked && bare(text).includes(bare(paragraph)))
        ?? fail('the human has not been shown the terms: send them the paragraph that xf away ask printed, word for word, and end your turn. A translation may follow it and does not replace it');
      const spent = slugs(root).map((slug) => read(root, slug)).flatMap((other) => [...other.gates, ...other.aways].map((x) => x.said));
      const since = sinceLeft(root, seen.at);
      const found = answer(said.filter(({ at }) => !spent.includes(at)), opts.note, since)
        ?? fail(`only the human hands over their gates: --note "<their words>", whole sentences of a message they typed after you showed them the terms${since === seen.at ? '' : ' and they left'}, and that answered nothing else`);
      say(leave(s, { words: opts.note, message: found.text, said: found.at, checked: true }));
    });
  },

  // The human's own command: it needs a terminal, and no option or variable gets round that.
  async confirm({ root, slug }) {
    const agent = AGENT_SHELL.find((name) => process.env[name] !== undefined);
    if (agent || !isatty(0) || !isatty(1))
      fail(`confirm is for the human, in a terminal that no agent started, and ${agent ? `${agent} is set here` : 'this is no terminal'}. Ask them to open one outside the agent and the editor, and to run: ${confirmBy(root, slug)}`);
    const io = readline.createInterface({ input: process.stdin, output: process.stdout });
    const closed = new Promise((_, reject) => io.once('close', () => reject(new XfError('stopped: only what was confirmed before is recorded'))));
    closed.catch(() => {});
    // What they typed, once it fits; empty when they skip.
    const ask = async (prompt, fits) => {
      for (;;) {
        const typed = plain(await Promise.race([io.question(prompt).catch(() => closed), closed])).trim();
        if (!typed || fits.test(typed)) return typed;
        say('That does not fit, so nothing is recorded.');
      }
    };
    const action = `(?:${MANDATE.join('|')})`;
    const skipped = new Set();
    let by;
    for (;;) {
      const question = questions(read(root, slug)).find(({ text }) => !skipped.has(text));
      if (!question) break;
      const { text, form, fits, gate, record } = question;
      say(`\n${text}`);
      let typed = await ask(`Type "${form}", or press Enter to skip: `, fits);
      let allows = [];
      if (typed && gate?.kind === 'launch' && /^approve/i.test(typed)) {
        const allowed = await ask(`Which actions do you allow? Type "allow" and any of ${MANDATE.join(', ')}, with commas between them, or "allow none": `, new RegExp(`^allow (?:none|${action}(?:\\s*,\\s*${action})*)$`));
        allows = list(allowed.slice('allow '.length)).filter((name) => name !== 'none');
        typed = allowed && `${typed}\n${allowed}`;
      }
      if (typed && gate) by ||= await ask('Your name, for the record: ', /./);
      if (!typed || (gate && !by)) {
        skipped.add(text);
        say('Skipped: nothing is recorded.');
        continue;
      }
      // The state may have moved while they read: only what they were shown is recorded.
      update(root, slug, (s) => say(questions(s).some((now) => now.text === text) ? plain(record(s, { typed, by, allows })) : 'This has changed since it was shown, so nothing is recorded.'));
    }
    io.close();
    say('\nNothing else waits here for an answer. Tell the agent to go on.');
  },

  decide({ root, slug, pos, opts }) {
    if (!pos[0] || !opts.why) fail('usage: xf decide "<decision>" --why "<reason>"');
    update(root, slug, (s) => s.decisions.push({ at: now(), decision: pos[0], why: opts.why }));
  },

  async run({ root, slug, pos, opts, rest, exec }) {
    if (pos.includes('+')) fail('xf-run takes one check and no chain');
    if (!exec) fail(`checks run through their own script, which hosts permit separately: node "${path.join(path.dirname(SELF), 'xf-run.mjs')}" --ticket <id> -- <command...>`);
    if (!rest.length || !opts.ticket) fail('usage: xf-run --ticket <id> [--label name] [--cwd dir] [--verbose] -- <command...>');
    ticketOf(read(root, slug), opts.ticket);
    const cwd = path.resolve(opts.cwd ?? process.cwd());
    const quoted = rest.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ');
    const label = opts.label ?? quoted;
    const git = (...args) => gitRun(cwd, args).stdout?.trim() ?? '';
    // The options are named, because a user's settings may hide untracked files and changes in submodules.
    const standing = () => {
      const out = git('status', '--porcelain=v2', '--branch', '--untracked-files=normal', '--ignore-submodules=none');
      return { sha: out.match(/^# branch\.oid ([0-9a-f]+)$/m)?.[1], dirty: /^[^#]/m.test(out) };
    };
    const before = standing();
    const started = Date.now();
    const chunks = [];
    const [exit, signal] = await new Promise((resolve) => {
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
        resolve([127]);
      });
      child.on('close', (code, signal) => resolve([code ?? 1, signal ?? undefined]));
    });
    const { sha, dirty } = standing();
    const name = `${now().replace(/[:.]/g, '-')}-${label.replace(/[^\w.-]+/g, '-').slice(0, 40)}.log`;
    const output = Buffer.concat(chunks).subarray(-LOG_LIMIT);
    const log = put(root, [slug, 'evidence', opts.ticket, name], output);
    if (exit !== 0 && !opts.verbose) process.stderr.write(`${output.toString().trimEnd().split('\n').slice(-TAIL_LINES).join('\n')}\n`);
    // Git prints the object of each name, and stops at one that does not exist.
    const same = (commit, file) => /^([0-9a-f]+)\n\1$/.test(git('rev-parse', `${commit}:${file}`, `${sha}:${file}`));
    update(root, slug, (s) => {
      const t = ticketOf(s, opts.ticket);
      const finding = testable(t);
      const changed = finding?.tests.filter((file) => !same(finding.commit, file));
      // Where the histories meet is the finding's own commit only when this one contains it.
      const contains = finding && git('merge-base', finding.commit, `${sha}`).startsWith(finding.commit);
      t.evidence.push({ kind: 'run', label, cmd: quoted, exit, signal, ms: Date.now() - started, sha: sha?.slice(0, 12) ?? 'no-git', dirty: before.dirty || dirty || before.sha !== sha, dir: git('rev-parse', '--show-prefix'), contains, changed, at: now(), log: path.relative(root, log) });
    });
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
      // While the launch gate is open, the plan stays as the human reads it.
      ...(s.gates.some((g) => g.kind === 'launch' && g.status === 'open') ? [] : unsized(s)),
      ...orphans(s),
      ...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `duplicate ticket id ${id}`),
      ...s.tickets.filter((t) => t.status === 'accepted' && unproven(t)).map((t) => `${t.id} is accepted but ${unproven(t)}`),
      ...owners(s).flatMap((a, i, all) => all.slice(i + 1).filter((b) => clash(s, a, b)).map((b) => `${a.id} and ${b.id} are in flight on the same files`)),
      ...s.gates.flatMap((g) => g.blocks.filter((id) => id !== '*' && !ids.includes(id)).map((id) => `gate ${g.id} holds unknown ticket ${id}`)),
      ...(STATUS.includes(s.status) ? [] : [`unknown status "${s.status}"`]),
      ...(writers(s) > s.mandate.maxWriters ? [`${writers(s)} writers exceed the limit of ${s.mandate.maxWriters}`] : []),
      ...(!PRE_LAUNCH.includes(s.status) && !launched(s) ? [`status is ${s.status} without an approved launch gate`] : []),
      ...(s.status === 'shaping' && s.tickets.some((t) => t.status !== 'todo') ? ['tickets have moved while the initiative is still shaping'] : []),
      ...(s.status === 'waiting-human' && !s.gates.some((g) => g.status === 'open') ? ['waiting-human without an open gate'] : []),
      ...(s.status === 'done' ? [...unsettled(s).map((problem) => `done, but ${problem}`), ...(shipped(s) ? [] : ['done without a standing ship approval'])] : []),
    ];
    for (const warning of unguarded(root, s)) say(warning);
    if (problems.length) fail(`${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    say(`${slug}: state is consistent`);
  },

  usage({ root, slug, opts }) {
    const state = read(root, slug);
    if (!process.env.CLAUDECODE) return say(opts.json ? asJson({ missing: 'xf cannot read the usage on this host' }) : 'xf cannot read the usage on this host: it knows only the transcripts of Claude Code, from inside a session');
    const { rows, skipped } = spent(root, state);
    const until = CLOSED.includes(state.status) ? state.updated : undefined;
    const span = `since ${state.created}${until ? ` until ${until}` : ''}`;
    if (opts.json) return say(asJson({ estimate: true, since: state.created, until, weights: WEIGHT, rows, skipped }));
    if (skipped) say(`Not counted: ${skipped} file(s) that could not be read whole.`);
    if (!rows.length) return say(`no usage ${span} in the transcripts of this repository`);
    say([
      `Tokens ${span}, an estimate: from Claude Code's transcripts, every session in this repository included.`,
      '',
      '| Ticket | Role | Agents | Input | Cache write | Cache read | Output | Share of cost |',
      '|---|---|---|---|---|---|---|---|',
      ...rows.map((row) => `| ${[row.ticket ?? '', row.role.replace(/[|\n]/g, ' '), row.agents || '', ...[row.input, row.cacheWrite, row.cacheRead, row.output].map((n) => n.toLocaleString('en-US')), `${(row.share * 100).toFixed(1)}%`].join(' | ')} |`),
      '',
      `The share weighs input ${WEIGHT.input}, cache read ${WEIGHT.cacheRead}, cache write ${WEIGHT.cacheWrite} (${WEIGHT.cacheWriteHour} for one hour) and output ${WEIGHT.output}, and every model alike.`,
    ].join('\n'));
  },

  retro({ root, opts }) {
    const wanted = opts.slug && resolveSlug(root, opts.slug);
    const broken = [];
    const all = slugs(root).flatMap((slug) => {
      try {
        return [{ ...read(root, slug), slug }]; // A folder may have been copied or renamed.
      } catch (error) {
        if (slug === wanted) throw error;
        broken.push(error.message);
        return [];
      }
    });
    const states = all.filter((s) => !wanted || s.slug === wanted);
    const { causes, tickets } = lookedBack(states);
    const { rows = [], skipped = 0 } = states.length === 1 && process.env.CLAUDECODE ? spent(root, states[0]) : {};
    // Agents are told apart by ticket id alone, so an id that another initiative used at the same time has no known cost.
    const shared = new Set(all.filter((s) => s !== states[0] && s.created < ended(states[0]) && states[0].created < ended(s)).flatMap((s) => s.tickets.map((t) => t.id)));
    for (const row of tickets) row.share = rows.length && !shared.has(row.ticket) ? rows.filter((cost) => cost.ticket === row.ticket).reduce((sum, cost) => sum + cost.share, 0) : null;
    if (opts.json) return say(asJson({ initiatives: states.map((s) => s.slug), causes, tickets, skipped, broken }));
    const cell = (value) => plain(String(value)).replace(/[|\n]/g, ' ');
    const table = (head, rows) => [head, head.map(() => '---'), ...rows.map((row) => row.map(cell))].map((row) => `| ${row.join(' | ')} |`);
    const uncaused = tickets.filter((row) => row.uncaused);
    const worked = tickets.filter((row) => row.status !== 'todo' || row.changes || row.failedRuns || row.fixCycles);
    say([
      ...broken.map((problem) => `Left out: ${problem}`),
      ...(states.length ? [
        `Looking back on ${states.map((s) => s.slug).join(', ')}`,
        '',
        ...(causes.length ? table(['Cause', 'Findings', 'Tickets', 'Found by', 'Could have prevented it'], causes.map((row) => [row.cause, row.findings, `${row.tickets.length}: ${row.tickets.join(', ')}`, row.foundBy.join(', '), row.preventer])) : ['No finding has a cause on record.']),
        ...(uncaused.length ? ['', `Without a cause: ${uncaused.reduce((sum, row) => sum + row.uncaused, 0)} verdict(s) that asked for changes, on ${uncaused.map((row) => row.ticket).join(', ')}. Naming one is optional, and versions up to 1.4.0 could not.`] : []),
        ...(worked.length ? ['', ...table(['Ticket', 'Planned', 'Fix cycles', 'Failed runs', 'Share of cost (estimate)'], worked.map((row) => [row.ticket, [row.model, row.effort].filter(Boolean).join(', ') || 'not recorded', row.fixCycles, row.failedRuns, row.share === null ? 'not known' : `${(row.share * 100).toFixed(1)}%`]))] : []),
        '',
        'The causes are the orchestrator\'s reading of the reviews. A failed run may be a check that did its work.',
        'Fix cycles leave out one that was parked or dropped before its review. Versions up to 1.4.0 also counted those of tickets with the same files, while the human was away.',
        ...(rows.length ? ['The rest of the cost is the orchestrator\'s, and that of agents not matched to a ticket above.'] : []),
        ...(skipped ? [`Not counted in the cost: ${skipped} file(s) that could not be read whole.`] : []),
      ] : ['no initiative here to look back on']),
    ].join('\n'));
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
        const flying = s.tickets.filter((t) => moving(t) && !t.held);
        const settled = !unsettled(s).length;
        const stuck = !start.length && !flying.length && !settled;
        const parked = s.tickets.some((t) => !t.held && (t.status === 'blocked' || (!SETTLED.includes(t.status) && holding(s, t.id).length)));
        if (stuck && !parked && s.tickets.some(heldElsewhere)) continue;
        if (!start.length && !stuck && waitingOnWorkers) continue;
        const marker = ws(root, slug, '.guard.json');
        const print = JSON.stringify([s.status, s.aways.length, s.tickets.map((t) => [t.id, t.status, t.reviews, t.evidence.length]), s.gates.map((g) => g.status)]);
        if ((continued || ask.length) && fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === print) continue;
        put(root, [slug, '.guard.json'], print);
        const reason = ask.length ? `XtremeFlow: the human is away and left their gates to an approver. Send ${ask.map((g) => `${g.id} (${g.kind})`).join(', ')} to the role agent xf-approver, then record its ruling: node "${SELF}" gate resolve <id> --proxy xf-approver --note "<why>"${gone(s).onTrust ? ' --report <file with its report>' : ''}.` : [
          `XtremeFlow: "${s.title}" is still delivering (${count(s, 'accepted')}/${s.tickets.filter((t) => t.status !== 'dropped').length} tickets accepted). Keep the loop running.`,
          start.length ? `Start now: ${start.map((t) => t.id).join(', ')}.` : '',
          flying.length ? `In flight: ${flying.map((t) => `${t.id} (${t.status})`).join(', ')}.` : '',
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
      const names = `\\b(?:${WHERE.join('|')})\\b`;
      const changes = new RegExp(`(?<!\\$|\\$\\{)${names}["'\\]]*\\s*=(?!=)|\\b(?:unset|env|export|delete|set\\s+-\\w+)\\s(?:\\\\\\n|[^;&|\\n])*${names}|\\benv\\s+-i?\\s`);
      if (changes.test(command) && /\b(gate|away|confirm)\b/.test(command))
        return decide('deny', 'these variables tell xf where it runs and where the conversation is: run the command without changing them.');
    } catch {
      // Like the guard, never break the host.
    }
  },

  help() {
    say(USAGE);
  },
};

const commandOf = ({ pos: [name = 'help'], opts }) =>
  (opts.help ? commands.help : Object.hasOwn(commands, name) ? commands[name] : fail(`unknown command "${name}"\n\n${USAGE}`));

async function execute(call, exec) {
  const { pos: [name, ...pos], opts, rest } = call;
  const command = commandOf(call);
  const root = findRoot(opts.dir ?? process.cwd());
  const isHook = ['context', 'guard', 'sign'].includes(name);
  const problem = command !== commands.help && !isHook && untrusted(root);
  if (problem) fail(problem);
  const needsSlug = command !== commands.help && !isHook && !['init', 'retro'].includes(name);
  await command({ root, pos, opts, rest, exec, slug: needsSlug ? resolveSlug(root, opts.slug) : undefined });
}

async function main(argv, exec) {
  const parts = [[]];
  for (const arg of argv) {
    if (arg === '+' && !exec) parts.push([]);
    else parts.at(-1).push(arg);
  }
  if (parts.length === 1) return execute(parse(argv), exec);

  // What is written wrong is refused before anything runs.
  const calls = parts.map((part, i) => {
    try {
      const call = parse(part);
      const [name, action] = call.pos;
      if (!name) fail('it names no command (a + that stands alone separates commands)');
      if (ALONE.includes(name)) fail(`${name} does not go in a chain`);
      // A host may ask the human before it, and must see it.
      if (i && name === 'gate' && action === 'resolve') fail('gate resolve goes first in a chain');
      commandOf(call);
      return call;
    } catch (error) {
      return fail(`command ${i + 1} of ${parts.length}: ${error.message}\nnothing ran`);
    }
  });
  let { slug, dir } = calls[0].opts;
  for (const [i, call] of calls.entries()) {
    const [name, target] = call.pos;
    try {
      await execute({ ...call, opts: { slug, dir, ...call.opts } });
    } catch (error) {
      fail(`${error.message}\ncommand ${i + 1} of ${calls.length} (${name}) failed: those before it stand, those after it did not run`);
    }
    if (name === 'init') slug = target;
    // The rules compare times, so no two commands share one.
    for (const end = Date.now(); Date.now() === end;);
  }
}

// A refusal is one message and exit 1; anything else is a bug, and keeps its trace.
export const refusals = (name, work) => work.catch((error) => {
  if (!(error instanceof XfError)) throw error;
  process.stderr.write(plain(`${name}: ${error.message}\n`));
  process.exitCode = 1;
});

// `exec` is set only by xf-run.mjs: it is what allows a command to be executed.
export const cli = (argv, { exec = false } = {}) => refusals('xf', main(argv, exec));

// For xf-ticket.mjs, so that it asks the same rules and keeps no copy of them.
export { commands, evidenceTable, fail, findRoot, free, fresh, gitRun, latest, mandated, own, POSTED, read, resolveSlug, say, schedule, start, REMOTE, TICKET_ID, ticketOf, tool, untrusted, update, whole, ws, XfError };

if (process.argv[1] && fs.realpathSync(process.argv[1]) === SELF) cli(process.argv.slice(2));
