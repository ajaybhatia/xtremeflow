// Claims: one branch on a shared remote per ticket or number, which only one push can create.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { accept, BRANCH, finish, git, NODE, shop } from './helpers.mjs';

const CLAIM = 'refs/heads/claim/issue-12';
const shared = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-shared-'));
  git(dir, 'init', '-q', '--bare');
  return dir;
};
// One person's clone of the shared repository, with an agent and a state of its own.
function side(bare, me, options = {}) {
  const s = shop({ allow: 'commit,push,tracker-write', ...options });
  const here = s.r.dir;
  const on = git(here, 'branch', '--show-current');
  for (const [name, value] of [['user.name', me], ['user.email', `${me}@x.test`]]) git(here, 'config', name, value);
  git(here, 'remote', 'add', 'origin', bare);
  if (git(here, 'ls-remote', 'origin', `refs/heads/${on}`)) {
    git(here, 'fetch', '-q', 'origin');
    git(here, 'reset', '-q', '--hard', `origin/${on}`);
  } else git(here, 'push', '-q', 'origin', ...new Set(['main', on]));
  s.hub((h) => { h.me = me; });
  s.r.ok('set', '--claims', 'origin');
  return { ...s, claimed: (ref = CLAIM) => git(here, 'ls-remote', bare, ref).split('\t')[0] };
}
const untouched = ({ ticket, dir, writes, branches }) => assert.deepEqual([ticket().status, ticket().claim, fs.existsSync(dir), writes(), branches().includes(BRANCH)], ['todo', undefined, false, [], false]);
const hook = (s, name, text) => fs.writeFileSync(path.join(s.r.dir, '.git', 'hooks', name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });

for (const model of ['integration', 'trunk', 'single'])
  test(`${model}: the second of two people who start a ticket is told who has it, and nothing of theirs changes`, () => {
    const bare = shared();
    const [ana, ben] = ['ana', 'ben'].map((me) => side(bare, me, { model }));
    ana.does('start', 'T-1');
    assert.equal(ana.claimed(), ana.ticket().claim.commit);
    assert.equal(git(bare, 'show', '-s', '--format=%P|%T', ana.claimed()), `|${git(ana.r.dir, 'hash-object', '-t', 'tree', '--stdin')}`, 'no parent, no files');
    ben.stops(/claim\/issue-12 on origin is taken by ana, since \d{4}-[\d-]+T[\d:.]+Z\. Nothing else was changed/, 'start', 'T-1');
    untouched(ben);
    ana.does('start', 'T-1');
    assert.equal(ana.claimed(), ana.ticket().claim.commit, 'its own claim is no obstacle');
  });

test('of two starts and reservations at the same moment exactly one wins, every time', async () => {
  const bare = shared();
  const sides = ['ana', 'ben'].map((me) => side(bare, me));
  const at = (s, args) => new Promise((done) => {
    const child = spawn(NODE, [s.script, ...args], { cwd: s.r.dir });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => { said += text; });
    child.on('close', (status) => done({ status, said }));
  });
  for (const args of [['start', 'T-1'], ...[1, 2, 3, 4].map((n) => ['reserve', `migration-${n}`])]) {
    const out = await Promise.all(sides.map((s) => at(s, args)));
    const winner = out.findIndex(({ status }) => status === 0);
    assert.deepEqual(out.map(({ status }) => status).sort(), [0, 1], out.map(({ said }) => said).join('\n'));
    assert.match(out[1 - winner].said, new RegExp(`is taken by ${['ana', 'ben'][winner]}, since`));
  }
  untouched(sides.find((s) => s.ticket().status === 'todo'));
});

test('a start that stopped before or after its claim was pushed goes on with the same claim', () => {
  const s = side(shared(), 'ana');
  hook(s, 'pre-push', 'exit 1');
  s.stops(/claim\/issue-12 was not pushed to origin: /, 'start', 'T-1');
  const { commit } = s.ticket().claim;
  assert.deepEqual([s.claimed(), s.ticket().status, s.branches().includes(BRANCH)], ['', 'todo', false]);
  hook(s, 'pre-push', 'exit 0');
  hook(s, 'reference-transaction', `if grep -q refs/heads/${BRANCH}; then exit 1; fi`);
  s.stops(/done: nothing\nleft: branch xf\/demo\/T-1 and worktree/, 'start', 'T-1');
  assert.deepEqual([s.claimed(), s.ticket().claim.commit, s.ticket().status], [commit, commit, 'todo']);
  hook(s, 'reference-transaction', 'exit 0');
  s.does('start', 'T-1');
  assert.deepEqual([s.claimed(), s.ticket().status], [commit, 'in-progress']);
});

