# Canonical Examples

Real excerpts (lightly trimmed) from Jack's own repositories and gists, organized by the principle they demonstrate in `SKILL.md`. Pattern-match structure and naming against these when generating new code, don't copy them verbatim.

## Errors as values, try/catch centralized at one boundary

Current preference: a **named object** Result shape, not a positional tuple.

```ts
type Result<TValue, TError> = { ok: true; value: TValue } | { ok: false; error: TError };

// Converts any throwing call into a Result at a single, explicit boundary.
function tryCatch<TValue>(producer: () => TValue): Result<TValue, unknown> {
  try {
    return { ok: true, value: producer() };
  } catch (error) {
    return { ok: false, error };
  }
}
```

```ts
// Wrapping a caught error preserves the original as `cause` — never discard
// it or re-throw a bare string. Use the most specific Error subclass that fits.
function parseConfig(raw: string): Result<Config, Error> {
  try {
    return { ok: true, value: configSchema.parse(JSON.parse(raw)) };
  } catch (error) {
    return { ok: false, error: new Error("failed to parse config", { cause: error }) };
  }
}
```

```ts
// Form action: parse failure returns a value, never throws. Untrusted input
// (FormData) is validated through a schema rather than cast with `as`.
type LoginResult = { errors: { email?: string[]; password?: string[] } };

const parseResult = schema.safeParse(Object.fromEntries(data.entries()));
if (!parseResult.success) return { errors: parseResult.error.flatten().fieldErrors };
```

Older code used a positional `[error, value]` tuple (`getResult.ts`) — you may still see this in his pre-2025 repositories, but the object shape above is the current preference; don't introduce new tuple-based Results.

```ts
// Legacy shape, shown for recognition only — don't write new code like this.
function getResult<T>(promise: PromiseLike<T>): Promise<[null, T] | [unknown, null]> {
  return Promise.resolve(promise)
    .then((value) => [null, value] as [null, T])
    .catch((error) => [error, null] as [unknown, null]);
}
```

## Discriminated unions and exhaustive matching

```ts
// Each union member's `value` narrows the shape of its `context` — no branch
// can accidentally read `user` while in the `failure` state.
type UserState =
  | { value: "idle"; context: UserContext & { user: undefined; error: undefined } }
  | { value: "loading"; context: UserContext }
  | { value: "success"; context: UserContext & { user: User; error: undefined } }
  | { value: "failure"; context: UserContext & { user: undefined; error: string } };
```

```ts
// Exhaustive visitor forces both branches to be handled at the call site.
interface Option<T> {
  match<U, V>(matcher: { Some: (value: T) => U; None: () => V }): U | V;
}
```

```ts
// Factory function returning a plain object — no class — implementing a
// discriminated-union-driven public interface.
function Ok<T>(value: T): Result<T, any> {
  return {
    isOk: (() => true) as Result<T, any>["isOk"],
    isErr: (() => false) as Result<T, any>["isErr"],
    map(mapper) {
      return Ok(mapper(value));
    },
    andThen(mapper) {
      return mapper(value);
    },
    unwrapOr() {
      return value;
    },
    intoTuple() {
      return [null, value];
    },
    *[Symbol.iterator]() {
      yield value;
    },
  };
}
```

## Object-decomposed parameters

```ts
function useEventSource<T = string>(
  url: string,
  { withCredentials, extractor = JSON.parse }: UseEventSourceOptions<T> = {},
) {
  /* ... */
}
```

```ts
function registerMeter(
  registry: MeterRegistry,
  { name, type, measurements, tags = Tags.empty(), description, baseUnit }: RegisterMeterOptions,
): Meter {
  /* ... */
}
```

```ts
async function listArticles({
  tag,
  author,
  favorited,
  before,
  after,
  first,
  last,
}: ListArticles): Promise<Array<Article>> {
  /* ... */
}
```

## Plain factories over classes (default case)

```ts
function createMachine<State extends string, Event extends string>(
  definition: MachineDefinition<State, Event>,
): Machine<State, Event> {
  return {
    initialState: definition.initialState,
    transition(currentState, event) {
      const destinationState = definition.states[currentState][event];
      if (!destinationState) return currentState;
      return destinationState;
    },
  };
}
```

## Classes — the two justified exceptions

```ts
// Exception 1: a stateful collection implementing a built-in interface.
class MultiKeyMap<K, V> implements Map<K, V> {
  #data = new Map<K, V>();
  /* ... */
}
```

