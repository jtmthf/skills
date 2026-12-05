# Model format

One JSON file is either a single machine or a bundle:

```json
{
  "title": "Checkout",
  "scope": "apps/web/src/checkout, 4 machines",
  "sourceRoot": "..",
  "machines": [ { "...": "machine" } ]
}
```

| Bundle key | Meaning |
| --- | --- |
| `title` | Heading of the app and the browser tab. |
| `scope` | One line under the title: what was searched and how much of it. |
| `summary` | Fallback for `scope`. |
| `sourceRoot` | Path that `meta.evidence[].at` paths are relative to, resolved from the model file's folder. `build --source-root` overrides it; the default is the current directory. |
| `machines` | The machines, in any order. The app ranks them by `risk`. |

## Contents

- [Machine](#machine)
- [config: the statechart](#config-the-statechart)
- [Evidence](#evidence)
- [rules: what the checker needs](#rules-what-the-checker-needs)
- [scenarios](#scenarios)
- [findings](#findings)
- [encoding (implicit machines)](#encoding-implicit-machines)
- [Complete example](#complete-example)

## Machine

| Key | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Stable id, unique in the bundle. Also the URL hash in the app. |
| `title` | | Display name in product words ("Avatar upload"). |
| `kind` | | `implicit` (spread across flags and fields) or `explicit` (a real machine in code). |
| `provenance` | | `estimated-from-source`, `extracted` (read from an explicit machine), `tla-import`, or `described` (no code). Shown as a label on the chart. |
| `summary` | | One or two sentences under the title. |
| `source.files` | | Files the machine lives in; shown in the rail and under Evidence. |
| `risk` | | `{ level: "high"\|"medium"\|"low", scores: { phases, reach, async, consequence }, conflict }`. The app sorts by level, then by the score sum. `conflict` is the one-line possible bug. |
| `config` | yes | The statechart (below). |
| `rules` | | Domains, guards, actions, and rules for the checker. |
| `scenarios` | | Named event sequences to replay. |
| `findings` | | Bugs and questions with numbered `path:line` steps. |
| `encoding` | | For implicit machines: which values spell each state. |
| `notes` | | Strings: omissions, bounds, anything the reader should know. |

## config: the statechart

XState v5 JSON syntax (v6 object-transition style also works). Supported:

- `id`, `initial`, `states`, `type` (`atomic`, `compound`, `parallel`, `final`),
  `context` (initial values), `description`, `tags`, `meta`.
- `on: { EVENT: transition | [transition, ...] }`. Several transitions for one
  event are tried in order; the first whose guard passes wins.
- A transition is `{ target, guard, actions, reenter, description, meta }`, or a
  bare target string. `target` may be a list (parallel targets). Omit `target`
  for a targetless transition (actions only, no state change); the app draws
  these as rows inside the state.
- `always: [transition]`: eventless transitions, taken as soon as their guard
  passes.
- `after: { "5000": transition }`: delays. The checker treats a delay as an
  event that can fire at any time while the state is active; the app labels it
  "after 5s".
- `invoke: { id, src, onDone, onError }`: an actor's completion and failure are
  events that can happen while the state is active ("src done", "src fails").
- `onDone` on a compound or parallel state: taken when a final child is reached
  (for parallel, when every region is final).
- `entry` / `exit`: action names, run on entering or leaving the state.

Targets: a sibling key (`"failed"`), a child (`".editing"`), a path from the
parent (`"form.invalid"`), or an id (`"#checkout.paid"`, or `"#myId"` for a state
with `"id": "myId"`).

Not supported: history states (the engine reports an error; model the
remembered child explicitly), `raise`/`sendTo`, spawned actors, and inline
JavaScript. Actions and guards are names; their behavior lives in `rules`.

Transitions are identified as `<source state id>:<event>:<index>`, for example
`upload.uploading:FAILED:1`. `rules.citations` uses these ids.

## Evidence

Every state and transition derived from code carries evidence in `meta`:

```json
"meta": { "evidence": [
  { "at": "src/upload.ts:31", "confidence": "observed", "note": "returns before setIsUploading(false)" }
] }
```

- `at`: `path:line` or `path:line-line`, relative to the source root.
- `confidence`: `observed` (you read the line that does it), `inferred`
  (follows from code you read, but no single line does it), or `assumed` (not
  confirmed; you're guessing from names, docs, or the description).
- `note`: what the line does, in a phrase.

`validate` lists every state and transition with no evidence. The app shows
coverage under Evidence and lets the reader jump to each uncited item.

## rules: what the checker needs

```json
"rules": {
  "context": { "tries": { "min": 0, "max": 3 }, "saving": "bool", "mode": ["card", "wallet"] },
  "init": [{ "tries": 0 }, { "tries": 2 }],
  "guards": { "canRetry": "tries < 2" },
  "actions": { "bump": { "tries": "min(tries + 1, 3)" }, "startSave": { "saving": "true" } },
  "events": { "ADD": { "payloads": [{ "qty": 1 }, { "qty": 5 }] } },
  "fairness": { "weak": ["UPLOADED", "FAILED"] },
  "citations": { "canRetry": "src/upload.ts:35", "bump": ["src/upload.ts:40-42"] },
  "bounds": { "maxStates": 50000, "timeoutMs": 0, "maxAlwaysSteps": 50 },
  "assumptions": ["The upload request always settles."],
  "rules": [
    { "id": "NoSpinnerOnError", "kind": "never", "when": "in('failed') && saving", "description": "The error banner never shows while the spinner is on." }
  ]
}
```

| Key | Meaning |
| --- | --- |
| `context` | Domain per variable, for documentation and review: `{min, max}`, `"bool"`, or a list. Keep values finite and small: the state space is the product of every value. |
| `init` | Initial context overrides (merged over `config.context`). A list gives several start states; the app lets the reader pick one. |
| `guards` | Guard name → boolean expression. A guard that's missing here is explored both ways. |
| `actions` | Action name → `{ variable: expression }`. All right-hand sides read the context before the action runs. An action that's missing here changes nothing. |
| `events` | Event type → `{ payloads: [...] }`. Each payload is a separate event; expressions read it as `event.qty`. |
| `fairness` | Omit for weak fairness on every event, `"none"`, or `{ "weak": [types] }`. |
| `citations` | Guard name, action name, or transition id → `path:line` (or a list). Shown with the transition's evidence. |
| `bounds` | `maxStates` (default 50000), `timeoutMs` (0 = none), `maxAlwaysSteps` (default 50). |
| `assumptions` | Strings shown with the verdicts. |
| `rules` | `{ id, kind, when?, then?, description? }`; see the kinds in SKILL.md and [checking.md](checking.md). |

**Expressions** (no `eval`; a small safe language): numbers, `'strings'`,
`true` / `false` / `null`, context variables by name, `event.field`,
`! && || ??`, `== != === !==` (deep equality), `< <= > >=`, `+ - * / %`,
`a ? b : c`, `[a, b]`, `.length`, `x.includes(y)`, and the functions
`in('state')`, `min(a, b)`, `max(a, b)`, `len(x)`. `in()` matches a state by
key, by id, or by path suffix (`in('failed')`, `in('upload.failed')`). When two
states share a key (a top-level `delivered` and `fulfillment.delivered`), a bare
key matches either. Use the dotted path from the root (`in('order.delivered')`).

## scenarios

```json
"scenarios": [
  { "id": "happy", "title": "Happy path", "description": "Pick a file; it uploads.", "events": ["PICK", "UPLOADED"] },
  { "id": "qty", "title": "Bulk add", "events": [{ "type": "ADD", "qty": 5 }, "CHECKOUT"] }
]
```

The app's Show button loads the whole route; Play steps through it. Events
that nothing handles are kept as struck-through steps, because "the click was
ignored" is often the finding.

## findings

```json
"findings": [{
  "id": "F1",
  "title": "Spinner stays on after a missing URL",
  "status": "finding",
  "severity": "high",
  "kind": "error path leaves partial state",
  "rule": "NoSpinnerOnError",
  "summary": "Optional one-paragraph explanation.",
  "steps": [
    { "text": "User picks a file; isUploading = true.", "at": "src/upload.ts:22" },
    { "text": "Server returns 200 without url.", "at": "src/upload.ts:29" },
    { "text": "setError, then return before setIsUploading(false).", "at": "src/upload.ts:31" }
  ],
  "consequence": "Spinner and error show together; the button stays disabled until reload.",
  "test": "Mock the upload to resolve { url: null }; assert the button is enabled."
}]
```

`status` is `finding` only when the full sequence was traced in source (and,
where possible, replayed); otherwise `question`. `rule` links the finding to a
rule's counterexample, which the app can draw.

## encoding (implicit machines)

```json
"encoding": {
  "variables": [{ "name": "isUploading", "at": "src/upload.ts:14", "note": "useState" }],
  "states": {
    "idle": { "isUploading": false, "error": null },
    "uploading": { "isUploading": true, "error": null },
    "failed": { "isUploading": false, "error": "string" }
  },
  "invalid": [
    { "values": { "isUploading": true, "error": "string" }, "reachable": "yes", "note": "The NO_URL path sets error and returns early.", "at": "src/upload.ts:31" }
  ]
}
```

`states` keys are state keys or ids. Use a type name such as `"string"` when
any value of that kind counts. `invalid` lists combinations that no state
accounts for, with `reachable` `yes` (you traced a path), `no` (a line blocks
it), or `unknown`.

## Complete example

```json
{
  "id": "upload",
  "title": "Avatar upload",
  "kind": "implicit",
  "provenance": "estimated-from-source",
  "summary": "The upload button, spinner, and error banner are driven by three separate values.",
  "source": { "files": ["src/settings/AvatarUpload.tsx"] },
  "risk": { "level": "high", "scores": { "phases": 3, "reach": 2, "async": 3, "consequence": 2 }, "conflict": "A missing URL leaves the spinner on with the error showing." },
  "config": {
    "id": "upload",
    "initial": "idle",
    "context": { "tries": 0, "saving": false },
    "states": {
      "idle": {
        "meta": { "evidence": [{ "at": "src/settings/AvatarUpload.tsx:14-16", "confidence": "observed" }] },
        "on": { "PICK": { "target": "uploading", "actions": ["startSave"], "meta": { "evidence": [{ "at": "src/settings/AvatarUpload.tsx:22", "confidence": "observed" }] } } }
      },
      "uploading": {
        "invoke": { "src": "uploadAvatar" },
        "on": {
          "UPLOADED": { "target": "done", "actions": ["stopSave"] },
          "FAILED": [
            { "target": "uploading", "guard": "canRetry", "actions": ["bump"], "reenter": true },
            { "target": "failed", "actions": ["stopSave"] }
          ],
          "NO_URL": { "target": "failed", "description": "Early return after setError; isUploading stays true." }
        }
      },
      "failed": { "on": { "RETRY": { "target": "uploading", "actions": ["bump", "startSave"] } } },
      "done": { "type": "final" }
    }
  },
  "rules": {
    "context": { "tries": { "min": 0, "max": 3 }, "saving": "bool" },
    "guards": { "canRetry": "tries < 2" },
    "actions": { "startSave": { "saving": "true" }, "stopSave": { "saving": "false" }, "bump": { "tries": "min(tries + 1, 3)" } },
    "rules": [
      { "id": "NoSpinnerOnError", "kind": "never", "when": "in('failed') && saving" },
      { "id": "CanFinish", "kind": "reachable", "when": "in('done')" },
      { "id": "Settles", "kind": "eventually", "then": "in('done') || in('failed')" }
    ]
  },
  "scenarios": [{ "id": "nourl", "title": "Server returns no URL", "events": ["PICK", "NO_URL"] }]
}
```
