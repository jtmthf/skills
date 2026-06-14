# Authoring a new file

The agent reads the code in-context on every task. So the file's job is **not** to describe the repo — it's to carry the things the agent *can't* cheaply discover or would get wrong. Optimize for surprise, not completeness.

## Exploration checklist

Explore enough to answer these. Delegate multi-step exploration to a subagent so your own context stays clean; give it surgical questions, not "understand the codebase."

1. **Identity & purpose.** What is this project, in one sentence? What does it deliberately *not* do?
2. **Map.** Top-level directories / packages and what each is for. (Critical for monorepos — this is the navigation aid that pays for itself every task.)
3. **Tech stack.** Language(s), framework(s), runtime version if it matters. One or two lines.
4. **Package manager & commands.** Which manager (npm/pnpm/yarn/bun/uv/poetry/cargo/go/…)? Commands are *foundational reference* — keep build, test, dev, lint/format/typecheck in the file. The agent should run lint/format/test to verify its work (running the tools is correct; what you cut is the *style rules* they enforce, not the commands themselves — see [anti-patterns.md](anti-patterns.md)). Two things worth their tokens that are easy to miss:
   - **Targeted invocations.** How do you run *one* test file or lint *one* path, not the whole suite? Agents iterate on a single file constantly, so the focused form (e.g. `pnpm test src/foo.test.ts`, `pnpm vitest run path`) saves real time. Derive it from the actual scripts, don't assume.
   - **Package-manager exclusivity.** If a manager is pinned (a `packageManager` field, a lockfile, a workspace), say "use `pnpm`, not npm/yarn/npx" — agents reach for `npm` by reflex and corrupt the lockfile or miss workspace wiring.

   Skip the universally-known commands (`npm install`, `git commit`). In a monorepo, **derive the single-package command from the task runner — this is critical to get right.** `pnpm --filter <pkg> <script>` runs the package script *directly*, bypassing the task runner, so it is **not orchestrated or cached**. To keep Turbo's graph + cache, filter *through* turbo: `turbo run <task> --filter=<pkg>` (e.g. `turbo run test --filter=@scope/api`), and use `turbo run --affected` to run only changed packages. Always write `turbo run <task>` (not bare `turbo <task>`) in any file — the shorthand is for one-off terminal use only. Nx is analogous (`nx run <pkg>:<task>`). Read `turbo.json` / `nx.json` and the root scripts; if the root script is already `turbo run <task>`, the targeted form is `pnpm <task> -- --filter=<pkg>` or `turbo run <task> --filter=<pkg>`, never `pnpm --filter`.
5. **Non-obvious architecture.** Boundaries and the "what" — e.g. "`core/` must not import from `web/`". Avoid sprawling "why" essays; they trigger over-exploration.
6. **Gotchas.** The things that bite: money-as-Decimal, a required env var, a codegen step, a test DB mock helper, an auth quirk, a "looks dead but isn't" file. These are the highest-value content in the whole file.
7. **Conventions not visible from a single file.** Patterns that only emerge across files (e.g. "all API calls go through the shared `apiClient` in `lib/http`"). If a convention is obvious from any one file, skip it — the agent learns it in-context.

## What to look for vs. what to skip

| Capture | Skip |
|---|---|
| Commands that differ from the ecosystem default | `npm install`, `git commit`, and other universally-known commands |
| Architectural boundaries / invariants | Exhaustive directory listings the agent can `ls` |
| Repeating gotchas and footguns | One-off historical fixes unlikely to recur |
| Conventions spanning many files | Patterns visible in any single file (learned in-context) |
| Slower-drifting domain concepts | Volatile exact file paths (they drift and rot) |

## Root-file minimum

Start here, then add only what passes the "relevant to nearly every task?" test:

```markdown
# <Project name>

<One sentence: what this is and who it's for.>

## Stack
<Language / framework / runtime — 1–2 lines.>

## Layout
- `path/` — what lives here
- `path/` — what lives here

## Commands
- `<cmd>` — build / test / lint / format / dev (the real ones; include the targeted "one file" form)
```

The `# <Project name>` H1 should be the actual project name, never literally "AGENTS.md" / "CLAUDE.md" — the filename is not information.

Everything beyond this minimum should be either gated with `<important if="...">` or pushed to a referenced file. See [patterns.md](patterns.md) for how to express situational and domain content, and [layout.md](layout.md) for where it physically goes.

## Length targets

- **<300 lines** is the hard ceiling.
- **~100–150 lines** is the empirical sweet spot; gains reverse past ~150.
- **<60 lines** is exemplary for a small project.

If the draft is creeping past these, that's the signal to gate or split — not to keep writing.
