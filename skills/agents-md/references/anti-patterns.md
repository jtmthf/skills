# Anti-patterns: what to cut or keep out

Every item here costs tokens on every turn while adding little or negative value. Cut on sight during the improving path; never add during authoring.

## Cut these

- **Linter / formatter *rules* — but keep the *commands*.** This distinction matters and is easy to get wrong. Cut the style *rules* ("2-space indent", "single quotes", "no trailing commas", "max line 100") — tools enforce these deterministically and for free, so spending always-on budget restating them makes the agent worse at everything else for zero gain. Replace the whole list with one line telling the agent not to hand-match style because the formatter handles it. But the lint / format / test / build *commands themselves belong in the file* — the agent should run them to verify its work. Running a linter is correct and useful; *being* a linter (manually conforming to rules it would enforce) is the waste. So: drop "use single quotes", keep "`pnpm lint`".

- **Auto-generated boilerplate.** Files produced by `/init` or similar that were never hand-edited tend to be generic and bloated. This is the single highest-leverage file in the harness — it deserves to be hand-written.

- **Inline code snippets that drift.** A pasted function will be wrong within weeks and the agent will trust it anyway. Prefer a `file:line` pointer to the live example. Keep only tiny, stable illustrative snippets.

- **Volatile exact paths.** `src/components/Button/index.tsx` rots as the repo moves. Document the slower-drifting concept ("UI primitives live under `src/components`") instead of brittle full paths.

- **Patterns already visible in the code.** If reading any single file teaches the convention, the agent learns it in-context — documenting it is pure redundancy. Reserve the file for cross-file conventions and invisible gotchas.

- **Vague guidance.** "Write clean, maintainable code", "follow best practices", "be careful". These consume budget and steer nothing. If you can't make it specific and actionable, drop it.

- **Stale or contradictory instructions.** Worse than useless: the agent treats the doc as current truth, so a wrong line actively poisons every session. Audit for currency; delete on sight.

- **Sprawling architecture essays.** A 30-paragraph "why we built it this way" or 30+ unmatched warnings drives the agent to over-explore — it goes and reads irrelevant files to reconcile the prose. Describe boundaries and the "what"; skip the exhaustive "why".

- **Meta-commentary about the file itself.** Lines explaining that "AGENTS.md is the canonical file read by Codex and CLAUDE.md is a thin pointer…" are paid on *every* request and steer no task. The reader is already reading the file; it doesn't need to be told what it is. Keep the maintenance rationale in a commit message or a contributor doc, not in the always-on payload.

- **Cross-references to nested files that auto-load.** In a monorepo, the per-package `AGENTS.md` nearest the edited code is discovered automatically (nearest-file-wins). So a root line like "see `packages/web/AGENTS.md` for web rules" is wasted budget — the agent gets that file for free when it works there. Reference *out* to non-auto-loaded docs (e.g. `docs/DEPLOY.md`); don't reference *down* to files the harness already merges.

## Watch the whole doc environment, not just the entry file

Bloat hides outside AGENTS.md too — a thicket of `_docs/`, overlapping READMEs, and half-stale guides surrounding the file. Audit the neighborhood. Orphaned docs that nothing references are read <10% of the time (see [layout.md](layout.md)), so they're dead weight at best and contradictory context at worst. Consolidate or delete.

## The tension to resolve honestly

There are two schools:

- **Single-file camp (HumanLayer):** fragmentation forces discovery tool-calls and splits attention; keep one lean file with `<important if>` gating.
- **Split camp (AGENTS.md ecosystem):** content that loads only when needed costs ~0 tokens the rest of the time; push domain depth out.

Both are right *if you split correctly* — and "correctly" depends on the loading model ([layout.md](layout.md)). The split camp's "costs ~0 until needed" is only true for content that **loads on demand**: a **nested `AGENTS.md`**, a **path-scoped rule**, or a **topic file the agent opens itself**. It is **not** true of a root-level `@import`, which loads at launch and costs exactly as much as inlining it — splitting there buys tidiness, not budget.

Resolution: the always-on portion (root body + anything `@`-imported at root) must stay lean regardless; put everything situational where it loads on demand. This isn't a monorepo-only move — a single-package repo can nest an `AGENTS.md` under a subdirectory just as well.
