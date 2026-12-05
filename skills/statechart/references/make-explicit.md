# Make a machine explicit

Replace scattered flags with one explicit state, in the style the project
already uses. A library is optional: a discriminated union and a pure
transition function are a complete state machine.

This is the only workflow that changes the user's code. Report findings first,
and change code only when asked: one candidate per change, highest rank first.
Preserve external behavior unless the user approves a change; fixing a
confirmed bug is a behavior change, so say so.

Not every candidate needs it. Leave a two-phase candidate with one owner, no
async step, and no invalid combination alone, and say why.

## Steps

1. **Tests first.** Write characterization tests that drive the candidate's
   real entry points (render the component and click, call the public API, send
   the request) and assert what a user or caller sees today. Add one regression
   test per confirmed finding. It should fail now.
2. **Choose the form** (below). Match what the codebase already does.
3. **Replace, don't wrap.** Move every state-bearing value into the machine's
   state, then delete the flags, status fields, and derived copies it replaces.
   Data that isn't phase (the file, the URL, the error message) moves into the
   state variant that owns it, so it can't exist in the wrong phase.
4. **Check the real machine.** Write the new machine's states and transitions
   as the model `config` (`provenance: "extracted"`, `kind: "explicit"`),
   keep the same `rules`, and run `statechart.mjs compare old.json new.json`.
   Every rule that was broken should now be `fixed`; nothing should be
   `broken by the change`.
5. **Run the whole suite**, then the characterization and regression tests
   again. Rebuild the HTML so the chart shows the new machine.

After the first explicit change, offer this for the repo's AGENTS.md or
CLAUDE.md, and add it only if the user agrees:

```md
- Model a lifecycle with more than two phases, or any phase that crosses an
  await, timer, retry, or another owner, as one explicit state (a
  discriminated union with a transition function, or the state-machine library
  this repo already uses). Don't add boolean flags or status strings that
  encode the same lifecycle.
```

## Choose the form

| The project… | Use |
| --- | --- |
| Already uses XState (v5 or v6) | XState at that version. |
| Uses a reducer pattern (React `useReducer`, Redux, Elm-style) | A reducer over a discriminated union. |
| Uses Zustand, Pinia, MobX, signals | A union-typed `state` field and one `send(event)` method in the existing store. |
| TypeScript, no state library | Discriminated union + pure `transition(state, event)`. |
| Rust / Swift / Kotlin | An enum with associated data and a `match`/`when` transition. |
| Python | A `Literal`/`Enum` tag on dataclasses, or `match` on a union. |
| Wants a visual-editor round trip or actors | Propose XState and ask first; it's a new dependency. |

Whatever the form, keep three properties:

- **One source of truth.** The phase is one value, not several.
- **Data lives in its phase.** `{ status: 'failed', error }`, not a nullable
  `error` next to the status.
- **Transitions are total and pure.** Every (state, event) pair is handled,
  even if only by returning the same state, and effects happen outside the
  function or as returned commands.

### TypeScript: union + transition function

```ts
type UploadState =
  | { status: 'idle' }
  | { status: 'uploading'; file: File; tries: number }
  | { status: 'failed'; file: File; tries: number; error: string }
  | { status: 'done'; url: string };

type UploadEvent =
  | { type: 'PICK'; file: File }
  | { type: 'UPLOADED'; url: string }
  | { type: 'FAILED'; error: string }
  | { type: 'RETRY' };

export function transition(state: UploadState, event: UploadEvent): UploadState {
  switch (state.status) {
    case 'idle':
      return event.type === 'PICK' ? { status: 'uploading', file: event.file, tries: 0 } : state;
    case 'uploading':
      if (event.type === 'UPLOADED') return { status: 'done', url: event.url };
      if (event.type === 'FAILED') return { status: 'failed', file: state.file, tries: state.tries, error: event.error };
      return state;
    case 'failed':
      return event.type === 'RETRY' ? { status: 'uploading', file: state.file, tries: state.tries + 1 } : state;
    case 'done':
      return state;
  }
}
```

In React: `const [state, dispatch] = useReducer(transition, { status: 'idle' })`,
with the effect (`useEffect` keyed on `state.status === 'uploading'`) sending
`UPLOADED` / `FAILED` and ignoring a response whose `state` is no longer the
same attempt.

Model it as: one state per `status`, `context` for `tries`, events as written,
evidence pointing at each `case`.

### Rust: enum + match

```rust
enum Upload { Idle, Uploading { tries: u8 }, Failed { tries: u8, error: String }, Done { url: String } }
enum Event { Pick, Uploaded(String), Failed(String), Retry }

impl Upload {
    fn next(self, ev: Event) -> Upload {
        match (self, ev) {
            (Upload::Idle, Event::Pick) => Upload::Uploading { tries: 0 },
            (Upload::Uploading { .. }, Event::Uploaded(url)) => Upload::Done { url },
            (Upload::Uploading { tries }, Event::Failed(error)) => Upload::Failed { tries, error },
            (Upload::Failed { tries, .. }, Event::Retry) => Upload::Uploading { tries: tries + 1 },
            (s, _) => s,
        }
    }
}
```

### XState (only when the project has it or the user asks)

```ts
import { setup, assign } from 'xstate';

export const uploadMachine = setup({
  guards: { canRetry: ({ context }) => context.tries < 2 },
}).createMachine({
  id: 'upload',
  initial: 'idle',
  context: { tries: 0 },
  states: {
    idle: { on: { PICK: { target: 'uploading' } } },
    uploading: { on: { UPLOADED: { target: 'done' }, FAILED: { target: 'failed' } } },
    failed: { on: { RETRY: { target: 'uploading', actions: assign({ tries: ({ context }) => context.tries + 1 }) } } },
    done: { type: 'final' },
  },
});
```

Its `config` can go straight into the model. Copy the object literal, and move
guard and action bodies into `rules.guards` / `rules.actions` as expressions.
