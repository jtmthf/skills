#!/usr/bin/env bash
# mine-usage.sh — surface AGENTS.md/CLAUDE.md pain points from Claude Code logs.
#
# CLAUDE CODE-SPECIFIC. Reads local session transcripts under ~/.claude/projects
# and prints a categorized report of recurring pain points:
#   1. Tool failures      — commands/edits the agent ran that errored
#   2. Tool rejections    — tool calls the user denied (often with steering feedback)
#   3. Correction prompts — user messages that redirected the agent
#   4. Memory & existing instruction files
#
# These are *candidates*, not conclusions. Each must still be classified
# (project fact vs. this user's preference) before it earns a line in the file —
# see references/mining-usage.md.
#
# Usage:  mine-usage.sh [REPO_PATH] [--since YYYY-MM-DD] [--top N]
#   REPO_PATH  repo to analyze (default: git toplevel of cwd, else cwd)
#   --since    only sessions on/after this date (default: all)
#   --top      max rows per category (default: 20)

# No `set -e`/`pipefail`: this is a best-effort scraper that pipes jq into
# head/grep (expected SIGPIPE) and tolerates per-file parse errors throughout.
set -u

REPO="" ; SINCE="" ; TOP=20
while [ $# -gt 0 ]; do
  case "$1" in
    --since) SINCE="${2:-}"; shift 2;;
    --top)   TOP="${2:-20}"; shift 2;;
    -h|--help) sed -n '2,22p' "$0"; exit 0;;
    *) REPO="$1"; shift;;
  esac
done

if [ -z "$REPO" ]; then
  REPO="$(git -C "$PWD" rev-parse --show-toplevel 2>/dev/null || echo "$PWD")"
fi
REPO="$(cd "$REPO" 2>/dev/null && pwd || echo "$REPO")"
PROJECTS="$HOME/.claude/projects"

command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }
[ -d "$PROJECTS" ] || { echo "No Claude Code logs at $PROJECTS" >&2; exit 1; }

echo "# Usage mining report"
echo "Repo:   $REPO"
echo "Logs:   $PROJECTS"
if [ -n "$SINCE" ]; then echo "Since:  $SINCE"; fi
echo

