# AGENTS.md

A collection of agent skills for Claude, published as the Claude Code plugin marketplace `jtmthf-skills`. Each skill is a folder of instructions/scripts/resources Claude loads on demand. There is no application code and no build system — content is Markdown plus the occasional bash script.

## Layout

- `skills/<name>/` — one skill per folder. `SKILL.md` (frontmatter + body) is the only required file. Optional siblings: `references/` (depth loaded on demand), `agents/` (subagent prompts), `scripts/`, `evals/` (`evals.json` + fixtures).
- `.claude-plugin/marketplace.json` — marketplace manifest with a single plugin (`jtmthf-skills`) whose `skills` array lists every skill folder. All skills ship as one plugin, not one plugin per skill.
- `.agents/skills/` — vendored third-party skills (the AGENTS-standard dir); `.claude/skills/` symlinks into it.
- `README.md` — human-facing skill catalog.

## Adding a skill (two places, both required)

1. Create `skills/<name>/SKILL.md` — scaffold with the `skill-creator` skill, or copy an existing skill's shape.
2. Add `"./skills/<name>"` to the `skills` array of the single `jtmthf-skills` plugin entry in `.claude-plugin/marketplace.json`. A skill not listed there will not install.

Update the `README.md` catalog too for user-facing additions.

## SKILL.md frontmatter

- `name` and `description` are the contract. `description` is the **trigger** — write it as "what it does + when to use it + trigger phrases"; it decides whether the skill fires, so it carries most of the weight.
- Optional fields in use across skills: `license`, `metadata.author`/`version`, `disable-model-invocation`, `user-invocable`, `argument-hint`, `allowed-tools`.
- Keep the body lean; push depth into `references/`. Skills follow the same progressive-disclosure rule they teach.

## Vendored skills

`.agents/skills/skill-creator` comes from `anthropics/skills` and is pinned (source + hash) in `skills-lock.json`. Don't hand-edit it — update via its source.

## "Testing"

No test runner or linter exists. A skill's checks live in `skills/<name>/evals/evals.json` (prompt + expectations), run by the `skill-creator` skill. Eval scratch dirs match `*-workspace/` and are gitignored.
