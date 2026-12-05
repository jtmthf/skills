---
name: statechart
description: Find, draw, simulate, and model-check state machines, both implicit ones hiding in code (isLoading/error/data flags, status strings, nullable handles, retry counters, disposed flags) and explicit ones (XState, reducers, enums + switch, TLA+ specs), and render them as a self-contained offline HTML app with an interactive statechart, click-to-simulate, scenario playback, rule verdicts with counterexample paths, and source evidence. Runs entirely locally; no Stately account, MCP server, or network. Use whenever the user wants to visualize, diagram, explain, or understand a flow, lifecycle, or state machine; asks to "find the implicit state machines", hidden state, or impossible flag combinations; wants to check that something never/always/eventually happens (double submit, stuck spinner, deadlock, retry loop); asks whether a fix fixes a state bug; wants to make flags explicit as a state machine; or mentions statecharts, Stately, XState visualizer, /statechart, or a TLC state graph, even if they don't say "statechart".
---

# Statechart

Turn behavior into one JSON model, check it with the bundled engine, and
build a single offline HTML file the user opens in a browser. The HTML lays out
nested and parallel states, lights up the current state as the user clicks
events, replays scenarios, runs every rule in the page itself, draws
counterexample paths step by step, and links each state and transition to the
code it came from.

Everything runs locally with Node 18+. Nothing calls a hosted service.

```sh
SC="node <skill dir>/scripts/statechart.mjs"
$SC validate model.json                 # structure, unknown targets, uncited evidence
$SC check model.json                    # verdicts + shortest paths (exit 1 if a rule breaks)
$SC build model.json --out flow.html    # the self-contained app (~1.8 MB, works offline)
$SC compare before.json after.json      # did the change fix the broken rules?
$SC mermaid model.json                  # text diagram for a PR comment or README
$SC import-dot states.dot --state pc --out model.json   # TLC state graph -> model
```

## Pick the workflow

