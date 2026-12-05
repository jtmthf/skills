# Find implicit state machines

An implicit machine is behavior whose current phase, and the events allowed in
it, are spread across separate values instead of one explicit state:
`isLoading` + `error` + `data`, a `status` string next to a `retrying` flag, a
`timer` handle that's `null` when idle. The test is whether an event's correct
outcome depends on a persistent phase or combination of values. A single
boolean can qualify; a pile of unrelated flags is not automatically one machine.

The value of finding them is the combinations nobody wrote down: nothing stops
`isLoading` and `error` from both being set, so somewhere a code path does it.

## Contents

- [Bound the search](#bound-the-search)
- [Signals](#signals)
- [Trace each candidate](#trace-each-candidate)
- [Rank](#rank)
- [Model each candidate](#model-each-candidate)
- [Kinds of state bug](#kinds-of-state-bug)
- [Report](#report)
- [Review a change](#review-a-change)

## Bound the search

1. Name the scope: repository, package, feature, or files. Exclude generated
   and vendored code.
2. **Inventory before reading deeply.** List the areas in scope (packages,
   features, providers, services) with rough file counts. This list is the
   coverage record; the report states which areas were swept, which were only
   keyword-searched, and which weren't opened.
3. Sweep area by area. Search for the signals below, open each file with hits,
   and record candidates before moving on, so the first dense area doesn't use
   up the budget. Sibling implementations (one class per provider or platform)
   each carry their own copy of a lifecycle: inspect each one.
4. When the host can delegate and the user asked for a broad sweep, give each
   area to a subagent with these instructions and merge the results.

The candidate count follows from the code. A large app has dozens. Don't stop
at a round number.

## Signals

- Status enums and string literals compared in more than one place, especially
  in presentation code (labels, CSS classes, badges) apart from the code that
  owns the phase.
- Two or more booleans written by the same handlers (`isLoading`, `isSaving`,
  `hasError`, `isOpen`).
- Nullable handles where absence means a phase: a task, timer, controller,
  socket, lease, or promise that is `null` when idle.
- Sentinels that separate "not looked up" from "looked up, absent":
  `undefined` vs `null`, `-1`, empty string, `Option<Option<T>>`.
- Generation, epoch, or request-id counters compared after an `await`, and the
  places that should compare them but don't.
- Sets or maps of ids named for a phase (`pending`, `inFlight`, `deleting`).
- Disposal flags (`disposed`, `closing`, `cancelled`, `unmounted`) and every
  path that must check them.
- Error handlers that only log, return a default, or hold a TODO after a state
  write; error branches that differ between siblings.
- Paired operations (`acquire`/`release`, `subscribe`/`unsubscribe`,
  `inc`/`dec`) whose two halves sit on different paths.
- A phase that one module derives and another rebuilds from raw flags or
  timestamps; the two can disagree.

A keyword hit is a candidate, not a machine, and a plausible diagram is not a
bug.

## Trace each candidate

For each candidate record:

- the state-bearing values and who owns them (with `path:line`);
- the initial condition;
- the events: user actions, responses, timers, callbacks, and their failures;
- guards, effects, terminal states, and recovery paths;
- one normal path and one failure or cancellation path, traced through source.

Follow writes and reads across files. When a dependency decides a transition
(a library's retry policy, a framework's unmount order), read its source;
fetch the public source into a scratch folder if it isn't local, and note its
version.

Split concerns that change independently into parallel regions or separate
machines, rather than multiplying unrelated booleans into states that don't
exist.

Run the parity checks that catch most bugs:

- every exit of a handler that sets a busy flag: early returns, `catch`,
  `finally`, thrown errors, cancellation;
- every sibling writer of the same value;
- every `await` or callback between reading a phase and acting on it, and what
  else can run in that gap (a second click, an unmount, a retry, another tab).

## Rank

Merge rows first: values in one owner that track the same entity (flags set by
the same methods, a start flag and its matching stop flag, several maps keyed
by one id) are one candidate, and the bug to look for is an entity in two of
them at once. A merged row lists every value it absorbed.

Score each candidate from what the source shows (put the numbers in
`risk.scores`, 0-3 each):

1. **phases**: how many values fold into one lifecycle, and how many of their
   combinations are meaningless.
2. **reach**: how many modules read or write them. A session, connection,
   persistence, or request coordinator outranks a leaf component.
3. **async**: awaits, timers, retries, or callbacks between reading the phase and
   acting on it; error paths that leave the phase set. An error path that leaves
   partial state ranks above another happy-path await.
4. **consequence**: lost data, a duplicated charge or write, a leaked process,
   or work credited to the wrong owner outranks a stale label.

Set `risk.level` from the scores (high, medium, low). A specific traced failure
raises a candidate. The absence of one doesn't lower it: a cluster with many
phases, wide reach, and async exposure ranks high with its conflict stated as a
question. Rank once, over the merged list.

## Model each candidate

Write one machine per candidate in a single bundle (`machines: [...]`), in rank
order. For each one:

- `kind: "implicit"`, `provenance: "estimated-from-source"`.
- `config` with states named in product words; every state and transition
  cites `meta.evidence`.
- `encoding.variables`: the values; `encoding.states`: what each state looks
  like in those values; `encoding.invalid`: combinations no state accounts
  for, each with `reachable` `yes` / `no` / `unknown`.
- `rules` for what the candidate must keep (never spinner with error, every
  attempt settles, one charge per order), stated from the product contract.
- `scenarios` for the normal path and each traced failure path.
- `findings` for possible bugs: a `finding` only with the full numbered
  `path:line` sequence, the acting line, and the consequence, re-traced once;
  otherwise a `question`.

A low-risk candidate still gets a machine (a small one is fine) so it appears
in the ranked rail. When there are too many to model fully, every candidate
still appears with `title`, `source`, `risk`, and a minimal `config`, and the
report says which were modeled in depth.

Check the bundle (`check`), then build one HTML for the whole sweep.

## Kinds of state bug

Check each candidate against these. They're the rule ideas and the review
checklist.

| Kind | Look for | Typical rule |
| --- | --- | --- |
| Stuck state | A busy flag that some exit path never clears | `eventually` idle or done; `no-dead-ends` |
| Impossible combination | Two flags set together that the UI treats as exclusive | `never in('a') && flag` |
| Double effect | A second click or retry while the first is in flight | `never` two attempts in `charging` |
| Lost update | Read, await, write back, overwriting a concurrent write | `never` stale write state |
| Late response | A response arriving after cancel, unmount, or a newer request | `never` applying response in `cancelled` |
| Retry or timer leak | A timer or retry loop that outlives its owner | `leads-to` disposed → no timer |
| Error path skips cleanup | `catch` or early return that skips the reset | `eventually` settles |
| Ordering assumption | One callback assumed to run before another | Model both orders; `never` bad order state |
| Check-then-act | A guard checked before an await and not rechecked after | Model the gap as two steps |
| Missing transition | An event the UI can send that no handler expects in this phase | `no-dead-ends`, or a scenario showing it ignored |

## Report

Lead with coverage when the sweep was partial. Then:

1. A ranked table of every candidate: name, `path:line`, values, risk, and the
   one-line possible conflict. Every row stays, even low ones.
2. For the top candidates: the states and the invalid combinations, the rules
   and their verdicts, and each finding with its steps.
3. The HTML path. One bundle covers the sweep.
4. What wasn't swept, and the offer to continue with named areas.

When the user later asks to fix one, follow [make-explicit.md](make-explicit.md).
Before filing issues, group fixes by shared owner, and ask first.

## Review a change

For a diff, branch, or PR, review only what the change touches:

1. List the state-bearing values the diff writes or reads, exits it adds or
   removes, guards it removes, and work it no longer awaits.
2. For each, find every other writer and reader (search the whole repo, not
   just the diff).
3. Model the affected machine **before** and **after** the change as two model
   files with identical rules, bounds, and payloads, and run
   `statechart.mjs compare before.json after.json`. A rule that the change
   breaks is a candidate finding; re-trace it in the new code before reporting.
4. Report only bugs the change introduces or makes reachable, each with its
   state, event, numbered `path:line` sequence, consequence, and a test sketch.
   Ask before posting review comments; when you do, include
   `statechart.mjs mermaid` output, because the reviewer can't open a local
   HTML file.
