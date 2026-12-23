# Craft: the bar for code

The standard: code that this team's best maintainer would merge without a comment. It does what the criteria ask, in the fewest lines and concepts that stay clear, in the idiom of the code around it.

## Before you write

1. Read the neighbours: the files you will touch, their callers, their tests. Note the conventions for naming, errors, layout and tests.
2. Search for what already exists: a helper, a pattern, a dependency already installed, a standard-library call.
3. Decide the smallest change that meets every criterion. If it needs a new dependency, a new pattern or a changed contract that the ticket does not name, stop and report it: that is the orchestrator's call.

## The rules

- **Smallest diff.** Every line is there because a criterion needs it. Fewer lines, fewer concepts, fewer files.
- **Reuse before writing.** The codebase's helper, then the standard library, then the framework's way, then new code.
- **The codebase's idiom over your own.** Match its naming, error handling, structure and test style. Run its formatter.
- **Today's problem only.** A parameter, an option, an interface or an abstraction arrives with its second caller, not before.
- **Validate at the boundary, trust inside.** Check external input once where it enters. Internal code relies on its invariants.
- **Handle an error where something can be done about it.** Everywhere else, let it propagate with its cause intact.
- **Names say what, comments say why.** A comment earns its place by recording a constraint, a trade-off or a workaround the code cannot show.
- **Replace, then delete.** When new code supersedes old code, the old code goes in the same change.
- **Tests prove behaviour** through public interfaces, one reason to fail each. A bug fix starts with the test that fails.
- **Commits are small and say why**, in the repository's convention.

Shorter is better until it is harder to read. This is not code golf.

## Slop

Slop is what a careful reviewer cuts on sight: text that costs the reader attention and buys nothing. Reviewers report it. Authors remove it before anyone sees it.

**In code**

| Slop | Instead |
|---|---|
| A comment that restates the code, narrates the change, or marks a section | Delete it |
| A check for a state that cannot occur: a null test on a non-null value, a `try` around code that cannot throw, a fallback that hides a failure | Delete it, and let a real violation fail loudly |
| An abstraction with one use: an interface with one implementation, a factory for one type, an option nobody sets | Inline it |
| A wrapper that only forwards a call | Call the target |
| A reimplementation of something the codebase or the standard library has | Use the original |
| Leftovers: debug output, commented-out code, unused imports, variables and parameters, a TODO with no ticket | Delete them |
| An escape hatch without a reason: an `any`, a cast, a non-null assertion, a suppressed lint or type error | Fix the type, or keep it with one line of why |
| A new pattern for a job the codebase already does another way | Follow the existing way |
| Ceremony: a variable used once, `if (x) return true; else return false`, a manual loop where the idiom is one clear line | The direct form |
| A compatibility shim or feature flag nobody asked for | Delete it |
| An error message that says nothing | Say what failed and with which input |

**In tests**

| Slop | Instead |
|---|---|
| A test that asserts a mock was called | Assert the behaviour the caller sees |
| A test that mirrors the implementation line by line | Test the outcome through the public interface |
| A test that cannot fail, or a snapshot of a large object nobody reads | An assertion on the values that matter |
| An exact list that a later ticket will add to: every table, every route | Assert the rule each entry must obey |
| Near-identical tests | One table of cases |
| A sleep, a shared mutable fixture, a dependency on test order | Wait on a condition, build fresh state |

**In prose**: commit messages, pull requests, ticket comments, docs

| Slop | Instead |
|---|---|
| Praise for the change: robust, seamless, comprehensive | What changed |
| A line-by-line retelling of the diff | Why it changed, and what to look at |
| A claim without evidence: fully tested, production-ready | The command and its result |
| Filler openings and closings, decorative emoji, hedging | Plain sentences, then stop |

## The simplify pass

After the code works and its checks pass:

1. Reread the whole diff, top to bottom, as its reviewer.
2. For each hunk, name the criterion that needs it. No criterion: delete the hunk.
3. For each new function, type and file, ask whether existing code or a standard call does the job, and whether a layer can go.
4. Remove everything on the slop tables.
5. Rerun the checks.

Done when no line can be removed without failing a criterion or a check.
