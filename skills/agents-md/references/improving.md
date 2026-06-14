# Improving an existing file

When a file already exists, the most common failure is **bloat**, not absence. A file that has grown past the instruction budget makes the agent worse at following *everything* in it, and the harness's "this may or may not be relevant" framing means a large file gets quietly treated as optional. So lead with subtraction.

## The three passes

### Pass 1 — Cut what doesn't earn its tokens

Read the file line by line against [anti-patterns.md](anti-patterns.md). Flag for removal:

- Obvious instructions and generic advice ("write clean code", "use good names").
- Anything the code already teaches in-context (a single file shows it → cut it).
- Linter/formatter rules — these belong in hooks/pre-commit, not in an agent's token budget. "Never send an LLM to do a linter's job."
- Inline code snippets that will go stale → replace with `file:line` pointers.
- Volatile exact file paths → replace with slower-drifting domain descriptions.
- Stale or contradictory instructions — agents treat the doc as current truth, so a wrong line actively poisons context. These are worse than no line at all.
- Auto-generated `/init` boilerplate that was never hand-edited.

### Pass 2 — Add the hidden gotchas

These are the things the agent can't see in the code and keeps getting wrong. Mine them from: the user's recurring corrections, README/CONTRIBUTING, CI config, recent bug fixes, and the parts of the codebase that surprised you. Each one should be specific and **paired with the solution**:

> Don't instantiate HTTP clients directly → use the shared `apiClient` from `lib/http` (it has retry + auth middleware).

A warning with no remedy underperforms a paired don't/do. See [patterns.md](patterns.md).

### Pass 3 — Restructure for progressive disclosure

The win here is moving content *out* of the always-on payload to where it loads on demand. Know the loading model before you move anything ([layout.md](layout.md)): a root-level `@import` still loads at launch, so it doesn't shrink the budget — only nesting, path-scoped rules, and on-demand topic files do.

- Keep foundational, every-task content **unwrapped and near the top** — models bias toward the start and end of the prompt.
- **Move directory-specific rules into a nested `AGENTS.md`** in that directory (works in any repo, not just monorepos). It loads only when the agent works there. This is usually the biggest single cut you can make.
- **Move situational depth (testing strategy, deploy runbook, data model) into a topic file** and reference it with `@path` (`@docs/TESTING.md`). Reference explicitly, cap references at ~10–15, and don't point at files that already auto-load (nested `AGENTS.md`).
- For rules that stay in the root but are situational, gate them behind `<important if="...">` with **narrow, specific** triggers (`if="adding or modifying a database migration"`, not `if="writing code"`). One trigger per rule; group only genuinely related rules.

## Report format

Show the user this before touching anything:

```markdown
## AGENTS.md / CLAUDE.md review

**File:** <path>  ·  **Length:** <N> lines (target ~100–150, ceiling 300)

### Cut (N lines)
- L12–18: linter rules → move to pre-commit
- L40: stale path `src/old/` no longer exists
- ...

### Add
- Gotcha: money handled as `Decimal`, never float (seen in `billing/`)
- ...

### Restructure
- Gate the test-helper rules behind `<important if="writing or modifying tests">`
- Move the 6-step deploy runbook to `docs/DEPLOY.md`, reference it from root
```

Then apply with the Edit tool after the user signs off. Preserve content the user values even if you'd personally trim it — recommend, don't dictate.

## Multi-file repos

If discovery found several files, assess them as a system: the root should hold cross-cutting concerns, each package file its local stack/conventions, with no duplication between them (the nearest file wins, so repeating the root in a package file is wasted budget). See [layout.md](layout.md).
