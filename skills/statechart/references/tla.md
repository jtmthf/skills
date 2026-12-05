# TLA+ and TLC state graphs

A TLA+ spec doesn't list its states. They exist only once something evaluates
`Init` and `Next`, and that something is TLC, which runs on Java. So drawing a
spec has two halves:

1. **Exploring** the spec: TLC writes the full state graph with
   `-dump dot,actionlabels`. Needs Java and `tla2tools.jar`.
2. **Drawing** the graph: `statechart.mjs import-dot` projects TLC's states
   onto a statechart. No Java, no network.

## Getting a state graph

- If the user (or CI) already has a dump, use it.
- If `java` and `tla2tools.jar` are already installed, run it:

  ```sh
  java -cp tla2tools.jar tlc2.TLC -config Spec.cfg -dump dot,actionlabels states.dot Spec.tla
  ```

  Keep constants small (two processes, values up to
  3): the graph has every distinct state, and a chart wants a few hundred at
  most. Add a `CONSTRAINT` to cap unbounded counters.
- If they aren't installed, don't install a toolchain or download a jar on
  your own. Give the user the command above, and say what it needs (Java 11+,
  and `tla2tools.jar` from the TLA+ releases on GitHub). Offer to model the
  same behavior directly as a statechart with rules instead; the native
  checker covers most flows without TLA+ (see below).

Write `Next` as a disjunction of named actions (`Acquire \/ Write \/ Expire`)
so the dump labels steps by action instead of `Next`.

## Import

```sh
statechart.mjs import-dot states.dot --state phase --spec Spec.tla --out lease.json
statechart.mjs import-dot states.dot --state pc,lock --regions --view lease.view.json --out lease.json
```

- `--state VAR[,VAR...]`: the variables that make up the chart's state. One
  variable gives one flat chart; several are combined into one label, or become
  parallel regions with `--regions`. Use `rec.field` for record fields. Pick
  control variables (`pc`, `phase`, `status`), not data.
- `--view FILE.json`: plain-English labels, in the spirit of pstack's views:

  ```json
  { "title": "Lease",
    "states": { "idle": "Free", "held": "Lease held", "expired": "Lease expired" },
    "steps": { "Acquire": "a client acquires", "Expire": "the lease times out", "Stutter": null } }
  ```

  `states` maps a raw value (as TLC prints it, strings unquoted) to a label;
  `steps` maps an action to a label, and `null` hides the action. Give two
  actions the same label when they make the same chart move.
- `--spec FILE.tla`: cited as the evidence for every state and step.

What the import does, so you can explain it:

- Steps that stay inside one chart state are dropped (as in pstack).
- When one action from one chart state can reach several chart states, it
  becomes guarded branches named `<Action>_caseN`, decided by variables outside
  the chart. They have no expressions, so the checker explores every branch.
- `meta.tla.count` on each state records how many TLC states it stands for.
- Several initial values: the chart starts in the first, and `notes` lists the
  others.

Then `validate`, add `rules` if the user wants checks on the projected chart,
and `build` as usual. Rules on a projection are coarser than the spec's own
invariants. For the spec's real invariants, TLC's verdict is authoritative,
and the chart only illustrates it.

## When to stay in TLA+ instead

Model directly as a statechart with rules (no Java) unless the behavior needs
what TLA+ is for: set- or function-valued state (a set of participants),
symmetry or model values, strong fairness, temporal formulas beyond the rule
kinds, or bounds set by constants. If the user hands you a `.tla`, respect it:
draw it via TLC, and don't rewrite it as a statechart without asking.
