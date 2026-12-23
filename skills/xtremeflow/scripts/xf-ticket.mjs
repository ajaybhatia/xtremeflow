#!/usr/bin/env node
// xf-ticket: takes a ticket through the steps around the work, so that none is forgotten or done twice.
// It runs a fixed set of git and gh commands, never a shell and never a command that it was given, and
// forces nothing: what it removes from a remote is its own claim, if that is still the same. Whether a step may be taken is xf.mjs's to say: no rule is repeated here.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commands, evidenceTable, fail, findRoot, free, fresh, gitRun, latest, mandated, optionsIn, own, parse, POSTED, read, refusals, REMOTE, resolveSlug, say, schedule, start as begin, TICKET_ID, ticketOf, tool, untrusted, update, whole, ws, XfError } from './xf.mjs';

const USAGE = `xf-ticket <command> [--slug <initiative>] [--dir <main checkout>]

  start <id> [--branch b] [--base b] [--worktree dir]
             for a ticket that \`xf next\` would start, or that was reopened: makes its branch and worktree, sets it
             in-progress, assigns its GitHub issue to you with the labels model:<m> and effort:<e>, and prints what the
             contract needs. The model or effort label that is on the issue at the first start wins over the state
             an issue that is assigned to someone else, or closed, is not started
             without options: xf/<slug>/<id>, from the integration branch (trunk: the base), in .xtremeflow/worktrees/<slug>-<id>
             on trunk --base also takes <remote>/<base>, as you last fetched it. When that has commits which the base here
             lacks, start says so, and refuses a ticket that depends on others
             after xf set --claims <remote> it first claims the ticket there: the branch claim/<name of its ref>, one
             empty commit. If somebody else has it, start says who and changes nothing. It needs push
             on the single branch model it makes no branch: the ticket works on the work branch
  finish <id> [--evidence <file.md>] [--discard-ignored]
             run it on the integration branch (trunk: the base, or a detached HEAD at it or at <remote>/<base>), once the
             ticket's branch is merged there and its checks were rerun there, each under its label. It accepts the
             ticket by xf's rules, posts the evidence on its issue (the file, or what \`xf evidence show\` prints), and
             removes the worktree and the merged branch. An @name in the file notifies that person
             files in the worktree that git ignores, such as .env, or was told not to look at (assume-unchanged,
             skip-worktree) would be deleted for good with it: finish lists them and stops before its first step.
             --discard-ignored deletes both kinds
             in the folder where the checks ran, edits to files that git was told not to look at are not seen
             a squash merge is accepted only when it left exactly the files of the branch; that branch stays
             it compares files and cannot judge how a conflict was settled: after one settled by hand, or a merge that
             was reverted, look at the ticket's files yourself
             it removes the ticket's claim, if that is still the one that start made
             it closes no issue: the pull request does, or you
  reserve <name>
             claims a shared number, such as migration-0042, in the same way: it prints that you won it, who has it, or that it was
             reserved here before
  sync       reads who is assigned on GitHub. A ticket never started here whose issue is someone else's is held by them, until
             it no longer is. It names a held ticket whose work was merged, and changes nothing on GitHub
             it lists the plan's tickets whose issue has the label needs-reply and is yours or nobody else's, and, with claims
             on, claims without a sign of life for 3 days: no commit on the claim or on a pull request that closes the
             issue, and no comment there. It releases none, and prints how to give back your own whose ticket is settled
  help       this list

Each stops at the first refusal and says what is done and what is left: the same command again does the rest.
A step on GitHub needs tracker-write in the mandate, a branch needs commit, a claim needs push. What is not saved or not merged stays.`;

const GITHUB = /^github:([A-Za-z0-9][\w.-]*\/[\w.-]+)$/i;
const LABEL = /^(model|effort):([A-Za-z0-9][\w./[\]-]{0,49})$/i;
const COMMIT = /^[0-9a-f]{7,64}$/;
const COMMENTED = 'ticket comment';
const COMMENT_LIMIT = 60_000; // GitHub takes 65,536 characters.
const LISTED = 20;
const QUIET_DAYS = 3;

// ---------- git and gh ----------

function why({ stderr, error }) {
  // A remote's address may hold a user name, a password or a token, up to its last @.
  const masked = (word) => {
    const [from, at] = [word.indexOf('//') + 2, word.lastIndexOf('@')];
    return from > 1 && from < at ? word.slice(0, from) + word.slice(at + 1) : word.slice(0, at + 1).includes(':') ? word.slice(at + 1) : word;
  };
  const lines = (stderr || error?.message || 'it gave no reason').replace(/\S+/g, masked).trim().split('\n');
  // Why a remote refused a push, such as a protected branch, stands on a line of its own. Those are its words.
  const its = lines.find((line) => /^remote: error: /.test(line)) ?? lines.find((line) => /^ ?! \[remote rejected\]/.test(line));
  const quoted = its ? `. The remote says: ${JSON.stringify(its.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 200))}` : '';
  return (lines.find((line) => /^(fatal|error): /.test(line)) ?? lines.join(' ')).slice(0, 500) + quoted;
}
const holdsTrue = (cwd, ...args) => gitRun(cwd, args).status === 0;
function git(cwd, ...args) {
  const out = gitRun(cwd, args);
  return out.status === 0 ? out.stdout.trim() : fail(`git ${args[0]}: ${why(out)}`);
}
// The id of a commit or tree, or null.
const objectId = (cwd, name) => gitRun(cwd, ['rev-parse', '--verify', '--quiet', name]).stdout?.trim() || null;
// The options are named, because a user's settings may hide untracked files and changes in submodules.
const status = (cwd, ...more) => git(cwd, 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none', ...more);
const clean = (cwd) => status(cwd) === '';
const changed = (cwd, from, to) => git(cwd, 'diff', '--name-only', '--no-relative', '--no-renames', '--ignore-submodules=none', '-z', from, to).split('\0').filter(Boolean);
const worktrees = (cwd) => git(cwd, 'worktree', 'list', '--porcelain').split('\n\n')
  .map((entry) => ({ dir: entry.match(/^worktree (.+)$/m)?.[1], branch: entry.match(/^branch refs\/heads\/(.+)$/m)?.[1] }));
// The one spelling of a path. What does not exist yet is named from its nearest folder that does.
function real(dir) {
  if (fs.existsSync(dir)) return fs.realpathSync.native(dir);
  const up = path.dirname(dir);
  return up === dir ? dir : path.join(real(up), path.basename(dir));
}

function gh(ctx, args, input = '') {
  const out = ctx.gh(args, { input, timeout: 60_000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } });
  return out.status === 0 ? out.stdout.trim() : fail(`gh ${args.slice(0, 3).join(' ')}: ${why(out)}`);
}
function ghWrite(ctx, ...call) {
  mandated(ctx.root, ctx.slug, 'tracker-write');
  return gh(ctx, ...call);
}

