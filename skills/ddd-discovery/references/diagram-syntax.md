# Mermaid Diagram Conventions

Use these conventions when producing diagrams during a DDD session.

---

## Phase 1: Event Timeline

`flowchart LR` — events in temporal order. Happy path left to right, failures branch down.

```mermaid
flowchart LR
    OrderPlaced --> InventoryReserved
    InventoryReserved --> PaymentCaptured
    InventoryReserved -->|"if out of stock"| OrderCancelled
```

---

## Phase 2: Bounded Context Clusters

`flowchart TD` with subgraphs. Each subgraph = one context containing its events.

```mermaid
flowchart TD
    subgraph Ordering["Ordering (Core)"]
        OrderPlaced
        OrderCancelled
    end
    subgraph Inventory["Inventory (Supporting)"]
        InventoryReserved
    end
    OrderPlaced --> InventoryReserved
```

---

## Phase 4: Aggregate Class Diagram

`classDiagram` with stereotypes `<<Aggregate Root>>`, `<<Entity>>`, `<<Value Object>>`. Domain types for IDs, not primitives.

```mermaid
classDiagram
    class Order {
        <<Aggregate Root>>
        +OrderId id
        +CustomerId customerId
        +Money total
        +place()
        +cancel()
    }
    class OrderLine {
        <<Entity>>
        +LineNumber lineNumber
        +ProductId productId
    }
    class Money {
        <<Value Object>>
        +Decimal amount
        +String currency
    }
    Order "1" *-- "*" OrderLine
    Order --> Money
```

Composition (`*--`) for root containing children, association (`-->`) for VO usage.

---

## Phase 5: Context Map

`flowchart TD`. Bounded contexts as nodes with type labels. Relationship types as edge labels.

```mermaid
flowchart TD
    Ordering["Ordering<br/>Core Domain"]
    Ordering -->|"customer-supplier"| Inventory["Inventory<br/>Supporting"]
    Billing ==>|"conformist"| PaymentGateway["Payment Gateway<br/>Generic"]
    Ordering -.-|"shared kernel: Money"| Billing
    Ordering -->|"ACL"| LegacyERP["Legacy ERP<br/>Generic"]
    Inventory -.->|"separate ways"| Shipping["Shipping<br/>Supporting"]
```

| Edge style | Meaning |
|---|---|
| `-->|label|` | Customer-Supplier, Partnership |
| `==>|label|` | Conformist (no influence) |
| `-.-|label|` | Shared Kernel |
| `-.->|label|` | Separate Ways |
| `-->|"ACL"|` | Anti-Corruption Layer (downstream side) |

---

## General rules

- One diagram per concept. Don't cram everything into one.
- Domain names, not code names. `OrderPlaced`, not `orderPlacedEvent`.
- Update iteratively — show after each phase, let user correct.
- Annotate ambiguity with `?`: `customer-supplier?`.
- Always inline as fenced Mermaid code block.