# --- Collect transcripts whose cwd is the repo (or a subdir of it) -----------
# Slug-based glob is lossy (both '/' and '.' collapse to '-'), so verify by the
# cwd field recorded inside each transcript. Robust to worktrees and odd paths.
FILES=()
while IFS= read -r f; do
  c="$(jq -rc 'select(.cwd) | .cwd' "$f" 2>/dev/null | head -1)"
  if [ "$c" = "$REPO" ] || [[ "$c" == "$REPO"/* ]]; then FILES+=("$f"); fi
done < <(find "$PROJECTS" -name '*.jsonl' 2>/dev/null)

if [ "${#FILES[@]}" -eq 0 ]; then
  echo "No transcripts found for this repo. Has Claude Code been run here?"
  exit 0
fi
echo "Transcripts analyzed: ${#FILES[@]}"
echo

# Optional date filter expressed as a jq guard reused below.
date_guard='( $since=="" or ((.timestamp // "") >= $since) )'

# --- 1 + 2. Tool failures and rejections ------------------------------------
# Join error tool_results back to their originating tool_use (by id) to recover
# the tool name and, for Bash, the command. Classify rejection vs. failure by
# the error text. Emit TSV: CLASS \t TOOL \t CMD \t MSG
emit_errors() {
  for f in "${FILES[@]}"; do
    jq -rs --arg since "$SINCE" '
      (map(select(.type=="assistant") | .message.content[]?
           | select(type=="object" and .type=="tool_use")
           | {(.id): {name, input}}) | add // {}) as $tu
      | .[]
      | select(.type=="user" and '"$date_guard"')
      | .message.content[]?
      | select(type=="object" and .type=="tool_result" and .is_error==true)
      | . as $r
      | ($tu[$r.tool_use_id] // {name:"?",input:{}}) as $t
      | (if ($r.content|type)=="array"
           then ($r.content[0].text // "") else ($r.content // "" | tostring) end) as $txt
      | (if ($txt|test("doesn.t want to proceed|was rejected|has been denied|permission.*denied|aborted"; "i"))
           then "REJECT" else "FAIL" end) as $class
      | [$class, ($t.name // "?"),
         (($t.input.command // "") | gsub("\n";" ") | .[0:60]),
         ($txt | gsub("\n";" ") | .[0:100])] | @tsv
    ' "$f" 2>/dev/null
  done
}

ERR_TMP="$(mktemp)"; trap 'rm -f "$ERR_TMP"' EXIT
emit_errors > "$ERR_TMP" || true

echo "## 1. Tool failures (recurring) — missing command/gotcha candidates"
echo "    count  tool        signature"
if grep -q '^FAIL' "$ERR_TMP"; then
  grep '^FAIL' "$ERR_TMP" \
    | awk -F'\t' '{cmd=$3; if(cmd=="")cmd=$4; printf "%-11s %s\n", $2, cmd}' \
    | sort | uniq -c | sort -rn | head -n "$TOP"
else
  echo "    (none)"
fi
echo

echo "## 2. Tool rejections — the user said no (often with the rule you want)"
if grep -q '^REJECT' "$ERR_TMP"; then
  grep '^REJECT' "$ERR_TMP" \
    | awk -F'\t' '{printf "  [%s] %s\n", $2, ($3==""?$4:$3)}' \
    | sort | uniq -c | sort -rn | head -n "$TOP"
  echo
  echo "  Steering feedback attached to rejections (the high-value part):"
  for f in "${FILES[@]}"; do
    jq -rc --arg since "$SINCE" '
      select(.type=="user" and '"$date_guard"')
      | .message.content[]?
      | select(type=="object" and .type=="tool_result" and .is_error==true)
      | (if (.content|type)=="array" then (.content[0].text // "") else (.content // "") end)
      | select(test("the user said:"; "i"))
      | sub("(?s)^.*the user said:"; "") | gsub("\n";" ") | .[0:200] | "  → " + .
    ' "$f" 2>/dev/null
  done | sort -u | head -n "$TOP"
else
  echo "    (none)"
fi
echo

# --- 3. Correction prompts ---------------------------------------------------
# Heuristic: plain-text user prompts (not slash-command stdout, not meta) that
# read as a redirection. High recall, not high precision — skim them.
echo "## 3. Correction prompts — direction/approach the agent got wrong"
CORR_RE='\b(no|nope|don.?t|do not|instead|actually|stop|revert|undo|wrong|not what|should (be|have|use)|use .* not|prefer|never|always|rather)\b'
for f in "${FILES[@]}"; do
  jq -rc --arg since "$SINCE" '
    select(.type=="user" and (.isMeta|not) and '"$date_guard"'
           and (.message.content|type=="string"))
    | .message.content | gsub("\n";" ")
  ' "$f" 2>/dev/null
done \
  | grep -viE '^\s*(<|/|!|\[)' \
  | grep -iE "$CORR_RE" \
  | awk '{ if (length($0) <= 160) print "  • " $0 }' \
  | sort -u | head -n "$TOP"
echo

# --- 4. Memory & existing instruction files ----------------------------------
echo "## 4. Memory & existing instruction files"
echo "  Project instruction files:"
( find "$REPO" -maxdepth 4 -iname 'AGENTS.md' -o -iname 'CLAUDE.md' 2>/dev/null \
    | grep -v node_modules || true ) | sed 's/^/    /' | head -n "$TOP"
echo "  Claude Code memory dirs for this repo:"
for d in "$PROJECTS"/*/memory; do
  [ -d "$d" ] || continue
  # only show memory dirs whose sibling transcripts belong to this repo
  parent="$(dirname "$d")"
  if find "$parent" -maxdepth 1 -name '*.jsonl' 2>/dev/null | head -1 \
       | xargs -I{} jq -rc 'select(.cwd)|.cwd' {} 2>/dev/null | head -1 \
       | grep -qx "$REPO"; then
    echo "    $d"
    find "$d" -type f 2>/dev/null | sed 's/^/      /' | head -n "$TOP"
  fi
done
echo
echo "Next: classify each candidate (project fact vs. user preference) per references/mining-usage.md before adding anything."
