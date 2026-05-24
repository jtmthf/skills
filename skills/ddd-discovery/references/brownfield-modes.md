# Brownfield Modes

How to reverse-engineer domain models from existing codebases. Always use the **explore subagent** for codebase exploration — never read code inline.

---

## Code exploration signals

| Signal | What to look for |
|---|---|
| Directory structure (`ls`, `tree`) | Module/package boundaries, top-level domain concepts |
| Package manifest | Dependencies between modules |
| Import statements | Coupling between modules |
| Database schema (migrations, ORM models) | Implicit entities, relationships, foreign keys |
| Message queues/topics | Event-driven communication, implicit domain events |
| API routes | Commands (POST/PUT) and queries (GET) |
| Transaction boundaries | Implicit aggregate boundaries |

**Depth rule:** Go one level deeper when a finding is ambiguous. "Module `billing` imports from `ordering`" → investigate what specific types.

---

## Mode: Map (Whole System, Understand Only)

**User intent:** "I have a monolith. Help me understand what's in it."

1. **Ecosystem scan** — Use explore subagent: directories, dependencies, databases, communication patterns.
2. **Candidate boundary detection** — Present findings: "Your code has `ordering/`, `inventory/`, `billing/` modules. Does this match business areas?"
3. **Identify coupling and conflict** — Circular imports, shared databases, naming conflicts, missing concepts.
4. **Produce the map** — Context map of current state. No redesign.

---

## Mode: Understand (Single Module, Understand Only)

**User intent:** "I want to understand this one module before touching it."

1. **Module deep-dive** — Use explore subagent: internal structure, domain objects, behaviors, dependencies inward/outward, database footprint.
2. **Discover implicit model** — Present: "Your `ordering` module contains Order (entity) with `place()`, `cancel()`. It imports from `inventory/` for `reserveStock()`."
3. **Probe for gaps** — "Are there domain rules the code doesn't enforce? Concepts from meetings not in the code?"
4. **Produce the module model** — Diagram + summary.

---

## Mode: Extract (Single Module, Commit to Refactor)

**User intent:** "Extract this module as a proper bounded context."

1. Run Understand mode first.
2. Define the bounded context boundary — what stays, what goes.
3. Identify integrations — what it needs from other contexts, how to get it.
4. Propose integration events — what it publishes.
5. Design extraction sequence — step-by-step refactoring path.

---

## Mode: Redesign (Whole System, Rethink Boundaries)

**User intent:** "Rethink the whole thing."

1. Run Map mode first — "before" picture.
2. Pivot to greenfield event storming (Phase 1+). Don't bias toward current module structure.
3. Gap analysis — compare current state to target state.
4. Prioritize — "What's the first thing we change? Biggest relief for least effort?"