// ---------- what is read from the state and the tracker ----------

function branchName(name, what) {
  if (!/^[A-Za-z0-9][\w./-]*$/.test(name ?? '') || !holdsTrue('.', 'check-ref-format', `refs/heads/${name}`))
    fail(`${what} is no branch name that xf-ticket hands to git: letters, digits, dot, dash, underscore and slash, a letter or digit first`);
  return name;
}

// Where file names have no case, neither have branches: main is Main there. Nor have labels on GitHub.
const same = (one, other) => one?.toLowerCase() === other?.toLowerCase();

// The branch that tickets start from and land on.
function landing({ branch }) {
  const { model, base, integration } = branch ?? {};
  if (!model) fail('the state names no branch model: xf set --branch-model single|integration|trunk --base <branch> --integration <branch>');
  const [option, name] = model === 'trunk' ? ['base', base] : ['integration', integration];
  if (!name) fail(`the state names no ${option} branch: xf set --${option} <branch>`);
  return { single: model === 'single', target: branchName(name, `the ${option} branch in the state`) };
}

// A ticket's branch is deleted in the end, so it is never one that other work stands on.
function ownBranch(state, t, branch) {
  const other = state.tickets.find((x) => x !== t && same(x.branch, branch))?.id;
  if (other || [state.branch.base, state.branch.integration].some((name) => same(name, branch))) fail(`${branch} is ${other ? `the branch of ${other}` : 'a branch that the initiative lands on'}: ${t.id} needs one of its own`);
  return branch;
}

