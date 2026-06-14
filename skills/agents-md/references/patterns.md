# Patterns that measurably help

How you *express* a rule changes how reliably it's followed. These patterns have measurable effects; reach for the one that matches the goal.

| Goal | Pattern |
|---|---|
| Code reuse | Real codebase snippets (3–10 lines) |
| Best-practices adherence | Decision tables |
| Feature completeness | Numbered procedural workflows |
| Gotcha handling | Paired don't/do statements |
| Context efficiency | Progressive disclosure + `<important if>` gating |
| Reliable discovery | Live in the file or reference it directly |

## Numbered procedural workflows

For multi-step tasks an agent tends to do incompletely (deploy, release, add a migration), an explicit numbered sequence measurably raises correctness and completeness — it can flip a reliable failure into first-try success.

```markdown
## Deploying
1. `pnpm build` and confirm no type errors.
2. Bump the version in `package.json`.
3. `pnpm changeset` and write the entry.
4. Merge to `main` — CI publishes automatically. Do NOT `npm publish` by hand.
5. Verify the GitHub release tag was created.
```

## Monorepo command syntax (get the task runner right)

Targeting one package is the command agents most often get wrong, and the wrong form silently disables caching. Capture the *task-runner-aware* form, derived from the actual config — never assume the package-manager default.

- **Turborepo:** `turbo run <task> --filter=<pkg>` (e.g. `turbo run test --filter=@scope/api`); `turbo run <task> --affected` runs only changed packages. `pnpm --filter <pkg> <task>` runs the script *directly*, bypassing Turbo's graph and cache — don't use it for tasks Turbo manages. Always write `turbo run <task>`, never bare `turbo <task>`, in any file.
- **Nx:** `nx run <pkg>:<task>` / `nx affected -t <task>`.
- If the root script is already `turbo run <task>`, the targeted form is `turbo run <task> --filter=<pkg>` (or `pnpm <task> -- --filter=<pkg>`).

Read `turbo.json` / `nx.json` and the root `package.json` scripts to get the exact incantation; this is a per-repo fact worth a line in the file.

## Decision tables

When the codebase offers two valid tools and the agent picks wrong, a table resolves the ambiguity before coding starts.

```markdown
| Situation | Use |
|---|---|
| Server state / data fetching | React Query |
| Ephemeral UI / client-only state | Zustand |
```

## Real codebase snippets

A short (3–10 line) snippet of the actual preferred pattern improves reuse far better than prose. Keep them **few** — too many snippets cause the agent to pattern-match the wrong one, and they go stale. Prefer a `file:line` pointer to the canonical example over pasting large blocks.

## Paired don't/do

A prohibition alone leaves the agent to invent a replacement. Always pair it:

> ❌ "Don't write raw SQL."
> ✅ "Don't write raw SQL — use the `db` query builder in `lib/db`; it handles connection pooling and parameterization."

## Conditional gating: `<important if>`

The mechanism that lets a file stay short while still carrying situational depth. Foundational content stays unwrapped; situational rules get a narrow trigger so they're emphasized only when relevant:

```markdown
<important if="you are writing or modifying tests">
- Use `createTestApp()` for integration tests; it wires up the test container.
- Mock the database with `dbMock` from `packages/db/test`.
</important>
```

Rules for good gates:
- **Narrow triggers.** `if="adding a GraphQL resolver"` beats `if="writing backend code"`. A broad trigger fires on everything and defeats the point.
- **One trigger per rule**, unless rules are genuinely a set.
- **Keep the foundational stuff out of tags** — identity, map, core commands should always be visible.
- **A gate makes the *prose* conditional, not a `@`-import inside it.** This is the easy mistake: putting `@docs/TESTING.md` inside an `<important if>` in the **root** does *not* make that doc lazy — a root-level `@`-import expands at launch regardless of the surrounding tag, so the whole doc is paid on every request. The gate only narrows attention on the few lines of text. So inside a root gate, reference a situational doc as a **plain path the agent opens on demand** (`see docs/TESTING.md`), never `@docs/TESTING.md`. Reserve `@`-imports for the always-loaded bridge and for references *inside a nested file* (which are themselves only loaded on demand). See [layout.md](layout.md) for the loading model.

## Instruction budget

Frontier thinking models reliably follow ~150–200 instructions; past that, adherence degrades *uniformly* across all of them (smaller/non-thinking models degrade sooner). Claude Code's own system prompt already spends ~50. So treat instruction count as a scarce budget: every line you add slightly taxes every other line. This is the quantitative reason behind "cut ruthlessly" and "gate the situational."
