// xf-ticket finish on a real repository, with a GitHub that is a file: what it accepts, what it deletes, and
// what a second run does after the first one stopped halfway.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { approve, BRANCH, git, NODE, noLinks, patch, shop, WORK } from './helpers.mjs';

test('finish accepts nothing that was not merged, saved and checked where it was merged', () => {
  const { r, dir, does, stops, commit, ticket, writes, check, branches } = shop();
  does('start', 'T-1');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  approve(r, 'T-1');
  check();
  const no = (why, ...more) => {
    stops(why, 'finish', 'T-1', ...more);
    assert.equal(ticket().status, 'in-review');
  };
  no(/has no commit of its own since T-1 started/);
  commit(r.dir, 'theirs.txt', 'merged into the branch');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'up to date', WORK);
  no(/has no commit of its own since T-1 started/);
  commit(dir, 'api.txt', 'api');
  no(/xf\/demo\/T-1 is not merged here/);
  git(r.dir, 'merge', '-q', '--no-ff', '-m', 'T-1', BRANCH);
  no(/the latest run of "unit" was not on the files that are committed here/);
  check();
  check('lint');
  commit(r.dir, 'more.txt', 'after the checks');
  check();
  no(/the latest run of "lint" was not on/);
  fs.writeFileSync(path.join(r.dir, 'new.txt'), '');
  check('lint');
  no(/there are uncommitted changes here/);
  fs.rmSync(path.join(r.dir, 'new.txt'));
  no(/the latest run of "lint" was not on/);
  check('lint');
  fs.writeFileSync(path.join(dir, 'unsaved.txt'), '');
  no(/holds uncommitted changes of T-1/);
  fs.rmSync(path.join(dir, 'unsaved.txt'));
  const other = shop();
  const out = other.run(['finish', 'T-1', '--dir', r.dir]);
  assert.match(out.stderr, /this folder belongs to another repository/);
  no(/--evidence takes a markdown file/, '--evidence', 'x.txt');
  no(/cannot read the evidence/, '--evidence', 'x.md');
  git(r.dir, 'checkout', '-q', 'main');
  no(/run this where xf\/demo\/integration is checked out/);
  git(r.dir, 'checkout', '-q', WORK);
  patch(r, (s) => { s.tickets[0].branch = 'main'; });
  no(/a branch that the initiative lands on/);
  patch(r, (s) => { s.tickets[0].branch = 'gone'; });
  no(/there is no branch gone here\. .* accept it by hand after its checks: xf ticket set T-1 accepted/);
  patch(r, (s) => { s.tickets[0].branch = '--all'; });
  no(/is no branch name/);
  const { notes } = ticket();
  patch(r, (s) => Object.assign(s.tickets[0], { branch: BRANCH, notes: [] }));
  no(/the state does not say where xf\/demo\/T-1 began: xf ticket edit T-1 --note "base /);
  patch(r, (s) => { s.tickets[0].notes = notes; });
  assert.ok(fs.existsSync(dir) && branches().includes(BRANCH));
  assert.ok(writes().every((line) => !line.startsWith('issue comment')));
  does('finish', 'T-1');
});