```ts
// Exception 2: deliberately porting an external API's design (Java's
// Micrometer here) — the OOP shape mirrors the source library on purpose,
// not a personal instinct toward classes.
abstract class AbstractMeter implements Meter {
  constructor(public readonly id: MeterId) {}
  abstract measure(): Iterable<Measurement>;
}
```

Prefer standard platform interfaces/primitives over bespoke equivalents once a class is warranted — implement `Iterable`/`AsyncIterable` proactively for portability, and reach for `AbortController`/`AbortSignal` instead of inventing a cancel-token shape:

```ts
class TaskQueue implements Iterable<Task> {
  #pending: Array<Task> = [];

  enqueue(task: Task, { signal }: { signal?: AbortSignal } = {}): void {
    signal?.addEventListener("abort", () => this.#remove(task));
    this.#pending.push(task);
  }

  [Symbol.iterator](): Iterator<Task> {
    return this.#pending[Symbol.iterator]();
  }
}
```

## Invariants upfront, guard clauses before the happy path

```ts
function transition(currentState: State, event: Event): State {
  const destinationState = definition.states[currentState][event];
  if (!destinationState) return currentState;
  return destinationTransition(destinationState);
}
```

```ts
invariant(author, "article author expected");
```

## Declarative composition

```ts
const sum = pipe(range)
  .pipe(mapFP((x) => x * x))
  .pipe(filterFP((x) => x % 2 === 0))
  .pipe(reduceFP<number>((sum, next) => sum + next)(0))(1_000_000_000);
```

```ts
const articles = await repository.listArticles(
  pickBy({ tag, author, favorited, before, after, last, first }, isNonNullable),
);
```

## Point-free / curried style

```ts
const splice =
  (start: number) =>
  (deleteCount = Infinity) =>
  <T>(...items: T[]) =>
  (array: T[]) =>
    [...array.slice(0, start), ...items, ...array.slice(start + deleteCount)];

const media =
  (key: string) =>
  (...styles: Styles[]): ThemedUtil =>
  (theme) => ({ [`@media (min-width: ${theme.screens?.[key]})`]: apply(...styles)(theme) });

const sm = media("sm");
```

## TSDoc reserved for public/abstract surfaces

```ts
export abstract class PasswordEncoder {
  /**
   * Encode the raw password. Generally, a good encoding algorithm applies a
   * SHA-1 or greater hash combined with an 8-byte or greater randomly
   * generated salt.
   */
  abstract encode(rawPassword: string): MaybePromise<string>;
}
```

## Overload pairs for ergonomic public APIs

```ts
function createHook(html: true): (attributes: HTMLProps) => void;
function createHook(html: false): (attributes: BodyProps) => void;
function createHook(html: boolean) {
  return (attributes: any) => {
    /* ... */
  };
}
```

## `any` inside a generic function body — a real exception, not a shortcut

When TypeScript can't line up your runtime logic with a conditional return type, `any` inside the body is the correct tool — the alternative is unreadable type gymnastics for no runtime benefit. This is different from casting external/untrusted data with `as`, which is never acceptable (see rule 10 and the schema-validation example above).

```ts
function flipGreeting<TInput extends "hello" | "goodbye">(
  input: TInput,
): TInput extends "hello" ? "goodbye" : "hello" {
  if (input === "goodbye") {
    return "hello" as any;
  }
  return "goodbye" as any;
}
```

## Enum-like values without `enum`

```ts
const sizeByToken = {
  sm: "SMALL",
  md: "MEDIUM",
  lg: "LARGE",
} as const;

type SizeToken = keyof typeof sizeByToken; // "sm" | "md" | "lg"
type Size = (typeof sizeByToken)[SizeToken]; // "SMALL" | "MEDIUM" | "LARGE"
```

## `satisfies` to validate without widening

```ts
const routesByName = {
  home: "/",
  userProfile: "/users/:id",
} satisfies Record<string, string>;

// routesByName.home has type "/" here, not string — satisfies checked the
// shape against Record<string, string> without widening the literal types.
```

## `interface extends` over `&` when composing shared contracts

Reserve `&` for narrowing one branch of a discriminated union (see the `UserState` example above); when you're building up a shared object contract from multiple pieces, `interface extends` compiles faster and reads more clearly:

```ts
interface Timestamped {
  createdAt: Date;
}

interface Named {
  name: string;
}

interface Task extends Timestamped, Named {
  id: string;
}
```