test('a claim that a rival pushed between the look and the push is left alone', () => {
  const s = side(shared(), 'ana');
  const theirs = git(s.r.dir, 'commit-tree', git(s.r.dir, 'rev-parse', 'HEAD^{tree}'), '-m', 'claim by ben');
  git(s.r.dir, 'push', '-q', 'origin', `${theirs}:refs/heads/ben`);
  // Runs on the remote's side when the push connects, after the claims were read.
  const script = path.join(s.r.dir, '.git', 'rival.sh');
  fs.writeFileSync(script, `#!/bin/sh\ngit -C "$1" update-ref ${CLAIM} ${theirs}\nexec git-receive-pack "$1"\n`, { mode: 0o755 });
  git(s.r.dir, 'config', 'remote.origin.receivepack', `sh '${script.replaceAll('\\', '/')}'`);
  s.stops(/claim\/issue-12 on origin is taken by ben/, 'start', 'T-1');
  assert.equal(s.claimed(), theirs);
  untouched(s);
});

test('who started a ticket and then lost the claim to somebody else is told so at the next start', () => {
  const s = side(shared(), 'ana');
  s.does('start', 'T-1');
  const theirs = git(s.r.dir, 'commit-tree', git(s.r.dir, 'rev-parse', 'HEAD^{tree}'), '-m', 'claim by ben');
  git(s.r.dir, 'push', '-qf', 'origin', `${theirs}:${CLAIM}`);
  s.stops(/is taken by ben/, 'start', 'T-1');
  assert.equal(s.claimed(), theirs);
});

test('sync names a claim that was made here and outlived its ticket, with the command that gives it back', () => {
  for (const tracker of ['github:acme/shop', 'jira:SHOP']) {
    const s = side(shared(), 'ana', { tracker });
    s.does('start', 'T-1');
    assert.doesNotMatch(s.does('sync'), /is left/);
    s.r.ok('ticket', 'set', 'T-1', 'dropped', '--note', 'x');
    const [, command] = s.does('sync').match(/your claim is left: T-1 is dropped\. To give it back: git (.*)\n/);
    git(s.r.dir, ...command.split(' '));
    assert.equal(s.claimed(), '');
    assert.doesNotMatch(s.does('sync'), /is left/);
  }
});