// The ticket's issue on GitHub, or null when it has none there.
function issueOf(state, t) {
  if (!t.ref || !/^github(:|$)/i.test(state.tracker ?? '')) return null;
  const [, repo] = state.tracker.match(GITHUB) ?? fail('the tracker in the state is not written as github:<owner>/<repository>');
  const [, number] = t.ref.match(/^#([1-9]\d{0,9})$/) ?? fail(`the ref of ${t.id} is no issue number such as #12`);
  return { repo, number };
}
const view = (ctx, { repo, number }, fields) => JSON.parse(gh(ctx, ['issue', 'view', number, '-R', repo, '--json', fields]));

const login = (ctx) => (ctx.me ??= gh(ctx, ['api', 'user', '--jq', '.login']));
// Who else is assigned. An account whose name has another form is someone too, and "none" would end a hold.
function assignees(ctx, seen) {
  const me = login(ctx);
  const names = seen.assignees.map(({ login }) => (/^(?!none$)[\w-]{1,64}$/i.test(login) ? login : 'an account of another kind'));
  return { mine: names.includes(me), others: names.filter((name) => name !== me) };
}

// The model or effort labels among those on an issue, by their values.
const sizesIn = (names, kind) => names.map((name) => name.match(LABEL)).filter((found) => same(found?.[1], kind)).map((found) => found[2]);
// The model and effort to start with: the label on the issue, or else the state's.
function sizes(t, names) {
  return Object.fromEntries(['model', 'effort'].map((kind) => {
    const given = sizesIn(names, kind);
    if (given.length > 1) fail(`${t.ref} has ${given.length} ${kind} labels: a person leaves the one that counts`);
    const value = given[0] ?? t[kind];
    if (value && !LABEL.test(`${kind}:${value}`)) fail(`the ${kind} of ${t.id} does not fit a label: letters, digits and . / - _ [ ], 50 at most`);
    return [kind, value];
  }));
}

const baseOf = (t) => t.notes.map(({ text }) => text.match(/^base ([0-9a-f]{40,64})$/)?.[1]).findLast(Boolean);

// ---------- claims ----------

// A claim is a branch on the shared remote that only one push can create.
const CLAIMANT = /^[\p{L}\p{N}_.-]{1,64}$/u;

// The claim of a ticket is named after its ref: ids and slugs are each side's own.
function claimName(t) {
  const name = t.ref?.replace(/^#(?=[1-9]\d{0,9}$)/, 'issue-') ?? '';
  if (!REMOTE.test(name)) fail(`${t.id} cannot be claimed without a ref that everybody sees, an issue such as #12 or a key such as SHOP-12: xf ticket edit ${t.id} --ref "<ref>"`);
  return branchName(`claim/${name.toLowerCase()}`, `the claim of ${t.id}`);
}

// Commands that go to the remote never wait for a password.
const online = (ctx, ...args) => tool('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: ctx.root, timeout: 300_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
// Where pushes to this remote go. Reading elsewhere would show another state of the claims.
function pushedTo(ctx, remote) {
  if (!REMOTE.test(remote) || !git(ctx.root, 'remote').split('\n').includes(remote)) fail(`there is no remote ${JSON.stringify(remote)} here for claims: xf set --claims <remote>|none`);
  const urls = git(ctx.root, 'remote', 'get-url', '--push', '--all', remote).split('\n');
  return urls.length === 1 ? urls[0] : fail(`${remote} pushes to ${urls.length} places, and a claim needs one`);
}
// The claims on the remote with their commits. It refuses when they cannot be read: that is not "none".
function claimsOn(ctx, remote, pattern) {
  const out = online(ctx, 'ls-remote', '--', pushedTo(ctx, remote), `refs/heads/${pattern}`);
  if (out.status !== 0) fail(`the claims on ${remote} cannot be read: ${why(out)}`);
  return new Map(out.stdout.split('\n').map((line) => line.match(/^([0-9a-f]{40,64})\trefs\/heads\/(claim\/\S+)$/)).filter(Boolean).map(([, commit, name]) => [name, commit]));
}
const push = (ctx, { name, remote }, expected, commit) => online(ctx, 'push', '--quiet', '--no-follow-tags', '--no-recurse-submodules', `--force-with-lease=refs/heads/${name}:${expected}`, remote, `${commit}:refs/heads/${name}`);

// Who made a claim, and when. Its commit comes from others: only a name of the known form is shown.
function madeBy(ctx, remote, name, commit) {
  if (!objectId(ctx.root, `${commit}^{commit}`)) online(ctx, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--', pushedTo(ctx, remote), `refs/heads/${name}`);
  const [, time, who] = gitRun(ctx.root, ['show', '-s', '--format=%ct%n%B', commit]).stdout?.match(/^(\d{1,11})\nclaim by (\S+)\n/) ?? [];
  return CLAIMANT.test(who ?? '') ? { who, at: new Date(time * 1000).toISOString() } : { who: 'somebody whose name cannot be read' };
}
function claimant(ctx, state) {
  const name = /^github(:|$)/i.test(state.tracker ?? '') ? login(ctx) : (gitRun(ctx.root, ['config', 'user.name']).stdout ?? '').trim().replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 64);
  return CLAIMANT.test(name) ? name : fail('a claim needs a name that the others can read: git config user.name "<name>"');
}

// Makes the claim, or refuses and says who has it. `known` is what the state holds of it, and `keep` records it:
// before the push, so that a run after a stop knows the claim for its own.
function claim(ctx, state, name, known, keep) {
  mandated(ctx.root, ctx.slug, 'push');
  const remote = state.claims;
  const look = () => claimsOn(ctx, remote, name).get(name);
  const mine = known?.name === name && known.remote === remote ? known : null;
  const who = claimant(ctx, state);
  const lost = (commit) => {
    const by = madeBy(ctx, remote, name, commit);
    fail(`${name} on ${remote} is taken by ${by.who}${by.who === who ? ', which is you, from another checkout or initiative' : ''}${by.at ? `, since ${by.at}` : ''}. Nothing else was changed`);
  };
  const there = look();
  if (there && there === mine?.commit) return true; // from an earlier run
  if (there) lost(there);
  // Alone and with a random value: no two are the same commit, and it starts no CI and shows no files.
  const made = mine && objectId(ctx.root, `${mine.commit}^{commit}`) ? mine
    : { name, remote, commit: git(ctx.root, 'commit-tree', git(ctx.root, 'mktree'), '-m', `claim by ${who}`, '-m', randomBytes(16).toString('hex')) };
  keep(known, made);
  const out = push(ctx, made, '', made.commit);
  const now = out.status === 0 ? made.commit : look();
  if (now === made.commit) return;
  if (!now) fail(`${name} was not pushed to ${remote}: ${why(out)}`);
  keep(made, undefined);
  lost(now);
}

// Removes a claim that this side made, if it is still that one.
function release(ctx, known, keep) {
  const name = branchName(known.name, 'the claim in the state');
  if (!name.startsWith('claim/') || !/^[0-9a-f]{40,64}$/.test(known.commit)) fail('the state holds no claim that finish can remove');
  const look = () => claimsOn(ctx, known.remote, name).get(name);
  let there = look();
  if (there === known.commit) {
    const out = push(ctx, known, known.commit, '');
    there = out.status === 0 ? undefined : look();
    if (there === known.commit) fail(`${name} was not removed from ${known.remote}: ${why(out)}`);
  }
  if (there) say(`${name} on ${known.remote} stays: it is no longer the claim that was made here`);
  keep(known, undefined);
}

// Records a claim where `at` finds its place in the state, unless another run changed it in the meantime.
const keeper = (ctx, at) => (was, value) => update(ctx.root, ctx.slug, (s) => {
  const place = at(s);
  if (place.claim?.commit !== was?.commit) fail('another run of xf-ticket is at this claim: wait for it, then try again');
  place.claim = value;
});

function reserve(ctx, wanted) {
  const { root, slug } = ctx;
  const state = read(root, slug);
  const name = branchName(`claim/${wanted.toLowerCase()}`, 'the name');
  if (!state.claims) fail('nothing is claimed before the remote is named: xf set --claims <remote>');
  if (/^claim\/issue-\d+$/.test(name) || state.tickets.some((t) => t.ref && same(`claim/${t.ref}`, name))) fail(`${wanted} is how a ticket is claimed: xf-ticket start does that`);
  const known = state.reserved?.[name]?.claim;
  const before = claim(ctx, state, name, known, keeper(ctx, (s) => ((s.reserved ??= {})[name] ??= {})));
  if (!before) return say(`won: ${name} on ${state.claims} is yours`);
  const { at } = madeBy(ctx, state.claims, name, known.commit);
  say(`not new: ${name} was reserved here before${at ? `, at ${at}` : ''}. It belongs to the ticket it was reserved for then: for another one reserve the next`);
}

// ---------- steps ----------

// Takes the steps in order. The first that refuses stops the rest, and the message names both sides.
function take(steps) {
  for (const [i, [, step]] of steps.entries()) {
    try {
      step();
    } catch (error) {
      if (!(error instanceof XfError)) throw error;
      const names = (some) => some.map(([name]) => name).join('; ') || 'nothing';
      fail(`${error.message}\ndone: ${names(steps.slice(0, i))}\nleft: ${names(steps.slice(i))}\nThe same command again does what is left`);
    }
  }
}

// Whether the mandate covers a step that may be left out. Without it, what is left out is said.
function covered(ctx, action, what) {
  try {
    return Boolean(mandated(ctx.root, ctx.slug, action));
  } catch (error) {
    if (!(error instanceof XfError)) throw error;
    say(`skipped, ${what}: ${error.message}`);
    return false;
  }
}

function start(ctx, id, opts) {
  const { root, slug } = ctx;
  const state = read(root, slug);
  const t = ticketOf(state, id);
  const atWork = t.status === 'in-progress' && !t.held;
  const resumed = atWork && Boolean(t.branch); // Without a branch it was reopened, and starts like a new one.
  const { start: ready, wait } = schedule(state, t.owner);
  if (!atWork && !ready.includes(t)) fail(`${id} cannot start: ${wait.find((w) => w.id === id)?.why ?? `it is ${t.status}`}`);
  // On a copy that is not written: what xf refuses is refused before anything is made, also for a second run.
  const trial = read(root, slug);
  begin(trial, Object.assign(ticketOf(trial, id), { status: 'todo' }));

  const { single, target } = landing(state);
  if (single && ['branch', 'base', 'worktree'].some((name) => opts[name] !== undefined)) fail('on the single branch model a ticket works on the work branch: --branch, --base and --worktree have no place');
  const branch = single ? target : ownBranch(state, t, branchName(opts.branch ?? t.branch ?? `xf/${slug}/${id}`, 'the ticket\'s branch'));
  if (resumed && t.branch !== branch) fail(`${id} is at work on another branch, ${t.branch}`);
  if (!single) mandated(root, slug, 'commit');
  const from = opts.base === undefined ? target : branchName(opts.base, '--base');
  const trunk = state.branch.model === 'trunk';
  const [counts] = trunk ? remotesOf(root, target) : [];
  const remote = from === counts;
  const another = () => trunk && !remote && git(root, 'remote').split('\n').some((name) => from === `${name}/${target}`) && objectId(root, `refs/remotes/${from}^{commit}`);
  const head = objectId(root, `refs/${remote ? 'remotes' : 'heads'}/${from}^{commit}`) ?? fail(another()
    ? `${from} is not the remote branch that counts for ${target}: ${counts ? `that is ${counts}` : 'none does yet'}. To make it count: git branch --set-upstream-to ${from} ${target}`
    : `there is no branch ${from} here`);
  const taken = git(root, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n').find((name) => same(name, branch));
  const exists = taken === branch;
  if (taken && !single && !(exists && t.branch === branch)) fail(`the branch ${taken} exists, and the state does not give it to ${id}: choose another with --branch`);
  const [main, ...linked] = worktrees(root);
  const made = [...linked, ...(single ? [main] : [])].find((entry) => entry.branch === branch);
  if (!made && (single || same(main.branch, branch))) fail(single ? `check out the work branch ${branch} first` : `${branch} is checked out in the main folder, which stays the human's`);
  if (made && !fs.existsSync(made.dir)) fail(`the worktree of ${branch} is gone from ${made.dir}: git worktree prune makes git forget it, and then this command makes a new one`);
  const dir = made?.dir ?? path.resolve(opts.worktree ?? ws(root, 'worktrees', `${slug}-${id}`));
  if (made && opts.worktree !== undefined && real(path.resolve(opts.worktree)) !== real(made.dir)) fail(`${branch} has its worktree in ${made.dir}`);
  if (!made) newFolder(root, dir);
  const newer = trunk && !made && !exists && from === target && ahead(root, target);
  // Neither has all of the work when each has commits of its own: starting on the remote's would lose what is only here.
  const apart = newer && !holdsTrue(root, 'merge-base', '--is-ancestor', `refs/heads/${target}`, `refs/remotes/${newer}`);
  const lacks = newer && `${target} here lacks commits that ${newer} has${apart ? ', and has commits that are not there' : ''}`;
  const together = `bring the two together first, in a checkout of ${target}: git merge ${newer}`;
  if (lacks && t.deps.length) fail(`${lacks}, so the work of ${t.deps.join(', ')}, which ${id} depends on, may be missing: ${apart ? together : `start it with --base ${newer}`}`);
  const base = single ? (t.branch && baseOf(t)) || head : exists ? baseOf(t) ?? git(root, 'merge-base', head, `refs/heads/${branch}`) : head;
  const names = { branch, note: baseOf(t) === base ? undefined : `base ${base}`, worktree: single ? undefined : dir };

  const issue = issueOf(state, t);
  const seen = issue && view(ctx, issue, 'assignees,labels,state');
  const closed = seen && seen.state !== 'OPEN' && `${t.ref} is closed on GitHub`;
  if (closed && !atWork) fail(`${closed}, so ${id} may be done already: look at what closed it. If it was closed by mistake, reopen it there, then start again`);
  const on = seen?.labels.map(({ name }) => name) ?? [];
  const { mine, others } = issue ? assignees(ctx, seen) : { others: [] };
  if (others.length) fail(`${t.ref} is assigned to ${others.join(', ')}: xf-ticket sync records who holds it`);
  const sized = issue ? sizes(t, t.started ? [] : on) : t;
  const differ = ['model', 'effort'].filter((kind) => sized[kind] !== t[kind]);
  const labels = issue ? ['model', 'effort'].filter((kind) => sized[kind] && !sizesIn(on, kind).length).map((kind) => `${kind}:${sized[kind]}`) : [];

  const edit = (more) => commands.ticket({ root, slug, pos: ['edit', id], opts: more });
  if (state.claims) claim(ctx, state, claimName(t), t.claim, keeper(ctx, (s) => ticketOf(s, id)));
  if (closed && !resumed) say(`warning: ${closed}, and ${id} was reopened here: reopen it there too, or others take it for done`);
  if (lacks) say(`warning: ${lacks}, and ${id} starts without them. To have them: ${apart ? together : `xf-ticket start ${id} --base ${newer}`}`);
  take([
    ...(differ.length ? [[`${differ.join(' and ')} from the labels on ${t.ref}`, () => edit(Object.fromEntries(differ.map((kind) => [kind, sized[kind]])))]] : []),
    ...(made ? [] : [[`branch ${branch} and worktree ${dir}`, () => {
      // The state names the branch first, so that a run after a stop knows it for its own.
      edit(names);
      git(root, 'worktree', 'add', ...(exists ? [dir, branch] : ['-b', branch, dir, base]));
    }]]),
    ...(resumed ? [] : [['in-progress', () => {
      if (made) edit(names);
      if (!atWork) commands.ticket({ root, slug, pos: ['set', id, 'in-progress'], opts: {} });
    }]]),
    ...(issue && (labels.length || !mine) && covered(ctx, 'tracker-write', `assignee and labels on ${t.ref}`) ? [[`assignee and labels on ${t.ref}`, () => {
      for (const label of labels) {
        const known = JSON.parse(gh(ctx, ['label', 'list', '-R', issue.repo, '--search', label, '--limit', '100', '--json', 'name']));
        if (!known.some(({ name }) => same(name, label))) ghWrite(ctx, ['label', 'create', label, '-R', issue.repo]);
      }
      ghWrite(ctx, ['issue', 'edit', issue.number, '-R', issue.repo, ...(mine ? [] : ['--add-assignee', '@me']), ...labels.flatMap((label) => ['--add-label', label])]);
    }]] : []),
  ]);
  if (t.ref && !issue) say(`skipped, assignee and labels: the tracker of ${t.ref} is not GitHub`);
  say([`directory: ${path.normalize(dir)}`, `branch: ${branch}`, `base: ${base}`, ...['model', 'effort', 'owner'].map((name) => `${name}: ${sized[name] ?? t[name] ?? 'none'}`)].join('\n'));
}

// The base as its remote last had it, or nothing. That is the remote it follows, or else origin, or the only one:
// a fork that is a remote too says nothing about what has landed.
function remotesOf(cwd, base) {
  const all = git(cwd, 'remote').split('\n').filter(Boolean);
  const follows = gitRun(cwd, ['config', `branch.${base}.remote`]).stdout?.trim();
  const its = follows || (all.length === 1 ? all[0] : 'origin');
  return all.includes(its) ? [`${its}/${base}`] : [];
}

// That name, when it has commits which the base here lacks.
const ahead = (cwd, base) => remotesOf(cwd, base).find((name) => objectId(cwd, `refs/remotes/${name}^{commit}`) && !holdsTrue(cwd, 'merge-base', '--is-ancestor', `refs/remotes/${name}`, `refs/heads/${base}`));

// A place for a new worktree. In .xtremeflow only under worktrees/: xf takes any other folder there for an initiative.
function newFolder(root, dir) {
  // As it is spelled and as it is: a link can lead into .xtremeflow, and one inside it can lead out.
  for (const [top, place] of [[ws(root), dir], [real(ws(root)), real(dir)]]) {
    if (!`${place}${path.sep}`.toLowerCase().startsWith(`${top}${path.sep}`.toLowerCase())) continue;
    const parts = path.relative(top, place).split(path.sep);
    if (parts.length !== 2 || parts[0] !== 'worktrees') fail('inside .xtremeflow a worktree goes in .xtremeflow/worktrees/<name>');
    own(root, ...parts);
  }
  if (fs.existsSync(dir)) fail(`${dir} exists: choose another place with --worktree`);
}

// Refuses unless the ticket's branch has work of its own, all of it is on this branch, and it passed its checks
// as it stands here.
function integrated(here, t, single, target, newer) {
  const { id, branch } = t;
  const byHand = `If the work is here all the same, accept it by hand after its checks: xf ticket set ${id} accepted`;
  if (!clean(here)) fail('there are uncommitted changes here, so the checks did not run on what is committed');
  const tip = objectId(here, `refs/heads/${branch}^{commit}`) ?? fail(`there is no branch ${branch} here. ${byHand}`);
  const base = baseOf(t) ?? fail(`the state does not say where ${branch} began: xf ticket edit ${id} --note "base <full commit id>"`);
  const lines = (...args) => git(here, 'rev-list', '--first-parent', ...args).split('\n').filter(Boolean);
  if (!lines('--no-merges', `${base}..${tip}`).length) fail(`${branch} has no commit of its own since ${id} started. ${byHand}`);
  if (!single && lines('HEAD').includes(tip)) fail(`${branch} has nothing that ${target} did not have before a merge: it was fast-forwarded, or has no work of its own. ${byHand}`);
  const tree = objectId(here, 'HEAD^{tree}');
  const treeOf = (commit) => objectId(here, `${commit}^{tree}`);
  const merged = holdsTrue(here, 'merge-base', '--is-ancestor', tip, 'HEAD');
  if (!merged && treeOf(tip) !== tree)
    fail(`${branch} is not merged here. After a squash merge the files here must be exactly those of ${branch}: merge ${newer || target} into ${branch}, also now, rerun the checks here, and finish again`);
  // Also what the branch took over from here counts: whose change it was, git cannot say for sure.
  const undone = (from, to) => {
    const moved = changed(here, from, 'HEAD');
    return changed(here, from, to).filter((file) => !moved.includes(file));
  };
  // Also from before the merge that brought the tip here: an earlier change to the same file would hide a revert.
  const after = new Set(git(here, 'rev-list', '--ancestry-path', `${tip}..HEAD`).split('\n'));
  const merge = lines('HEAD').findLast((commit) => after.has(commit));
  const back = [...new Set([...undone(base, tip), ...(merge ? undone(`${merge}^1`, merge) : [])])];
  if (!changed(here, base, tip).length) fail(`${branch} changes no file. ${byHand}`);
  if (back.length) fail(`the work of ${branch} is not all here, as after a revert. Here as they were before it: ${listed(back, 5).join(', ')}. ${byHand}`);
  const elsewhere = latest(fresh(t).filter((e) => e.kind === 'run'), 'label').filter((run) => {
    // A tag may have the name of a commit.
    const commit = COMMIT.test(run.sha) && objectId(here, `${run.sha}^{commit}`);
    return run.dirty || !commit || !commit.startsWith(run.sha) || treeOf(commit) !== tree;
  });
  if (elsewhere.length) fail(`the latest run of "${elsewhere.map((run) => run.label).join('", "')}" was not on the files that are committed here: rerun it here with xf-run, under the same label`);
}

// Whether this folder is where the tickets land: on that branch or, on trunk, at its commit or a remote's.
function lands(here, { model }, target) {
  const on = git(here, 'branch', '--show-current');
  if (on || model !== 'trunk') return on === target;
  const refs = [`refs/heads/${target}`, ...remotesOf(here, target).map((name) => `refs/remotes/${name}`)];
  return refs.some((ref) => objectId(here, `${ref}^{commit}`) === objectId(here, 'HEAD'));
}

const listed = (names, most) => [...names.slice(0, most), ...(names.length > most ? [`and ${names.length - most} more`] : [])];

// Whether something has this name, also a link that leads nowhere. Below a file there is nothing.
function present(file) {
  try {
    return Boolean(fs.lstatSync(file));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false;
    throw error;
  }
}

// Refuses while the worktree holds what would be lost with it.
function spare(dir, id, discard) {
  if (!fs.existsSync(dir)) return;
  if (!clean(dir)) fail(`${dir} holds uncommitted changes of ${id}: commit them there, or remove them yourself`);
  if (discard) return;
  // Assume-unchanged is a small letter, skip-worktree an S. Status shows no change in either.
  const unseen = git(dir, 'ls-files', '-v', '-z').split('\0').filter((entry) => /^[a-zS] /.test(entry)).map((entry) => entry.slice(2))
    .filter((file) => present(path.join(dir, file))).map((file) => `${file} (git was told not to look at it)`);
  const files = [...unseen, ...status(dir, '--ignored', '-z').split('\0').filter(Boolean).map((entry) => entry.slice(3))];
  if (files.length) fail([`${dir} holds files that git ignores or does not look at, which would be deleted for good with it:`, ...listed(files, LISTED), 'Save what is needed elsewhere, then finish again with --discard-ignored'].join('\n'));
}

function finish(ctx, id, opts) {
  const { root, slug } = ctx;
  const here = process.cwd();
  const state = read(root, slug);
  const t = ticketOf(state, id);
  free(state, t);
  whole(t);
  const text = opts.evidence === undefined ? null : evidenceFile(opts.evidence);
  const { single, target } = landing(state);
  const shared = (dir) => real(path.resolve(dir, git(dir, 'rev-parse', '--git-common-dir')));
  if (shared(here) !== shared(root)) fail('this folder belongs to another repository than the state');
  if (!lands(here, state.branch, target)) fail(`run this where ${target} is checked out${state.branch.model === 'trunk' ? ', or on a detached HEAD at it or at its remote-tracking branch' : ''}: the ticket is accepted on what was integrated there`);
  if (!t.branch) fail(`the state names no branch for ${id}. If it was reopened, start it first; otherwise name the one it was built on: xf ticket edit ${id} --branch <name>`);
  const branch = branchName(t.branch, `the branch of ${id} in the state`);
  if (!single) ownBranch(state, t, branch);
  else if (branch !== target) fail(`${id} is on ${branch}, not on the work branch`);
  const issue = issueOf(state, t);
  const accepted = t.status === 'accepted';
  if (!accepted) integrated(here, t, single, target, state.branch.model === 'trunk' && ahead(here, target));

  const tip = single ? null : objectId(here, `refs/heads/${branch}^{commit}`);
  const merged = tip && holdsTrue(here, 'merge-base', '--is-ancestor', tip, 'HEAD');
  const [main, ...linked] = worktrees(here);
  const work = tip && linked.find((entry) => entry.branch === branch);
  const place = real(t.worktree ?? ws(root, 'worktrees', `${slug}-${id}`));
  // Why the worktree and the branch both stay, or a falsy value.
  const stays = tip && (
    (!merged && objectId(here, `${tip}^{tree}`) !== objectId(here, 'HEAD^{tree}') && 'it holds work that is not merged here')
    || (same(main.branch, branch) && 'it is checked out in the main folder')
    || (linked.some((entry) => real(entry.dir) === place && entry.branch !== branch) && `its worktree ${place} is not on it now, and may hold other work`));
  const tidy = !stays && (work || merged) && covered(ctx, 'commit', `removing the worktree and the branch ${branch}`);
  if (work && (tidy || !accepted)) spare(work.dir, id, !tidy || opts['discard-ignored']);
  take([
    ...(accepted ? [] : [['accepted', () => commands.ticket({ root, slug, pos: ['set', id, 'accepted'], opts: {} })]]),
    ...(issue && covered(ctx, 'tracker-write', `the evidence comment on ${t.ref}`) ? [[`evidence comment on ${t.ref}`, () => post(ctx, issue, ticketOf(read(root, slug), id), text, opts.evidence)]] : []),
    ...(tidy ? [[[...(work ? [`worktree ${work.dir}`] : []), ...(merged ? [`branch ${branch}`] : [])].join(' and ') + ' removed', () => {
      mandated(root, slug, 'commit');
      if (work) spare(work.dir, id, opts['discard-ignored']);
      tidied(here, work?.dir, merged && branch);
    }]] : []),
    ...(t.claim && covered(ctx, 'push', `removing ${t.claim.name} from ${t.claim.remote}`) ? [[`${t.claim.name} removed from ${t.claim.remote}`, () => release(ctx, t.claim, keeper(ctx, (s) => ticketOf(s, id)))]] : []),
  ]);
  if (stays) say(`${branch} stays: ${stays}`);
  else if (tidy && !merged) say(`${branch} stays: git does not count it as merged here, as after a squash. A person deletes it`);
  if (!issue) say(`no comment: ${id} has no issue on GitHub. xf evidence show --ticket ${id} prints its evidence`);
  say(`${id} is finished${issue ? `. ${t.ref} is not closed by this` : ''}`);
}

// The ticket is accepted by now, so what git will not remove is said and left to a person.
function tidied(here, dir, branch) {
  for (const [what, args] of [[dir, ['worktree', 'remove', dir]], [branch, ['branch', '-d', branch]]].filter(([what]) => what)) {
    // Merged here is what counts: with an upstream, git would ask whether it is merged there.
    if (what === branch) gitRun(here, ['branch', '--unset-upstream', branch]);
    const out = gitRun(here, args);
    if (out.status !== 0) return say(`${what} stays, and a person removes it: git ${args[0]}: ${why(out)}`);
  }
}

function evidenceFile(file) {
  if (!/\.md$/i.test(file)) fail('--evidence takes a markdown file, .md');
  try {
    if (!fs.lstatSync(file).isFile()) fail('--evidence takes a file, not a link to one');
    return fs.readFileSync(file, 'utf8').trim() || fail('the evidence file is empty');
  } catch (error) {
    if (error instanceof XfError) throw error;
    return fail(`cannot read the evidence: ${error.message}`);
  }
}

// Posts the evidence of this acceptance once. The state remembers the comment, and the comment carries a mark
// of its own, for a run that was stopped after it posted and before it recorded that.
function post(ctx, issue, t, text, file) {
  const since = t.moved; // when it was accepted
  if (t.evidence.some((e) => e.label === COMMENTED && e.at >= since)) return;
  const mark = `<!-- xf-ticket ${ctx.slug} ${t.id} ${since} -->`;
  const mine = view(ctx, issue, 'comments').comments.find((comment) => comment.viewerDidAuthor && comment.body.includes(mark));
  const all = text ?? `**${t.id} accepted**\n\n${evidenceTable(t)}`;
  // Said first: at the end it could stand in a block of code that was cut open.
  const cut = all.length > COMMENT_LIMIT ? `Only the first ${COMMENT_LIMIT} of ${all.length} characters. All of it: ${text ? `the file ${path.basename(file)}` : `\`xf evidence show --ticket ${t.id}\``}, where the work was done.\n\n` : '';
  const url = mine?.url ?? ghWrite(ctx, ['issue', 'comment', issue.number, '-R', issue.repo, '-F', '-'], `${POSTED}\n${mark}\n${cut}${all.slice(0, COMMENT_LIMIT)}\n`);
  if (!/^https:\/\/[\w.-]+(\/[\w.-]+){2}\/(issues|pull)\/\d+#issuecomment-\d+$/.test(url)) fail('gh gave no link to the comment');
  commands.evidence({ root: ctx.root, slug: ctx.slug, pos: ['add'], opts: { ticket: t.id, link: url, label: COMMENTED } });
}

// The pull requests that close an issue, in its own repository.
const closing = (seen, { repo }) => seen.closedByPullRequestsReferences
  .filter(({ number, repository }) => Number.isInteger(number) && same(`${repository.owner.login}/${repository.name}`, repo)).map(({ number }) => number);
const pull = (ctx, { repo }, number, fields) => JSON.parse(gh(ctx, ['pr', 'view', `${number}`, '-R', repo, '--json', fields]));

const numbered = (t) => /^#[1-9]\d{0,9}$/.test(t.ref ?? '');
// The plan's tickets whose issue asks this side something: it is assigned to me, or the ticket is no one else's.
function questionsFor(ctx, state) {
  const asked = state.tickets.filter((t) => t.status !== 'dropped' && numbered(t));
  if (!asked.length) return;
  const { repo } = issueOf(state, asked[0]);
  const waiting = new Map(JSON.parse(gh(ctx, ['issue', 'list', '-R', repo, '--label', 'needs-reply', '--state', 'all', '--limit', '1000', '--json', 'number,assignees'])).map((issue) => [`#${issue.number}`, issue]));
  for (const t of asked.filter(({ ref }) => waiting.has(ref))) {
    const { mine, others } = assignees(ctx, waiting.get(t.ref));
    if (mine || !(others.length || t.held || t.elsewhere)) say(`needs-reply: ${t.id} (${t.ref})`);
  }
}

// Claims of the plan's open tickets that nobody seems to work on. `failed` takes what could not be read.
function quietClaims(ctx, state, failed) {
  const names = new Map(state.tickets.filter((t) => numbered(t) && !['accepted', 'dropped'].includes(t.status)).map((t) => {
    const issue = issueOf(state, t);
    return [`claim/issue-${issue.number}`, { t, issue }];
  }));
  if (!names.size) return;
  const recent = new Date(Date.now() - QUIET_DAYS * 86_400_000).toISOString();
  for (const [name, commit] of claimsOn(ctx, state.claims, 'claim/*')) {
    if (!names.has(name)) continue;
    const { t, issue } = names.get(name);
    failed(t, () => {
      const by = madeBy(ctx, state.claims, name, commit);
      if (by.at > recent) return;
      const seen = view(ctx, issue, 'comments,closedByPullRequestsReferences');
      if (seen.comments.some(({ createdAt }) => createdAt > recent)) return;
      if (closing(seen, issue).some((number) => pull(ctx, issue, number, 'commits').commits.some(({ committedDate }) => committedDate > recent))) return;
      say(`no sign of life for ${QUIET_DAYS} days: ${name}, ${t.id} (${t.ref}), taken by ${by.who}${by.at ? ` since ${by.at}` : ''}. Looked at: comments on the issue, the claim, and commits on pull requests that close it. A person asks the holder before anything is removed`);
    });
  }
}

// Claims that were made here and outlived their ticket: it was dropped, or accepted by hand.
function leftClaims(ctx, state) {
  const left = state.tickets.filter((t) => t.claim && t.claim.remote === state.claims && ['accepted', 'dropped'].includes(t.status));
  if (!left.length) return;
  const there = claimsOn(ctx, state.claims, 'claim/*');
  for (const { id, status: now, claim: { name, commit, remote } } of left.filter(({ claim }) => there.get(claim.name) === claim.commit))
    say(`your claim is left: ${id} is ${now}. To give it back: git push --force-with-lease=refs/heads/${name}:${commit} ${remote} :refs/heads/${name}`);
}

function sync(ctx) {
  const { root, slug } = ctx;
  const state = read(root, slug);
  if (state.claims && !/^github(:|$)/i.test(state.tracker ?? '')) leftClaims(ctx, state);
  if (!/^github(:|$)/i.test(state.tracker ?? '')) return say('sync reads GitHub only, and the tracker of this initiative is another one: record who holds a ticket with xf ticket edit <id> --held <who>');
  const hold = (id, who) => commands.ticket({ root, slug, pos: ['edit', id], opts: { held: who, synced: who !== 'none' } });
  const base = state.branch?.base;
  const look = (t) => {
    const issue = issueOf(state, t);
    const seen = view(ctx, issue, 'assignees,closedByPullRequestsReferences');
    const who = assignees(ctx, seen).others.join(', ');
    const idle = ['todo', 'blocked'].includes(t.status) && !t.started;
    if (who && idle && (!t.held || t.synced) && t.held !== who) {
      hold(t.id, who);
      say(`${t.id} is held by ${who}, who is assigned on ${t.ref}`);
    }
    if (!who && t.held && t.synced) {
      hold(t.id, 'none');
      say(`${t.id} is ours again: nobody else is assigned on ${t.ref}`);
    }
    if (!t.held && !(who && idle)) return;
    for (const number of closing(seen, issue)) {
      const pr = pull(ctx, issue, number, 'state,baseRefName');
      if (pr.state === 'MERGED')
        say(`${t.id}: pull request #${number}, which closes ${t.ref}, is merged. The work is ${base && pr.baseRefName === base ? 'on the base branch' : 'on another branch than the base'} and must be verified here: its checks and its review are still owed`);
    }
  };
  // One that cannot be read is named in the end, and keeps nothing else from being read.
  const reading = (into) => (t, step) => {
    try {
      step();
    } catch (error) {
      if (!(error instanceof XfError)) throw error;
      into.push(`${t ? `${t.id} (${t.ref}): ` : ''}${error.message}`);
    }
  };
  const [unread, missed] = [[], []];
  const open = state.tickets.filter((t) => t.ref && !['accepted', 'dropped'].includes(t.status));
  for (const t of open) reading(unread)(t, () => look(t));
  reading(missed)(null, () => questionsFor(ctx, read(root, slug)));
  if (state.claims) {
    reading(missed)(null, () => leftClaims(ctx, state));
    reading(missed)(null, () => quietClaims(ctx, state, reading(missed)));
  }
  const problems = [
    ...(unread.length ? ['not read, so nothing is known of who holds them:', ...unread] : []),
    ...(missed.length ? ['not read, so a question or a claim may be missing above:', ...missed] : []),
  ];
  if (problems.length) fail(`${problems.join('\n')}\n${unread.length < open.length ? 'The others were read, and nothing' : 'Nothing'} was changed on GitHub`);
  say('GitHub was read, and nothing was changed there');
}

// ---------- the command line ----------

const COMMANDS = { start: { run: start, ids: 1, takes: ['branch', 'base', 'worktree'] }, finish: { run: finish, ids: 1, takes: ['evidence', 'discard-ignored'] }, reserve: { run: reserve, ids: 1, one: 'name', takes: [] }, sync: { run: sync, ids: 0, takes: [] } };

async function main(argv, gh) {
  const { pos: [name = 'help', ...ids], opts: { slug, dir, help, ...opts }, rest } = parse(argv, optionsIn(USAGE), 'xf-ticket help');
  if (help || name === 'help') return say(USAGE);
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : fail(`unknown command: xf-ticket ${Object.keys(COMMANDS).join('|')}|help`);
  const odd = Object.keys(opts).find((option) => !command.takes.includes(option));
  if (odd) fail(`${name} takes no --${odd}`);
  if (ids.length !== command.ids || rest.length || !ids.every((id) => TICKET_ID.test(id))) fail(`${name} takes ${command.ids ? `one ${command.one ?? 'ticket id'}` : 'no ticket'}: xf-ticket help`);
  const root = findRoot(dir ?? process.cwd());
  const problem = untrusted(root);
  if (problem) fail(problem);
  const ctx = { root, slug: resolveSlug(root, slug), gh };
  command.run(ctx, ...ids, opts);
}

// `gh` is replaced only by the tests, which have no GitHub.
export const cli = (argv, { gh = (args, options) => tool('gh', args, options) } = {}) => refusals('xf-ticket', main(argv, gh));

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) cli(process.argv.slice(2));
