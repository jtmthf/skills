# Greenfield Event Storming Phases

How to facilitate each phase. The agent already knows DDD — these instructions are about *how to run the session*, not what DDD is.

---

## Phase 1: Big Picture (Domain Events)

**Goal:** Discover domain events. Build a shared timeline.

**How to facilitate:**

Ask open-ended, one at a time:
1. "Describe your business process from end to end. What happens, in what order?"
2. "And then what?"
3. "What can go wrong? What are the failure cases?"

**As the user describes things, propose past-tense event names:**
- "So when the warehouse finishes picking items, that's `OrderPicked`?"
- Challenge fuzzy language immediately: "You said 'processed.' Do you mean authorized, captured, or something else?"
- If the user mixes in commands ("customer wants to place an order"), redirect: "That's something the customer does. What happened as a result? `OrderPlaced`?"

**Probe edge cases for every happy-path event:**
"What if payment fails? What if the item is out of stock? What if the customer cancels midway?"

**Keep a running event list.** Show it periodically so the user can correct it. Don't worry about context boundaries yet.

**Exit when:** Full happy path is sequenced, key failure paths identified, no major gaps remain. Show a Mermaid timeline.

---

## Phase 2: Boundaries & Hotspots

**Goal:** Cluster events into bounded contexts. Identify Core Domain. Flag hotspots.

**How to facilitate:**

**Propose clusters:** Group events by conceptual cohesion. Name each cluster. "These five events are about inventory. These three are about billing. Does that feel right?"

**Challenge bad boundaries:** "You're putting `InvoiceSent` next to `PackageShipped` — are those the same thing? One's about money, the other about logistics."

**Identify the Core Domain:** "Which of these areas, if done perfectly, gives you a competitive edge?" The Core Domain gets the best design. Supporting and Generic subdomains can be simpler.

**Flag hotspots:** Where confusion, conflict, or disagreement exists. "Three people describe 'fulfillment' differently — that's a hotspot."

**If a codebase exists, explore it now.** After the user has described their domain, use the explore subagent to compare implicit code boundaries against discovered contexts. "Your code has `ordering`, `billing`, `shipping` modules — mostly aligned, but `billing` imports heavily from `ordering`. Tight coupling there."

**Exit when:** Bounded contexts named, boundaries agreed, Core Domain identified, hotspots logged. Show a context cluster diagram.

---

## Phase 3: Process Modeling (per context)

**Goal:** Trace event → command → actor → read model → policy. Surface aggregates.

**How to facilitate:**

For each context's events, walk this loop:
1. "Who or what triggers this event? What command?"
2. "What does the actor need to see before issuing that command?" (read model)
3. "What happens automatically in response?" (policy)

**Challenge gaps:** "You have a `ShipOrder` event but no command that produces it. Who initiates shipping? Is it automatic or human-driven?"

**Surface policies:** "When `OrderPlaced` fires, `InventoryReserved` always follows? That's a policy. What conditions?"

**Identify read models:** "Before a worker picks an order, what do they need to see? Which orders are ready?"

**Exit when:** Each context's events traced, key policies identified, candidate aggregates surfaced.

---

## Phase 4: Aggregate Design

**Goal:** Design aggregates, entities, value objects. Discover invariants.

**How to facilitate:**

**Find invariants first, then draw boundaries.** "What data must always be consistent at the same moment?"

**Identity test for entity vs value object:** "Does this need a unique identity and lifecycle, or is it defined entirely by its attributes?"

**Push back on oversized aggregates:** "You're putting Customer, Order, OrderLine, and Inventory in one aggregate. Every inventory change locks Customer. Can we use eventual consistency?"

**Reference by identity:** When user puts another aggregate root inside this one: "Use `CustomerId` instead. Reference by identity only."

**Name behaviors, not setters:** `order.place()`, `order.cancel()`, not `order.setStatus()`.

**Exit when:** Aggregates, entities, VOs named per context. Invariants documented. Behaviors defined. Show a class diagram.

---

## Phase 5: Context Relationships

**Goal:** Map relationships. Define integration. Discover sagas.

**How to facilitate:**

For each context pair: "How do these relate? Who depends on whom?"

**Propose relationship type based on power dynamic:**

| Type | When |
|---|---|
| Customer-Supplier | Upstream serves downstream |
| Conformist | Downstream has no influence |
| ACL | Downstream needs translation layer |
| OHS / PL | Upstream provides API / shared format |
| Shared Kernel | Shared model subset (high coordination cost) |
| Partnership | Both cooperate |
| Separate Ways | No integration (cheapest) |

**Discover sagas:** "Does this workflow span contexts and take significant time? What are the compensating actions on failure?"

**Challenge shared kernels:** "Is the coordination cost worth it? Could Published Language reduce coupling?"

**Exit when:** Every context pair has a relationship type. Integration events identified. Sagas documented. Show final context map.