test('finish asks xf whether the ticket is proven, and stops where xf refuses', () => {
  const { r, dir, stops, built, ticket, hub } = shop();
  built();
  r.ok('review', 'T-1', 'changes', '--by', 'someone', '--note', 'n');
  const no = (why) => {
    stops(why, 'finish', 'T-1');
    assert.deepEqual([ticket().status, fs.existsSync(dir), hub().issues[12].comments], ['in-review', true, []]);
  };
  no(/T-1 cannot be accepted: someone asked for changes\ndone: nothing\nleft: accepted; evidence comment on #12; worktree .* and branch xf\/demo\/T-1 removed\n/);
  r.ok('review', 'T-1', 'approve', '--by', 'someone', '--note', 'n', '+', 'ticket', 'edit', 'T-1', '--risk', 'high');
  no(/high risk needs a passing verdict from xf-qa, xf-security/);
  r.ok('gate', 'open', 'security', '--question', 'Leave them out?', '--blocks', 'T-1');
  no(/held by open gate G-02/);
});

test('finish posts the evidence once, wherever the last run stopped, and cleans up', () => {
  const { r, dir, does, stops, built, hub, ticket, branches, writes } = shop();
  built();
  hub((h) => { h.cuts = 'issue comment'; });
  stops(/HTTP 503.*\ndone: accepted\nleft: evidence comment on #12; worktree/, 'finish', 'T-1');
  assert.deepEqual([ticket().status, fs.existsSync(dir)], ['accepted', true]);
  hub((h, issue) => {
    h.cuts = null;
    issue.comments.push({ ...issue.comments[0], viewerDidAuthor: false, url: 'https://evil.test/x' });
    issue.comments.reverse();
  });
  patch(r, (s) => { s.gates.push({ ...s.gates[0], id: 'G-09', kind: 'scope', status: 'open', blocks: ['T-1'] }); });
  stops(/T-1 is held by open gate G-09/, 'finish', 'T-1');
  assert.ok(fs.existsSync(dir));
  patch(r, (s) => { s.gates.pop(); });
  // Saved nowhere: this looks before its first step, whatever git is set to show.
  git(r.dir, 'config', 'status.showUntrackedFiles', 'no');
  fs.writeFileSync(path.join(dir, 'unsaved.txt'), 'x');
  stops(/^xf-ticket: .* holds uncommitted changes of T-1: /, 'finish', 'T-1', '--discard-ignored');
  assert.ok(fs.existsSync(path.join(dir, 'unsaved.txt')) && branches().includes(BRANCH));
  assert.ok(!ticket().evidence.some((e) => e.kind === 'link'));
  fs.rmSync(path.join(dir, 'unsaved.txt'));
  assert.match(does('finish', 'T-1'), /T-1 is finished\. #12 is not closed by this/);
  assert.deepEqual([fs.existsSync(dir), branches()], [false, ['main', WORK]]);
  does('finish', 'T-1');
  assert.equal(writes().filter((line) => line === 'issue comment 12 -R acme/shop -F -').length, 1);
  assert.ok(writes().every((line) => !/close|--force/.test(line)));
  const { body, url } = hub().issues[12].comments.find((comment) => comment.viewerDidAuthor);
  assert.match(body, /^<!-- xtremeflow -->\n<!-- xf-ticket demo T-1 .*-->\n[^]*\| unit \|/);
  assert.deepEqual(ticket().evidence.filter((e) => e.kind === 'link').map((e) => [e.label, e.url]), [['ticket comment', url]]);
});

test('finish takes only the steps that the mandate covers', () => {
  const { r, dir, does, built, hub, ticket, branches } = shop();
  built();
  patch(r, (s) => { s.mandate.allows = ['tracker-write']; });
  fs.writeFileSync(path.join(r.dir, '..', `${path.basename(r.dir)}.md`), 'All criteria hold.');
  const evidence = ['--evidence', `../${path.basename(r.dir)}.md`];
  assert.match(does('finish', 'T-1', ...evidence), /skipped, removing the worktree and the branch xf\/demo\/T-1: the mandate does not allow commit/);
  assert.match(hub().issues[12].comments[0].body, /^<!-- xtremeflow -->\n<!--.*-->\nAll criteria hold\.\n$/);
  assert.deepEqual([ticket().status, fs.existsSync(dir), branches().includes(BRANCH)], ['accepted', true, true]);
  // Accepted again after new work, it is new evidence.
  r.ok('ticket', 'reopen', 'T-1', '--note', 'wrong', '--branch', BRANCH, '+', 'ticket', 'set', 'T-1', 'in-review');
  approve(r, 'T-1');
  r.run('--ticket', 'T-1', '--label', 'unit', '--', NODE, '-e', '0');
  patch(r, (s) => { s.mandate.allows = ['commit']; });
  assert.match(does('finish', 'T-1'), /skipped, the evidence comment on #12: the mandate does not allow tracker-write/);
  assert.deepEqual([hub().issues[12].comments.length, fs.existsSync(dir)], [1, false]);
  patch(r, (s) => { s.mandate.allows = ['tracker-write']; });
  does('finish', 'T-1');
  assert.equal(hub().issues[12].comments.length, 2);
});

test('a squash merge is accepted only when it left the files of the branch, and the branch stays', () => {
  const { r, dir, does, stops, built, commit, check, ticket, branches } = shop({ model: 'trunk' });
  built({ merge: false, checks: false });
  commit(r.dir, 'other.txt', 'someone else');
  const squash = () => {
    git(r.dir, 'merge', '-q', '--squash', BRANCH);
    git(r.dir, 'commit', '-qm', 'T-1 (#1)');
    check();
  };
  squash();
  stops(/not merged here\. After a squash merge the files here must be exactly those/, 'finish', 'T-1');
  assert.equal(ticket().status, 'in-review');
  git(r.dir, 'reset', '-q', '--hard', 'HEAD~2');
  squash();
  assert.match(does('finish', 'T-1'), /xf\/demo\/T-1 stays: git does not count it as merged here/);
  assert.deepEqual([ticket().status, fs.existsSync(dir), branches().includes(BRANCH)], ['accepted', false, true]);
});

test('on the single model a ticket starts and ends on the work branch', () => {
  const { r, does, stops, commit, check, ticket, branches } = shop({ model: 'single' });
  stops(/have no place/, 'start', 'T-1', '--branch', 'x');
  const base = git(r.dir, 'rev-parse', 'HEAD');
  assert.match(does('start', 'T-1'), new RegExp(`branch: ${WORK}\nbase: ${base}\n`));
  r.ok('ticket', 'set', 'T-1', 'in-review');
  approve(r, 'T-1');
  check();
  stops(/has no commit of its own/, 'finish', 'T-1');
  commit(r.dir, 'api.txt', 'api');
  // After a block it goes on from where it began.
  r.ok('ticket', 'set', 'T-1', 'blocked', '--note', 'why', '+', 'ticket', 'set', 'T-1', 'todo');
  assert.match(does('start', 'T-1'), new RegExp(`base: ${base}\n`));
  r.ok('ticket', 'set', 'T-1', 'in-review');
  approve(r, 'T-1');
  check();
  does('finish', 'T-1');
  assert.deepEqual([ticket().status, branches()], ['accepted', ['main', WORK]]);
});

test('finish names the ignored files that would go with the worktree, and deletes them only when it is told to', () => {
  const { r, dir, does, stops, commit, built, ticket, writes, branches, hub } = shop();
  fs.mkdirSync(path.join(r.dir, '.envs'));
  commit(r.dir, '.envs/a.txt', 'a');
  commit(r.dir, '.gitignore', '.env*\n.xtremeflow/\n');
  built();
  git(r.dir, 'config', 'status.showUntrackedFiles', 'no');
  for (let i = 10; i < 32; i += 1) fs.writeFileSync(path.join(dir, `.env${i}`), 'the only copy');
  const said = stops(/deleted for good with it:\n\.env10\n[^]*\.env29\nand 2 more\n.*--discard-ignored\n$/, 'finish', 'T-1');
  assert.doesNotMatch(said, /\.env30/);
  assert.deepEqual([ticket().status, fs.existsSync(path.join(dir, '.env10')), writes().some((line) => /comment/.test(line))], ['in-review', true, false]);
  // Also a ticket that is accepted already.
  r.ok('ticket', 'set', 'T-1', 'accepted');
  stops(/and 2 more/, 'finish', 'T-1');
  // Of these, status shows no change.
  git(dir, 'update-index', '--assume-unchanged', 'api.txt');
  git(dir, 'update-index', '--skip-worktree', 'readme.txt');
  fs.writeFileSync(path.join(dir, 'api.txt'), 'only here');
  stops(/with it:\napi\.txt \(git was told not to look at it\)\nreadme\.txt \(git was .*\n\.env10\n[^]*and 4 more/, 'finish', 'T-1');
  fs.rmSync(path.join(dir, 'readme.txt'));
  stops(/look at it\)\n\.env10\n[^]*and 3 more/, 'finish', 'T-1');
  // A file is where the folder of an unseen file was.
  git(dir, 'update-index', '--skip-worktree', '.envs/a.txt');
  fs.rmSync(path.join(dir, '.envs'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.envs'), 'a file now');
  stops(/^(?![^]*\.envs\/)[^]*look at it\)\n\.env10\n[^]*and 4 more/, 'finish', 'T-1');
  // Written while finish is at work, after its first look.
  hub((h) => { h.writes = { at: 'issue comment', file: path.join(dir, 'late.txt') }; });
  stops(/holds uncommitted changes of T-1.*\ndone: evidence comment on #12\n/, 'finish', 'T-1', '--discard-ignored');
  fs.rmSync(path.join(dir, 'late.txt'));
  does('finish', 'T-1', '--discard-ignored');
  assert.deepEqual([fs.existsSync(dir), branches()], [false, ['main', WORK]]);
});

test('finish leaves the branch and worktree of work that is not merged here, although the ticket is accepted', () => {
  const { r, dir, does, built, branches } = shop();
  built({ merge: false });
  r.ok('ticket', 'set', 'T-1', 'accepted');
  const said = does('finish', 'T-1');
  assert.match(said, /xf\/demo\/T-1 stays: it holds work that is not merged here/);
  assert.doesNotMatch(said, /deletes it|removes it/);
  assert.ok(fs.existsSync(dir) && branches().includes(BRANCH));
});

test('finish leaves a worktree that is off its branch, and one that git keeps, and ends', () => {
  const one = shop();
  one.built();
  git(one.dir, 'checkout', '-q', '--detach');
  one.commit(one.dir, 'later.txt', 'only here');
  assert.match(one.does('finish', 'T-1'), /xf\/demo\/T-1 stays: its worktree .* is not on it now/);
  assert.ok(fs.existsSync(path.join(one.dir, 'later.txt')) && one.branches().includes(BRANCH));
  // The state knows the worktree also in another place.
  const other = shop();
  const elsewhere = path.join(path.dirname(one.dir), 'elsewhere');
  other.does('start', 'T-1', '--worktree', elsewhere);
  other.commit(elsewhere, 'api.txt', 'api');
  other.r.ok('ticket', 'set', 'T-1', 'in-review');
  approve(other.r, 'T-1');
  git(other.r.dir, 'merge', '-q', '--no-ff', '-m', 'T-1', BRANCH);
  other.check();
  git(elsewhere, 'checkout', '-q', '--detach');
  assert.match(other.does('finish', 'T-1'), /stays: its worktree .*elsewhere is not on it now/);
  git(elsewhere, 'checkout', '-q', BRANCH);
  // Merged here, but not in the branch that it follows. It follows that one as long as it stays.
  git(other.r.dir, 'branch', '-q', '-u', 'main', BRANCH);
  git(other.r.dir, 'worktree', 'lock', elsewhere);
  assert.match(other.does('finish', 'T-1'), /elsewhere stays, and a person removes it: git worktree: .*locked/);
  assert.equal(git(other.r.dir, 'rev-parse', '--abbrev-ref', `${BRANCH}@{upstream}`), 'main');
  git(other.r.dir, 'worktree', 'unlock', elsewhere);
  other.does('finish', 'T-1');
  assert.deepEqual([fs.existsSync(elsewhere), other.branches()], [false, ['main', WORK]]);
});

test('finish refuses while a file of the ticket is here as it was before it, also one of another ticket that its branch took over', () => {
  const { r, dir, does, stops, commit, check, ticket } = shop();
  does('start', 'T-1');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'nothing');
  git(r.dir, 'merge', '-q', '--no-ff', '-m', 'nothing', BRANCH);
  stops(/xf\/demo\/T-1 changes no file\. /, 'finish', 'T-1');
  commit(dir, 'api.txt', 'api');
  commit(r.dir, 'other.txt', 'of another ticket');
  git(dir, 'merge', '-q', '--no-edit', WORK);
  git(r.dir, 'revert', '--no-edit', 'HEAD');
  r.ok('ticket', 'set', 'T-1', 'in-review');
  approve(r, 'T-1');
  git(r.dir, 'merge', '-q', '--no-ff', '-m', 'T-1', BRANCH);
  git(r.dir, 'revert', '--no-edit', '-m', '1', 'HEAD');
  check();
  stops(/Here as they were before it: api\.txt, other\.txt\. .* accept it by hand/, 'finish', 'T-1');
  git(r.dir, 'reset', '-q', '--hard', 'HEAD~1');
  check();
  stops(/Here as they were before it: other\.txt\. .* accept it by hand/, 'finish', 'T-1');
  assert.equal(ticket().status, 'in-review');
  r.ok('ticket', 'set', 'T-1', 'accepted');
  does('finish', 'T-1');
  assert.deepEqual([fs.existsSync(dir), fs.existsSync(path.join(r.dir, 'other.txt'))], [false, false]);
});

test('a merge that was taken back is found although the same file had changed here before it', () => {
  const submit = ({ r, check }) => {
    r.ok('ticket', 'set', 'T-1', 'in-review');
    approve(r, 'T-1');
    git(r.dir, 'merge', '-q', '--no-ff', '-m', 'T-1', BRANCH);
    check();
  };
  const refused = ({ r, stops, check, ticket }, file) => {
    git(r.dir, 'revert', '--no-edit', '-m', '1', 'HEAD');
    check();
    stops(new RegExp(`Here as they were before it: ${file}\\. .* accept it by hand`), 'finish', 'T-1');
    assert.equal(ticket().status, 'in-review');
  };
  // By another ticket, whose change the branch took over.
  const one = shop();
  one.does('start', 'T-1');
  one.commit(one.r.dir, 'readme.txt', 'of another ticket');
  git(one.dir, 'merge', '-q', WORK);
  one.commit(one.dir, 'readme.txt', 'of T-1');
  submit(one);
  refused(one, 'readme.txt');
  // By the ticket's own first merge, which the branch took over before the fix, or did not.
  for (const takes of [true, false]) {
    const two = shop();
    two.built();
    two.r.ok('ticket', 'set', 'T-1', 'in-progress', '--note', 'red after the merge');
    if (takes) git(two.dir, 'merge', '-q', WORK);
    two.commit(two.dir, 'api.txt', 'fixed');
    submit(two);
    refused(two, 'api.txt');
  }
});

test('a run counts for the commit it names, not for a tag of that name', () => {
  const { r, stops, built, commit, ticket } = shop();
  built();
  commit(r.dir, 'more.txt', 'after the checks');
  git(r.dir, 'tag', ticket().evidence.findLast((e) => e.kind === 'run').sha);
  stops(/the latest run of "unit" was not on/, 'finish', 'T-1');
});

test('the settings of a repository hide no change and start no program', () => {
  const { r, run, stops, built, commit } = shop();
  const lib = path.join(r.dir, 'lib');
  fs.mkdirSync(lib);
  git(lib, 'init', '-q');
  commit(lib, 'a.txt', 'a');
  commit(r.dir, 'b.txt', 'b');
  const log = path.join(r.dir, '.git', 'monitored');
  const monitor = path.join(r.dir, '.git', 'monitor');
  fs.writeFileSync(monitor, `#!/bin/sh\necho x >> '${log.replaceAll('\\', '/')}'\n`, { mode: 0o755 });
  built();
  git(r.dir, 'config', 'diff.ignoreSubmodules', 'all');
  commit(lib, 'c.txt', 'c');
  stops(/there are uncommitted changes here/, 'finish', 'T-1');
  git(lib, 'reset', '-q', '--hard', 'HEAD~1');
  git(r.dir, 'config', 'core.fsmonitor', monitor.replaceAll('\\', '/'));
  git(r.dir, 'status');
  assert.ok(fs.existsSync(log), 'git itself starts it');
  fs.rmSync(log);
  git(r.dir, 'config', 'diff.relative', 'true');
  const sub = path.join(r.dir, 'sub');
  fs.mkdirSync(sub);
  const out = run(['finish', 'T-1'], sub);
  assert.equal(out.status, 0, out.stderr);
  assert.ok(!fs.existsSync(log));
});

test('the comment calls nobody, has a limit, and is recorded only by a link of GitHub', () => {
  const { r, does, stops, built, hub, ticket } = shop();
  assert.match(does('help'), /An @name in the file notifies that person/);
  built();
  // In two notes: a command line on Windows holds about 32,000 characters.
  for (const by of ['someone', 'another']) r.ok('review', 'T-1', 'approve', '--by', by, '--note', `ask @alice ${'x'.repeat(30_500)}`);
  hub((h) => { h.site = 'javascript:x'; });
  stops(/gh gave no link to the comment/, 'finish', 'T-1');
  assert.ok(!ticket().evidence.some((e) => e.kind === 'link'));
  const { body } = hub().issues[12].comments[0];
  assert.match(body, /\nOnly the first 60000 of 6\d{4} characters\. All of it: `xf evidence show --ticket T-1`/);
  assert.match(body, /ask @ alice/);
  assert.ok(body.length < 61_000);
});

test('no symbolic link leads out: not as evidence, not as the folder of the worktrees', { skip: noLinks }, () => {
  const { r, stops, built, does } = shop();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'xf-out-'));
  fs.symlinkSync(out, path.join(r.dir, '.xtremeflow', 'worktrees'));
  stops(/symbolic link|link/, 'start', 'T-1');
  assert.deepEqual(fs.readdirSync(out), []);
  fs.rmSync(path.join(r.dir, '.xtremeflow', 'worktrees'));
  built();
  fs.writeFileSync(path.join(out, 'secret'), 'secret');
  fs.symlinkSync(path.join(out, 'secret'), path.join(out, 'T-1.md'));
  stops(/--evidence takes a file, not a link/, 'finish', 'T-1', '--evidence', path.join(out, 'T-1.md'));
  does('finish', 'T-1');
});
