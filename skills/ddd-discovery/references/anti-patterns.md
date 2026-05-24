# DDD Anti-Patterns — Detection Guide

Don't lecture about these. When you spot one, ask the question listed, then explain why it matters only if the user doesn't see the issue.

---

## Anemic Domain Model
**Spot:** User lists attributes but no behaviors. Says "OrderService does X" not "Order does X." All commands are `setStatus()` not `place()` or `cancel()`.
**Ask:** "You're listing what it *has* but not what it *does*. What behaviors belong to this thing?"

## Oversized Aggregate
**Spot:** 5+ entities in one aggregate, unrelated invariants, "we always load everything together."
**Ask:** "Could these be separate aggregates with eventual consistency? What's the minimum data that must be consistent in one transaction?"

## Entity Referencing Other Aggregate Roots Directly
**Spot:** "Order contains a Customer object." Relationships described as "has-a" not "references-by-id."
**Ask:** "Per Vernon: reference by identity only. Use `CustomerId`. When you need Customer data, fetch it separately. What happens when Customer's email changes — should that lock every Order?"

## Missing Anti-Corruption Layer
**Spot:** Downstream context uses upstream terminology directly. Imports upstream domain classes.
**Ask:** "You're using their model directly. Every change to their model forces a change to yours. Would a translation layer at your boundary give you more independence?"

## Domain Logic in Application Services
**Spot:** "The validation happens in the service layer." Business rules described as "before we save, we check..."
**Ask:** "Where does the rule live? The domain object should protect its own invariants. The application service should just coordinate: load, call behavior, save."

## Ubiquitous Language Violations
**Spot:** Same term means different things in one context. Code names don't match business names.
**Ask:** "You just used [term] to mean two different things. One bounded context = one language. Which meaning is correct here? The other may belong in a different context."

## Identity Misuse
**Spot:** User says "we can change the ID." Value object has a database ID. Entity ID is set by the database on save.
**Ask:** "Entity identity must be immutable — it's what makes it the same thing over time. If the ID changes, it's a different entity."

## Transaction Scripts in Repositories
**Spot:** `findOrdersEligibleForCancellation()` — business rules encoded in repository queries.
**Ask:** "A repository should act like a collection. What makes an order eligible for cancellation? That rule belongs in the domain, not in SQL."

## Big Ball of Mud Modules
**Spot:** Packages named `controllers/`, `services/`, `models/` — technical layers, not domain concepts.
**Ask:** "Organizing by layer hides the domain. What if packages were named after concepts: `ordering/`, `inventory/`? A newcomer should find a domain concept in one place."

## Premature CQRS / Event Sourcing
**Spot:** User wants CQRS or ES everywhere. No justification beyond "it's DDD best practice."
**Ask:** "Is this context complex enough to justify the operational cost? Many contexts are fine with CRUD and a repository."

## Unbounded Event Storms
**Spot:** Events triggering events triggering events without clear termination. "Everything is event-driven."
**Ask:** "Not every state change is a domain event. Domain events are things the *business* cares about. Which of these actually matter to the business?"
