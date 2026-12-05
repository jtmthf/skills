# Checking

`statechart.mjs check` explores every reachable configuration of the machine
(active states plus context) breadth-first, then evaluates each rule over that
graph. The same engine runs inside the generated HTML, so the page and the CLI
always agree.

## Contents

- [Writing rules](#writing-rules)
- [Making the model checkable](#making-the-model-checkable)
- [Concurrency](#concurrency)
- [Reading verdicts](#reading-verdicts)
- [Fairness and loops](#fairness-and-loops)
- [Replaying a counterexample](#replaying-a-counterexample)
- [Check a fix](#check-a-fix)
- [Limits](#limits)

## Writing rules

Write rules from what must be true for the user or the business, not by
restating the code. "The spinner never shows with the error banner" and "every
started payment eventually succeeds or fails" are rules; "after NO_URL we go
to failed" is a description of the implementation and can't catch anything.

Pick the kind by the question:

- Something bad must never happen → `never` (or `always` for the positive form).
- Something must be possible → `reachable`. A `holds` verdict comes with an
  example path, which makes a good scenario.
- Something must eventually happen → `eventually`; in response to a trigger →
  `leads-to` (`when` is the trigger, `then` the response).
- The machine must not get stuck → `no-dead-ends`. Final states are allowed;
  set `"allowFinal": false` to forbid those too, or add `when` to limit the
  rule to some states.
- It must settle → `eventually-always`.
- The start must be right → `initially`.

Give each rule a `description` in plain words. The app shows it above the
expression.

## Making the model checkable

- Every context variable that a rule, guard, or action reads needs a value in
  `config.context` or `rules.init`, and should stay inside a small finite set.
  Clamp counters (`min(tries + 1, 3)`) and say so in `assumptions`.
- Give each guard an expression in `rules.guards`. A guard without one is
  **unresolved**: the checker explores both outcomes. That over-approximates,
  so a broken rule whose path assumes an unresolved guard is a question until
  you confirm the code can produce that value. The output lists the assumption
  on each step and under "path assumes guards".
- Give each action that changes context an assignment in `rules.actions`.
  Actions without one are listed by `validate`; they change nothing.
- Event payloads that matter go in `rules.events.<TYPE>.payloads`, one entry
  per variant.
- A check the code lacks (a cancellation test after an `await`) is not a guard
  in the model. Leave it out; that's the bug you're looking for.

## Concurrency

Most state bugs need two things in flight at once. Wherever the code can run
concurrently (two tabs, two clicks, a retry racing the original request, a
timer racing a response), model each participant as its own parallel region:

```json
"config": { "id": "checkout", "type": "parallel", "context": { "paid": false, "charges": 0 },
  "states": {
    "tabA": { "initial": "idle", "states": {
      "idle": { "on": { "A_PAY": { "target": "paying", "guard": "notPaid" } } },
      "paying": { "on": { "A_OK": { "target": "idle", "actions": ["charge"] } } } } },
    "tabB": { "initial": "idle", "states": {
      "idle": { "on": { "B_PAY": { "target": "paying", "guard": "notPaid" } } },
      "paying": { "on": { "B_OK": { "target": "idle", "actions": ["charge"] } } } } }
  } },
"rules": {
  "guards": { "notPaid": "!paid" },
  "actions": { "charge": { "charges": "min(charges + 1, 2)", "paid": "true" } },
  "rules": [{ "id": "OneCharge", "kind": "never", "when": "charges > 1", "description": "An order is charged at most once." }]
}
```

Each tab checks `paid` when the button is clicked, then charges when the
request returns: a check-then-act gap. The checker finds `A_PAY, B_PAY, A_OK,
B_OK`: both tabs pass the check before either charge lands. Note the clamp
`min(charges + 1, 2)`: without it the counter is unbounded and exploration
never finishes.

Give each attempt of a retry or reconnect its
own region or state, including work that keeps running after a timeout gave
up on it. Shared context is the shared resource (a row, a cache entry, a
counter).

## Reading verdicts

- **holds**: true in every state the checker reached. If exploration was
  complete, that's every state of the model; it says nothing about behavior the
  model leaves out.
- **broken**: a counterexample. Safety rules give the shortest path to the bad
  state. Liveness rules give a path that either stops (no fair event can move
  it) or loops forever; the output marks `(loop starts here)` and the app draws
  the loop dashed.
- **not checked**: exploration hit `maxStates` or the timeout before it could
  decide, or the rule couldn't be evaluated. Shrink domains, then rerun. Never
  report it as holding.

Quote state counts and paths from the output. When the exploration was
truncated, say so with the bound.

## Fairness and loops

By default every event is **weakly fair**: if an event stays possible in every
state of a loop, the loop must eventually take it. That stops a liveness rule
from failing just because the user could keep clicking "pause" forever while
"stop" was always available. It doesn't force an event that's only sometimes
possible, so a loop like "log in → time out → log in" still breaks "login
leads to ready": the success event is never continuously enabled.

- `"fairness": "none"`: any event may be ignored forever. Liveness rules then
  break easily; use it when the environment really can stall.
- `"fairness": { "weak": ["UPLOADED", "FAILED"] }`: only these are fair,
  typically responses the system guarantees (the request settles), not user
  actions.

When a liveness rule breaks with a loop, decide whether the loop is real (an
unbounded retry, a reconnect storm) or an artifact of fairness, and say which.

## Replaying a counterexample

A path is a hypothesis about the application. Turn it into a test that drives
real entry points, one step per event, and asserts what a user or caller can
observe: the button state, the request count, the stored row. A test that sets
the flag itself or calls private helpers proves nothing.

Report the three kinds of evidence separately: the model result, the source
reading, and the application test result. If the replay doesn't reproduce the
bug, question the model before the code.

## Check a fix

1. Copy the checked model. Change only what the fix changes (a transition's
   target, an action, a new guard with its expression and citation).
2. Keep `context`, `init`, `events`, `bounds`, `fairness`, and `rules`
   identical. `compare` warns when they differ, because the comparison is
   meaningless then.
3. Run `statechart.mjs compare before.json after.json`. Each rule is reported
   as `fixed`, `still broken`, `broken by the change`, `holds before and after`,
   or a reachability change.
4. When the fix makes the code an explicit machine, check that machine's own
   config instead of a copy of the estimate.
5. Replay the original counterexample as an application test before calling
   the bug fixed.

## Limits

- Bounded: unbounded counters and lists must be clamped. A rule that holds is
  a statement about those bounds.
- Delays and actor results are nondeterministic events; the checker doesn't
  model time, so "after 5s" can fire before or after any other event.
- No history states, no `raise`/`sendTo`, no spawned actors. Model a child
  actor as a parallel region.
- Default bound 50,000 states. The engine is in-process JavaScript; models up to
  that size check in seconds.
