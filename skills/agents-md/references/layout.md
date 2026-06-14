# Progressive disclosure, loading model, references & layout

## The loading model (read this first — it drives everything)

Progressive disclosure only works if you know what loads *when*. For Claude Code (other tools differ in detail but the shape is the same):

| What | When it enters context |
|---|---|
| Root `CLAUDE.md`/`AGENTS.md`, and any in parent dirs | **At launch, in full** — paid on every request |
| A file pulled in with `@path` from the root | **At launch, in full** — expanded inline. Good for *organization*, saves **zero** tokens |
| A **nested** `AGENTS.md`/`CLAUDE.md` in a subdirectory | **On demand** — only when the agent reads/works on files in that directory |
| `.claude/rules/*.md` with `paths:` frontmatter (Claude-only) | **On demand** — only when the agent touches files matching the glob |
| A topic file (`docs/TESTING.md`) merely *mentioned* | **On demand** — the agent opens it with file tools when the task calls for it |

The single most important consequence: **`@`-importing a file from the root does not shrink the always-on payload** — it loads at launch just like inline text. Real context savings come from putting situational content where it loads on demand: a **nested file**, a **path-scoped rule**, or a **topic file the agent opens itself**.

So the decision for every piece of content is just: *how often is this relevant?*
- **Nearly every session** → root body (or a `@`-import from root if you're factoring it out for editing — same cost, just tidier).
- **Only in one part of the repo** → nested `AGENTS.md` in that directory.
- **Only for a specific kind of task** → topic file, referenced; or `.claude/rules` with `paths:` if Claude-only.

## Progressive disclosure applies to every repo, not just monorepos

A single-package project benefits from nested files too. If migration rules only matter under `src/db/`, put them in `src/db/AGENTS.md` — the agent picks them up exactly when it edits a migration and pays nothing for them the rest of the time. Don't reserve nesting for monorepos; reserve the **root** for what's universal and push everything else down or out.

What goes where:
- **Root file:** project identity (one line), the directory/package map, stack, the real commands, and the handful of conventions true *everywhere*. Minimal.
- **Nested `AGENTS.md`:** what's true only in that directory/package. Nested files **merge** with ancestors and the **nearest file wins**, so never repeat the root here — repetition is paid budget for no gain.
- **Topic files** (`docs/TESTING.md`, `ARCHITECTURE.md`, `SETUP.sh`): situational depth — a test harness, a deploy runbook, the architecture tour — that would bloat the root but is gold when its task comes up.

## Referencing with `@path`

When you do want a file *loaded*, point at it with the `@path` import syntax rather than a markdown link:

```markdown
Project conventions: @AGENTS.md
Shared fixtures (inside services/api/AGENTS.md): @./fixtures.md
```

`@path` is the syntax tools actually resolve (relative paths resolve from the file containing them; imports can nest up to ~4 deep). A markdown link `[setup](./SETUP.sh)` is just prose the agent may or may not act on. The catch is that `@` *loads* the target — see the deliberate-use rules below for when to use it versus a lazy pointer.

Use it deliberately, with the loading model in mind — `@` *resolves reliably* but a root `@import` *loads eagerly*, so it's the right tool only when you want the content loaded:
- **From the root**, `@`-import only things that are always relevant (the most common being the `CLAUDE.md` → `AGENTS.md` bridge). Importing a big situational doc here makes it always-on — usually wrong.
- **From a nested `AGENTS.md`**, a `@`-reference rides along only when that nested file loads — this is how you get a `@`-reference that's *also* progressive (e.g. `services/api/AGENTS.md` doing `@./MIGRATIONS.md`).
- **For a cross-cutting topic file you want lazy** (a deploy runbook relevant anywhere, but only sometimes): a root `@import` would force it always-on, so instead use a **path-scoped rule** (`.claude/rules`, Claude-only) or a **lightweight pointer the agent opens on demand** — a one-line mention with the path. This is the one case where you don't reach for `@`. **Wrapping the `@import` in an `<important if>` does not save you** — the import still expands at launch; only the prose is gated. Inside a root gate, write `see docs/TESTING.md`, not `@docs/TESTING.md`.
- Cap references at ~10–15 total; beyond that the agent won't follow them all.

## AGENTS.md vs CLAUDE.md — supporting both

`AGENTS.md` is the vendor-neutral standard (read by Codex, Cursor, Copilot, Aider, Jules, and 20+ tools). Claude Code reads `CLAUDE.md`. Make `AGENTS.md` the source of truth and bridge to it:

1. **Symlink (recommended):**
   ```bash
   ln -s AGENTS.md CLAUDE.md
   ```
   One file to maintain. On Windows a symlink needs admin/Developer Mode, so prefer option 2 there.

2. **`@`-reference (portable, and lets you add Claude-only notes):** a `CLAUDE.md` whose body is:
   ```markdown
   @AGENTS.md
   ```
   Claude Code expands the import at launch. You can append Claude-specific lines below it. Do the same in each directory that has a nested `AGENTS.md`.

When unsure, default to **AGENTS.md + a `CLAUDE.md` symlink (or `@AGENTS.md` reference)** and say so.

**Keep the mechanism out of the files.** Don't spend in-file lines explaining "AGENTS.md is canonical, CLAUDE.md is a pointer, keep content here." That meta-commentary is paid every request and steers no task. The setup is a one-time fact for a commit message or contributor doc — or an HTML comment (`<!-- maintainer note -->`), which Claude Code strips before loading.

## Don't cross-reference files that auto-load

A nested `AGENTS.md` is discovered automatically when the agent works in its directory. So a root line like `see packages/web/AGENTS.md for web rules` is wasted — the agent gets that file for free when it's there, and pays for the pointer on every *other* request. Reference **out and down** to non-auto-loaded topic files (`@docs/TESTING.md`); never reference toward files the harness already merges.

## Discovery hierarchy (empirical auto-read rates)

Where content lives determines whether the agent ever sees it:

| Location | Read rate |
|---|---|
| The loaded `AGENTS.md`/`CLAUDE.md` itself | ~100% |
| Files **referenced** from it (`@path`) | ~90% |
| Directory-level `README.md` | ~80% |
| Nested READMEs | ~40% |
| Orphaned `_docs/` nothing links to | <10% |

Content must live in a loaded file or be explicitly referenced from one. A great doc nothing points to is invisible.

## Monorepo specifics

Same model, more of it. Nested files merge; the nearest file to the edited code wins; explicit user prompts override all of it (these are defaults, not laws).

- **Root:** monorepo purpose, the package map (navigation is the killer feature), shared tooling and the root commands. No per-package detail.
- **Per-package `AGENTS.md`:** that package's local stack and gotchas only.
- **Shared topic docs** referenced where relevant.

```
AGENTS.md                  # purpose, package map, shared commands
CLAUDE.md -> AGENTS.md     # symlink (or `@AGENTS.md`)
packages/
  api/AGENTS.md            # API-only stack, gotchas
  api/MIGRATIONS.md        # @-referenced from api/AGENTS.md — loads only with the api file
  web/AGENTS.md            # web-only
docs/
  TESTING.md               # @-referenced where testing matters
```

See [patterns.md](patterns.md) for the **monorepo task-runner command** gotcha (e.g. `turbo run <task> --filter=<pkg>`, not `pnpm --filter`).
