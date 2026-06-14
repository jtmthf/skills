# Mining real usage for pain points

> **Claude Code-specific.** The *principle* — ground the file in what the agent
> actually got wrong, not what you imagine it might — is vendor-neutral. The
> *mechanics* here (log location, JSONL schema, recipes) are Claude Code's. Other
> harnesses store history differently or not at all; if you're targeting one,
> port the idea, not the paths. Nothing mined here should be assumed true for
> tools other than Claude Code.

The single best source of "what belongs in this file" is the record of the agent
already failing in this repo. Guesses about gotchas are cheap and often wrong;
a command that errored 30 times is ground truth. Mine four signal classes:

| Signal | What it reveals | Becomes |
|---|---|---|
| **Tool failures** | commands/edits that errored repeatedly | a missing command, a setup step, a gotcha |
| **Tool rejections** | tool calls the user *denied* (often with feedback) | a "don't do X → do Y" rule |
| **Correction prompts** | messages that redirected the agent mid-task | a convention or boundary the file should state |
| **Memory files** | facts already captured out-of-band | promote durable project facts; drop personal ones |

## Run the miner first

```bash
# scripts/mine-usage.sh sits alongside this skill — invoke it by absolute path.
bash <this-skill-dir>/scripts/mine-usage.sh <repo-path> [--since YYYY-MM-DD] [--top N]
```

It finds every transcript whose recorded `cwd` is inside `<repo-path>` and prints
the four categories ranked by frequency. Treat its output as **candidates**, not
conclusions — every row still has to pass the classification rubric below before
it earns a line in the file. Start here; drop to the raw recipes only when you
need to inspect a specific signal more closely.

## Where the data lives

- Transcripts: `~/.claude/projects/<slug>/<session-uuid>.jsonl`, one JSON object
  per line. The `<slug>` is the cwd with `/` and `.` collapsed to `-`, so it's
  **lossy** — don't reverse it. Match on the `cwd` field *inside* the transcripts
  instead (the miner does this; it also catches subdir sessions and worktrees).
- Per-project memory: `~/.claude/projects/<slug>/memory/`.
- Global prompt history: `~/.claude/history.jsonl`.
- User-global instructions: `~/.claude/CLAUDE.md` (personal, cross-project — see
  the rubric).

Key line shapes: `assistant` messages carry `tool_use` blocks in
`.message.content[]`; the matching results come back on the *next* `user` line as
`tool_result` blocks. An error sets `.is_error == true`. Assistant lines also
carry `attributionSkill` / `gitBranch` / `timestamp` if you need to scope.

## Raw recipes

Set `D=~/.claude/projects` and pick the transcripts for your repo first:

```bash
REPO=/abs/path/to/repo
FILES=$(for f in $D/*/*.jsonl; do
  [ "$(jq -rc 'select(.cwd)|.cwd' "$f" 2>/dev/null | head -1)" = "$REPO" ] && echo "$f"
done)
```

**1 — Tool failures, joined to the command that caused them.** The error text
alone doesn't say *what* failed; join it back to its `tool_use` by id:

```bash
jq -rs '
  (map(select(.type=="assistant")|.message.content[]?
       |select(.type=="tool_use")|{(.id):{name,input}})|add // {}) as $tu
  | .[] | select(.type=="user") | .message.content[]?
  | select(.type=="tool_result" and .is_error==true) | . as $r
  | ($tu[$r.tool_use_id]//{name:"?"}) as $t
  | [$t.name, ($t.input.command // "")[0:60],
     ((if (.content|type)=="array" then .content[0].text else .content end)//""|.[0:80])]
  | @tsv' $FILES | sort | uniq -c | sort -rn
```

Recurring `Exit code 1` on one command, `npm`-in-a-pnpm-repo, a missing build
step, "File does not exist" on a path the agent guessed — each is a line the file
should have carried.

**2 — Rejections + the steering feedback.** When a user denies a tool call they
often type *why*; that text is the rule you want, nearly verbatim:

```bash
for f in $FILES; do jq -rc '
  select(.type=="user")|.message.content[]?
  |select(.type=="tool_result" and .is_error==true)
  |(if (.content|type)=="array" then .content[0].text else .content end)
  |select(test("the user said:";"i"))
  |sub("(?s)^.*the user said:";"")|gsub("\n";" ")|.[0:200]' "$f"; done | sort -u
```

**3 — Correction prompts.** Plain-text user turns that redirect (heuristic; skim
for true corrections):

```bash
for f in $FILES; do jq -rc '
  select(.type=="user" and (.isMeta|not) and (.message.content|type=="string"))
  |.message.content|gsub("\n";" ")' "$f"; done \
  | grep -viE '^\s*(<|/|!|\[)' \
  | grep -iE '\b(instead|actually|don.?t|do not|no,|revert|undo|wrong|use .* not|prefer|never|always)\b'
```

**4 — Memory & existing files.** `ls ~/.claude/projects/<slug>/memory/`, read each
entry, and read any existing `AGENTS.md`/`CLAUDE.md` in the repo.

## The rubric: project fact vs. user preference

This is the part that determines whether mining *helps* or *pollutes* the file.
Local logs are one person's sessions, so every signal is entangled with that
person's habits. Only generalizable, repo-true facts belong in a committed
`AGENTS.md`; personal preferences belong in the user's own `~/.claude/CLAUDE.md`
(or a per-user memory), never in the shared file. Classify **every** candidate
before it goes in:

**Promote to the project file** when it is:
- **About the repo, true for any contributor** — a build step, a package-manager
  pin, an architectural boundary, "money is `Decimal` here", "all HTTP goes
  through `lib/apiClient`". Would a brand-new teammate need it? → project.
- **Recurring across multiple sessions** (and ideally across branches/time), not
  a one-off. The miner's count column is your first filter; >1 session is the bar.
- **Not already enforced by tooling** — if a linter/formatter/CI already catches
  it, it's an anti-pattern to restate (see [anti-patterns.md](anti-patterns.md)).

**Keep out (it's a user preference or noise)** when it is:
- **About the person, not the code** — "commit in small chunks", "explain before
  editing", "use caveman mode", tone/workflow style. These describe how *this
  user* likes to work; they're invisible to and unwanted by other contributors.
- **Already in `~/.claude/CLAUDE.md`** — if it lives in the user's global file,
  it's personal by definition; duplicating it into the repo imposes one person's
  setup on everyone. Grep the global file before promoting anything.
- **A sandbox/permission artifact** — a `Bash` rejection because the command hit
  a permission policy (not a project rule) says nothing about the codebase. Only
  promote a rejection when its *feedback* names a repo fact ("use flexRender, not
  cell.getValue()") — that's a convention; the bare denial is not.
- **A one-off** — a single failure from a typo or a transient outage. No pattern,
  no line.

When a signal is genuinely ambiguous (could be either), don't guess silently —
surface it to the user as a question: "I see you repeatedly redirected the agent
to X — is that a project rule worth writing down, or just your preference?"

## Feeding results back into the paths

- **Authoring:** mining is the highest-signal input to the gotchas/conventions
  step. A repo with prior Claude Code history almost always has real failures you
  can convert directly into paired don't/do rules ([patterns.md](patterns.md)).
- **Improving:** mining sharpens both subtraction and addition. A rule that keeps
  getting violated *despite already being in the file* is evidence the file is too
  long to follow (the agent is treating it as optional — the "agent ignores my
  file" symptom) or the rule is phrased weakly; don't just restate it louder,
  shrink the surrounding payload or rewrite the rule as a paired don't/do.