| The user wants to… | Do this |
| --- | --- |
| See a flow, process, or existing machine | [Draw](#draw-a-machine). For a machine already in code (XState, reducer, enum), read it into the model as written. |
| Find the implicit machines in an app or area | Read [references/implicit-machines.md](references/implicit-machines.md), then draw a bundle with one machine per candidate, ranked. |
| Check a guarantee: "never charges twice", "spinner always clears" | [Check rules](#check-rules); read [references/checking.md](references/checking.md) before writing rules. |
| Know whether a fix works | Copy the model, change only what the fix changes, run `compare`. See [checking.md](references/checking.md#check-a-fix). |
| Review a diff for state bugs | [implicit-machines.md](references/implicit-machines.md#review-a-change) (diff-scoped variant). |
| Replace flags with an explicit machine | Report findings first, then follow [references/make-explicit.md](references/make-explicit.md). This is the only workflow that edits the user's code. |
| Draw a TLA+ spec or TLC output | [references/tla.md](references/tla.md). |

## The model

One JSON file holds one machine or a bundle `{ title, machines: [...] }`. Each
machine wraps an XState-compatible `config` (states, `initial`, `type`,
`on`, `always`, `after`, `invoke`, `onDone`, `entry`/`exit`, `tags`) with
review data: `kind` (`implicit` / `explicit`), `provenance`, `summary`, `risk`,
`rules`, `scenarios`, `findings`, and, for implicit machines, `encoding` (which
variables spell each state, and which value combinations no state accounts
for). Every state and transition derived from code carries
`meta.evidence: [{ at: "path:line", confidence, note }]`.

Read [references/model-format.md](references/model-format.md) before writing
your first model. It has the full schema and a complete example. The engine
rejects history states, and anything it can't execute stays visible as a
warning rather than silently dropped.

## Draw a machine

1. **Read the source first.** Trace one normal path and one failure or
   cancellation path through the code (and its tests) before naming states.
   For a described process with no code, set `provenance: "described"`.
2. **Write the model** in the folder the user named, or in `statecharts/` at
   the project root (say so; it can be committed or gitignored). One file per
   request; a sweep of many candidates is one bundle.
3. **Validate**: `$SC validate model.json`. Fix every error. Each uncited state
   or transition in an implicit machine is either cited now or left
   deliberately as an assumption.
4. **Check** when the machine has rules (see below). Read the verdicts before
   you write a word about them.
5. **Build**: `$SC build model.json --out statecharts/<name>.html`. Pass
   `--source-root <repo root>` if the model isn't inside the repo, so evidence
   links open the right files; `--editor cursor|zed|idea|none` changes the
   link scheme (default VS Code). Open the file for the user when the host
   can (`open` on macOS, `xdg-open` on Linux), and always print its path.

### Write for the reader

The chart is for the person deciding what to do, so it speaks their language.

- **States** are what the user or operator would call the situation ("Uploading",
  "Lease held, write pending"), not variable names. Put the variables in
  `encoding` and in descriptions instead.
- **Events** in an explicit machine keep the code's event names, so the chart
  maps back to code. In an implicit machine there are no event names yet, so
  name what happens (`PICK`, `SERVER_200_NO_URL`, `TIMEOUT`) and put the
  code path in the transition's evidence.
- **Independent concerns become parallel regions**, not a cross product of
  booleans. Two flags that change separately are two regions.
- **Aim for about 20 transitions per machine.** Merge states that behave alike
  and drop detail the reader doesn't need, but never hide a failure path, an
  error branch, or a state that breaks a rule. If you omit something, say so in
  `notes`; the app shows them under Evidence. Larger systems become several
  machines in one bundle.
- **Guards and actions** keep their code names. Give each guard an expression
  in `rules.guards` and each context change an assignment in
  `rules.actions`. A guard without an expression isn't an error: the engine
  explores both outcomes and labels every path that relied on it.

## Check rules

Rules state what must hold, independently of what the code does. Write them
from the product contract ("a failed upload never leaves the spinner on"),
not by reading the implementation back. Kinds:

| Kind | Meaning |
| --- | --- |
| `never` | No reachable state satisfies `when` (safety). |
| `always` | Every reachable state satisfies `then`. |
| `initially` | Every start state satisfies `then`. |
| `reachable` | Some state satisfies `when`; a `holds` verdict comes with an example path. |
| `eventually` | Every run reaches `then` (liveness, weak fairness by default). |
| `leads-to` | Every `when` state is followed by a `then` state. |
| `eventually-always` | Every run settles where `then` holds forever. |
| `no-dead-ends` | Every non-final state has a way out. |

Conditions are small expressions over context and active states:
`in('failed') && saving`, `tries >= 3`, `in('playing') && !in('muted')`.
Where code can overlap with itself (two tabs, a retry racing the first
attempt, two requests), model each caller as its own parallel region; most
real state bugs only appear under that overlap.

`$SC check model.json` prints each verdict with its numbered path. Read
[references/checking.md](references/checking.md) for fairness, bounds,
unresolved guards, and how to read a looping counterexample.

## Keep the evidence honest

Three kinds of evidence never mix: what you read in source, what the model
checker found, and what actually happened when the application ran.

- A checker counterexample is a **lead about the model**, not yet a bug in the
  application. Before calling it an application bug, replay it against the real
  code as a test or a live repro, one step per event. If it doesn't reproduce,
  suspect the model first.
- A rule that holds "holds in the model, within its bounds". List any guard
  without an expression and any condition without a `path:line` citation next
  to that claim.
- Mark source-derived charts as estimates (`provenance:
  "estimated-from-source"`); the app shows that label on the chart.
- Never report a run, test, or file that didn't happen. Quote state counts and
  verdicts from the command output only.

## Report back

After building, reply with:

1. The HTML path (and that it opened, if you opened it).
2. One line per machine: what it is and where it lives (`path:line`).
3. Each broken rule: its plain-language meaning, the numbered path from the
   check output, the consequence, and whether you replayed it against the app
   (result, or "not replayed").
4. Each rule that holds, with its bounds and unconfirmed assumptions.
5. What the model leaves out (omitted states, hidden paths, unswept areas).
6. Commands to regenerate: `validate`, `check`, `build` with the same paths.

Show a Mermaid diagram inline only when the user can't open the HTML (a PR
comment, a remote session) or asks for it.