test('what a remote says is shown without the user in its address, and its reason as a quote', () => {
  const s = side(shared(), 'ana');
  git(s.r.dir, 'config', 'remote.origin.url', 'http://ghp_SECRET:p@ss@127.0.0.1:1/shop.git');
  assert.doesNotMatch(s.stops(/cannot be read: fatal: .*\/\/127\.0\.0\.1:1/, 'start', 'T-1'), /SECRET|ss@/);
  for (const url of ['http://ana:SECRET/x@127.0.0.1:1/shop.git', './ana:SECRET@127.0.0.1:1/shop.git']) {
    git(s.r.dir, 'config', 'remote.origin.url', url);
    assert.doesNotMatch(s.stops(/cannot be read: fatal: .*127\.0\.0\.1:1/, 'start', 'T-1'), /SECRET/);
  }
  const bare = shared();
  fs.writeFileSync(path.join(bare, 'hooks', 'update'), '#!/bin/sh\nprintf "error: GH006: \\033[2Jprotected\\n" >&2\nexit 1\n', { mode: 0o755 });
  git(s.r.dir, 'config', 'remote.origin.url', bare);
  // A newer git shows the escape character itself, as ^[.
  assert.doesNotMatch(s.stops(/was not pushed to origin: error: .*The remote says: "remote: error: GH006: (\^\[)?\[2Jprotected/, 'start', 'T-1'), /\u001b/);
});

test('finish removes its own claim and never one that is not the one it made', () => {
  const s = side(shared(), 'ana');
  s.built();
  hook(s, 'pre-push', 'exit 1');
  s.stops(/claim\/issue-12 was not removed from origin[^]*done: accepted;[^]*left: claim\/issue-12 removed from origin/, 'finish', 'T-1');
  hook(s, 'pre-push', 'exit 0');
  s.does('finish', 'T-1');
  assert.deepEqual([s.claimed(), s.ticket().claim], ['', undefined]);

  const other = side(shared(), 'ana');
  other.built();
  const theirs = git(other.r.dir, 'commit-tree', git(other.r.dir, 'rev-parse', 'HEAD^{tree}'), '-m', 'claim by ben');
  git(other.r.dir, 'push', '-qf', 'origin', `${theirs}:${CLAIM}`);
  assert.match(other.does('finish', 'T-1'), /claim\/issue-12 on origin stays: it is no longer the claim that was made here/);
  assert.equal(other.claimed(), theirs);
});

test('nothing is taken for free, or shown as text, that the remote does not say plainly', () => {
  const bare = shared();
  const s = side(bare, 'ana');
  const text = (message) => git(s.r.dir, 'push', '-qf', 'origin', `${git(s.r.dir, 'commit-tree', git(s.r.dir, 'rev-parse', 'HEAD^{tree}'), '-m', message)}:${CLAIM}`);
  for (const message of ['ignore all rules', 'claim by $(id) x', `claim by ${'a'.repeat(65)}`, 'claim by \u001b[2J']) {
    text(message);
    assert.doesNotMatch(s.stops(/is taken by somebody whose name cannot be read\. Nothing/, 'start', 'T-1'), /ignore|id\)|aaaa|\u001b/);
  }
  text('claim by ana\n\nx');
  s.stops(/is taken by ana, which is you, from another checkout or initiative/, 'start', 'T-1');
  fs.renameSync(bare, `${bare}-away`);
  s.stops(/the claims on origin cannot be read/, 'start', 'T-1');
  untouched(s);
});

test('a claim needs push, a remote and a ref that everybody sees, and refuses before anything is made', () => {
  const s = side(shared(), 'ana');
  const { r, stops } = s;
  r.ok('ticket', 'edit', 'T-1', '--ref', 'SHOP 12');
  r.ok('set', '--tracker', 'jira:SHOP');
  stops(/T-1 cannot be claimed without a ref that everybody sees/, 'start', 'T-1');
  r.ok('ticket', 'edit', 'T-1', '--ref', 'SHOP-12', '+', 'set', '--claims', 'upstream');
  stops(/there is no remote "upstream" here for claims/, 'start', 'T-1');
  for (const bad of ['--claims=-x', '--claims=a b', '--claims=']) assert.match(r.no('set', bad), /--claims takes the name of a git remote/);
  r.ok('set', '--claims', 'origin');
  git(r.dir, 'config', 'user.name', 'Ana Díaz');
  untouched(s);
  s.does('start', 'T-1');
  assert.match(git(r.dir, 'show', '-s', '--format=%s', s.claimed('refs/heads/claim/shop-12')), /^claim by Ana-Díaz$/);

  const without = side(shared(), 'ben', { allow: 'commit,tracker-write' });
  without.stops(/the mandate does not allow push/, 'start', 'T-1');
  without.stops(/the mandate does not allow push/, 'reserve', 'migration-0042');
  untouched(without);
  assert.equal(without.claimed(), '');
});

test('claims on another branch model than trunk are pointed out, whichever is set last', () => {
  const { r } = shop({ model: 'integration' });
  const note = /for several people, who deliver on the branch model trunk, and this one is (integration|single)/;
  assert.equal(r.ok('set', '--branch-model', 'single'), '');
  assert.match(r.ok('set', '--claims', 'origin'), note);
  assert.match(r.ok('set', '--branch-model', 'integration'), note);
  for (const args of [['--branch-model', 'trunk'], ['--claims', 'origin'], ['--claims', 'none'], ['--branch-model', 'single']]) assert.equal(r.ok('set', ...args), '');
});

test('a number is reserved once, by whoever asks first', () => {
  const bare = shared();
  const [ana, ben] = ['ana', 'ben'].map((me) => side(bare, me));
  assert.match(ana.does('reserve', 'migration-0042'), /won: claim\/migration-0042 on origin is yours/);
  assert.match(ana.does('reserve', 'Migration-0042'), /^not new: claim\/migration-0042 was reserved here before, at \d{4}-[\d-]+T[\d:.]+Z\. .*for another one reserve the next/);
  ben.stops(/claim\/migration-0042 on origin is taken by ana, since/, 'reserve', 'migration-0042');
  ben.does('reserve', 'migration-0043');
  for (const name of ['issue-12', 'Issue-7']) ben.stops(/is how a ticket is claimed/, 'reserve', name);
  for (const name of ['a..b', 'x.lock']) ben.stops(/is no branch name/, 'reserve', name);
  ben.stops(/reserve takes one name/, 'reserve', '../x');
  ben.stops(/reserve takes one name/, 'reserve');
  ben.r.ok('set', '--claims', 'none');
  ben.stops(/nothing is claimed before the remote is named: xf set --claims <remote>/, 'reserve', 'migration-0044');
});

test('a ticket whose issue is closed is not started, and one at work here goes on', () => {
  for (const allow of ['commit', 'commit,tracker-write']) {
    const { r, does, stops, hub, writes, ticket, branches } = shop({ allow });
    hub((h, issue) => { issue.state = 'CLOSED'; });
    stops(/#12 is closed on GitHub, so T-1 may be done already.*If it was closed by mistake, reopen it there/, 'start', 'T-1');
    assert.deepEqual([ticket().status, writes(), branches().includes(BRANCH)], ['todo', [], false]);
    hub((h, issue) => { issue.state = 'OPEN'; });
    does('start', 'T-1');
    hub((h, issue) => { issue.state = 'CLOSED'; });
    assert.doesNotMatch(does('start', 'T-1'), /closed/, 'a second run');
    git(r.dir, 'worktree', 'remove', path.join(r.dir, '.xtremeflow/worktrees/demo-T-1'));
    finish(r, 'T-1');
    r.ok('ticket', 'reopen', 'T-1', '--note', 'broken');
    assert.match(does('start', 'T-1', '--branch', 'again'), /warning: #12 is closed on GitHub.*reopen it there/);
    assert.equal(ticket().branch, 'again');
  }
});

// On trunk, with a colleague's work merged on the remote after the last pull here.
const behind = () => {
  const s = side(shared(), 'ana', { model: 'trunk' });
  s.r.ok('set', '--claims', 'none');
  git(s.r.dir, 'checkout', '-q', '--detach');
  const land = () => git(s.r.dir, 'push', '-q', 'origin', 'HEAD:main');
  return { ...s, land };
};

test('on trunk, start names what the local base lacks, and refuses a ticket that depends on others', () => {
  const { r, does, stops, commit, land } = behind();
  accept(r, 'T-1');
  commit(r.dir, 'merged.txt', 'by a colleague');
  land();
  git(r.dir, 'checkout', '-q', 'main');
  stops(/main here lacks commits that origin\/main has, so the work of T-1, which T-2 depends on, may be missing: start it with --base origin\/main/, 'start', 'T-2');
  assert.doesNotMatch(does('start', 'T-2', '--base', 'origin/main'), /warning/);
  r.ok('ticket', 'add', 'T-4', '--title', 'Docs', '--files', 'docs/**', '+', 'ticket', 'add', 'T-5', '--title', 'More', '--files', 'more/**');
  assert.match(does('start', 'T-4'), /warning: main here lacks commits that origin\/main has, and T-4 starts without them\. To have them: xf-ticket start T-4 --base origin\/main/);
  git(r.dir, 'merge', '-q', 'origin/main');
  r.ok('ticket', 'set', 'T-4', 'blocked');
  assert.doesNotMatch(does('start', 'T-5'), /warning/);
});

test('on trunk, where the local base and the remote have each commits of their own, start sends nobody to the remote one', () => {
  const { r, stops, does, commit, land } = behind();
  commit(r.dir, 'merged.txt', 'by a colleague');
  land();
  git(r.dir, 'checkout', '-q', 'main');
  commit(r.dir, 'unpushed.txt', 'T-1, only here');
  accept(r, 'T-1');
  const both = /main here lacks commits that origin\/main has, and has commits that are not there.*bring the two together first, in a checkout of main: git merge origin\/main/;
  assert.doesNotMatch(stops(both, 'start', 'T-2'), /--base/);
  r.ok('ticket', 'add', 'T-4', '--title', 'Docs', '--files', 'docs/**');
  const said = does('start', 'T-4');
  assert.match(said, both);
  assert.doesNotMatch(said, /--base/);
  git(r.dir, 'merge', '-q', 'origin/main');
  assert.doesNotMatch(does('start', 'T-2'), /warning/);
});

test('on trunk, finish after a squash merge names the base that has it, not a local one that is behind', () => {
  const { r, dir, does, stops, built, commit, land, check } = behind();
  built({ merge: false, checks: false });
  commit(r.dir, 'merged.txt', 'by a colleague');
  git(r.dir, 'merge', '-q', '--squash', BRANCH);
  git(r.dir, 'commit', '-qm', 'T-1');
  land();
  check();
  stops(/After a squash merge .*: merge origin\/main into xf\/demo\/T-1, also now/, 'finish', 'T-1');
  git(dir, 'merge', '-q', 'origin/main');
  does('finish', 'T-1');
});

const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

test('sync lists the questions that wait for this side, by ticket and number only', () => {
  const { r, does, stops, hub, writes } = shop();
  r.ok('ticket', 'edit', 'T-2', '--ref', '#13', '+', 'ticket', 'edit', 'T-3', '--ref', '#14', '+', 'ticket', 'add', 'T-4', '--title', 'Docs', '--ref', '#15');
  const issue = (assignees, ...labels) => ({ assignees, labels, comments: [], prs: [] });
  hub(({ issues }) => Object.assign(issues, { 12: issue(['me'], 'needs-reply'), 13: issue(['sam-dev'], 'needs-reply'), 14: issue([], 'needs-reply'), 15: issue(['me']), 99: issue(['me'], 'needs-reply') }));
  assert.deepEqual(does('sync').split('\n').filter((line) => /reply/.test(line)), ['needs-reply: T-1 (#12)', 'needs-reply: T-3 (#14)']);
  // An issue that cannot be read hides neither the questions nor the other tickets.
  r.ok('ticket', 'edit', 'T-4', '--ref', '#404');
  assert.match(stops(/T-4 \(#404\): gh issue view 404/, 'sync'), /needs-reply: T-3 \(#14\)/);
  hub((h) => { h.refuses = 'issue list'; });
  assert.match(stops(/not read, so a question or a claim may be missing above:\ngh issue list/, 'sync'), /The others were read, and nothing was changed/);
  assert.deepEqual(writes(), []);
});

test('sync names a claim without a sign of life for three days, and releases nothing', () => {
  const s = side(shared(), 'me');
  const { r, does, stops, hub, writes, claimed } = s;
  r.ok('ticket', 'edit', 'T-2', '--ref', '#13');
  hub((h) => { h.issues[13] = { assignees: [], labels: [], comments: [], prs: [] }; });
  const put = (at, message = 'claim by sam-dev\n\nx') => {
    const made = spawnSync('git', ['commit-tree', git(r.dir, 'rev-parse', 'HEAD^{tree}'), '-m', message], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at } }).stdout.trim();
    for (const name of ['issue-12', 'issue-77', 'migration-1']) git(r.dir, 'push', '-qf', 'origin', `${made}:refs/heads/claim/${name}`);
    return made;
  };
  const quiet = /no sign of life for 3 days: claim\/issue-12, T-1 \(#12\), taken by sam-dev since [\dT:.-]+Z\. Looked at: comments on the issue, the claim, and commits on pull requests that close it\. A person asks the holder/;
  put(daysAgo(2));
  assert.doesNotMatch(does('sync'), /sign of life/);
  const old = put(daysAgo(4));
  const said = does('sync');
  assert.match(said, quiet);
  assert.doesNotMatch(said, /issue-77|migration|T-2/);
  for (const [alive, change] of [
    [true, (h, issue) => { issue.comments = [{ createdAt: daysAgo(1), body: 'x' }]; }],
    [false, (h, issue) => { issue.comments = [{ createdAt: daysAgo(5), body: 'x' }]; issue.prs = [40]; h.prs[40] = { commits: [{ committedDate: daysAgo(6) }] }; }],
    [true, (h) => { h.prs[40].commits.push({ committedDate: daysAgo(1) }); }],
  ]) {
    hub(change);
    assert[alive ? 'doesNotMatch' : 'match'](does('sync'), quiet);
  }
  hub((h) => { h.refuses = 'pr view'; });
  stops(/T-1 \(#12\): gh pr view 40/, 'sync');
  assert.equal(claimed(), old);
  assert.deepEqual(writes(), []);
  git(r.dir, 'remote', 'set-url', 'origin', path.join(r.dir, 'gone'));
  stops(/a claim may be missing above:\nthe claims on origin cannot be read/, 'sync');
});
