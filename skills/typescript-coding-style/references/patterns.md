# Patterns and Conventions

Detail behind the core style rules in `SKILL.md`. Read this when a specific naming, structuring, or formatting decision comes up that the core rules don't resolve.

## Naming

- **Types and interfaces are bare nouns** — `Machine`, `Subscription`, `Observer`, `Result`. Never `IFoo`/`TFoo` prefixes.
- **Functions are verbs**; **types are nouns**. `createMachine`, `getResult`, `useObservableRef`, `toSerializable`.
- **`type` by default; `interface` only for declaration merging or extends-composition** (see SKILL.md rule 11). Don't reach for `interface` just because a shape looks like a "contract" — `type` is the default even for things like `Result`/`Option`/`Task`.
- **Factory functions that act as constructors are PascalCase** even though they're plain functions, when mirroring a value's "type name" — `Ok(value)`, `Err(error)`, `Some(value)`, `None`, `Task(...)`. This is deliberate: it reads like a constructor call at use sites without being a class.
- **FP-curried variants get an explicit suffix** when a non-curried version also exists — `mapFP`, `reduceFP`, `allFP` alongside `map`/`reduce`/`all`.
- **Static factory methods use `.of` / `.from`** on the rare class that has them (`DataFrame.from(...)`, `DataRow.of(...)`).
- **Generic type parameters default to a descriptive `T`-prefixed name** — `TValue`, `TError`, `TKey`, `TContext`, `TEvent` — not a bare letter. Reserve a bare single letter (`T`, `K`, `V`) for a minimal, single-parameter, self-evident utility signature where a descriptive name wouldn't add information (`Array<T>`-shaped wrappers).
- **Discriminant field is `type`** for tagged unions in general, or **`value`** specifically for state-machine state shapes. Never `kind` or `tag`.
- **Constants use `ALL_CAPS`** (`MAX_RETRY_COUNT`); everything else (variables, functions) is `camelCase`; classes/types/interfaces are `PascalCase`.

## Exports and file organization

- **Named exports only.** No `export default`, except where a framework forces it (Next.js pages/route segments export default by convention — that's a framework requirement, not a personal choice).
- **Barrel files re-export via `export * from "./x"`** when a module needs a public aggregation point.
- **One concept per file**, kebab-case filenames — `immutable-splice.ts`, `use-attributes.ts`, `as-result.ts`, `login-action.ts`. (Older repos used camelCase filenames; kebab-case is the settled, current convention — prefer it.)
- **Import order**: external packages first, then internal modules, roughly grouped rather than strictly alphabetized. `@/`-style path aliases are used in newer projects. Type-only imports use `import { type Foo } from "./foo"` in recent code.

## Function shape

- **Top-level named/overloaded utilities are `function` declarations**, not arrow consts — this matters for hoisting and for stacking overload signatures cleanly:
  ```ts
  function range(stop: number): Iterable<number>;
  function range(start: number, stop: number, step?: number): Iterable<number>;
  function range(startOrStop: number, stop?: number, step = 1): Iterable<number> { /* ... */ }
  ```
- **Arrows are for callbacks, point-free/curried helpers, and one-line consts** — e.g. a fully curried `splice = (start) => (deleteCount = Infinity) => (...items) => (array) => [...]`.
- **Overloads are a first-class ergonomics tool**, used liberally for: optional-seed variants of `reduce`, arity variants of `range`, and guard-typed overloads where passing a type predicate narrows the return type differently than passing a plain callback.
- **Exhaustive `match` visitors** are preferred over `switch` for discriminated unions with more than a couple of cases, when the union is a library-style public type (`Result`, `Option`, a domain state machine): `result.match({ Ok: (value) => ..., Err: (error) => ... })`. Plain `switch` with a guard-clause structure is fine for one-off dispatch (e.g. rendering a GraphQL `__typename` union).

## Nullish and modern idioms

- `?.` and `??` used pervasively; prefer `undefined` as the "absence" value in normal code, reserve `null` for wire-format boundaries (JSON/GraphQL) where `null` is the actual serialized value.
- `as const` for literal tuples/arrays that should stay narrow; `satisfies` when you want to validate a value against a type without widening its inferred literal/tuple shape.
- `.at(-1)`, `Object.fromEntries`, numeric separators (`1_000_000_000`), generators (`function*`) and `Iterable<T>` as the default abstraction for sequences (over building intermediate arrays).
- `using` / `Symbol.dispose`, `Symbol.iterator`, `Symbol.asyncIterator` used directly when implementing iterable/disposable protocols by hand.
- Prefer `async`/`await` over explicit `new Promise(...)`/`.then()` chains when the code can be written that way.
- Never cast untrusted/external input with `as` — parse it through a schema (`zod`'s `safeParse`, etc.) so the result's type is actually backed by a runtime check.

## Formatting

Two-space indent, semicolons, trailing commas in multiline, Prettier defaults, braces required around every `if`/`for`/`while` body even for a single statement. Quote style (single vs. double) tracks whatever the project's Prettier config says — it is not a personal signal worth enforcing against a project's existing config.

## Testing

Vitest. Flat `test("description", () => { ... })` — no nested `describe` blocks. One behavior per test. Test files colocated with source as `*.spec.ts`.
