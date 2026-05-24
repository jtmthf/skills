# DDD Tactical Patterns — Agent Quick Reference

The model already knows Evans and Vernon. This file serves one purpose: the specific question to ask to help the user discover each pattern, and what to look for in code. Don't lecture — ask, then listen.

---

## Entity
**Ask:** "Does this thing need its own unique identity? If you changed every attribute, would it still be the same thing?"
**Code signals:** Classes with `id` fields, primary keys, persisted/retrieved by identity.
**Rule:** Identity must be immutable.

## Value Object
**Ask:** "If you changed every attribute, would it be a different thing? If yes, it's a VO. If no, it's an entity."
**Code signals:** `equals()` on all fields, no `id`, `record` types, `@Embeddable`, immutable.
**Rule:** Must be immutable. Mutable VOs are confused entities.

## Aggregate & Aggregate Root
**Ask:** "What invariants must hold? What data must change together in one transaction? That's your aggregate boundary."
**Code signals:** Transaction boundaries, `@Transactional`, `UnitOfWork`.
**Vernon's rules:** (1) Protect invariants within boundary (2) Design small (3) Reference by identity (4) Eventual consistency across aggregates.

## Domain Event
**Ask:** "What just happened? Name it in past tense. What data does a subscriber need?"
**Code signals:** Past-tense event classes, event dispatchers, event handlers.
**Rule:** Must be past tense. Not commands. Not in-progress.

## Integration Event
**Ask:** "Which contexts need to know about this event? What's the contract? How will it evolve?"
**Code signals:** Event schemas with versions, message queue topics, Avro/Protobuf schemas.
**Key:** Different contract from domain events. Publish after commit. Need versioning.

## Domain Service
**Ask:** "Does this logic belong to a specific entity, or does it operate *on* entities? If it has no home, it's a domain service."
**Code signals:** Stateless service classes named after activities (`PricingEngine`, `FraudDetector`).
**Warning:** Don't overuse — proliferation signals anemic domain model.

## Repository
**Ask:** "How do you get an aggregate from storage? How do you save it back?"
**Code signals:** `XxxRepository`, DAOs, ORM repos, `save()`, `findById()`.
**Rule:** One per aggregate root. Interface in domain, impl in infrastructure.

## Factory
**Ask:** "Is creating this object non-trivial? Are there invariants that must hold from the moment it exists?"
**Code signals:** Factory classes, static factory methods, builders that enforce invariants.

## Saga / Process Manager
**Ask:** "Does this workflow span multiple aggregates or contexts? Does it take significant time? Does failure need compensation?"
**Code signals:** State machines, workflow engines, compensating transactions.
**Vernon's approaches:** (1) Executive component tracking steps (2) Partner aggregates (3) Stateless message enrichment.

## Policy
**Ask:** "When this event fires, does something always happen automatically? Under what conditions?"
**Code signals:** Event handlers that conditionally issue commands, "when-then" rules.

## Read Model
**Ask:** "What does the user need to see before they can take this action? How does that data get populated?"
**Code signals:** Denormalized views, materialized views refreshed by events, CQRS read side.

## Module
**Ask:** "How should we organize code within this bounded context?"
**Code signals:** Package names by domain concept, not technical layer. Good: `ordering/domain`. Bad: `ordering/controllers`.
