# ADR-005: Future extensions and v1 seams

Status: Accepted · 2026-12-20

## Context
§2 excludes push, bill scanning (OCR), custom categories, households, bank import and other currencies, but they
are the likely next steps (§8). v1 builds none of them and avoids choices that would force a breaking change later.

## Decision
v1 keeps these seams, and each costs almost nothing today:
- **Data:** a `currency` column on every amount (ADR-004), stable category **codes** (`FOOD_GROCERIES`, never
  labels or enum ordinals) in the DB, API and SQLite, and `expense.source` (always `MANUAL` in v1).
- **`AccessPolicy`:** one server component answers "may this principal act on this record?". In v1 the rule is
  owner == account. Controllers never compare IDs themselves.
- **Service-only cross-feature calls:** auth, expenses, budgets and sync are packages that call each other only
  through service interfaces, never through another feature's repositories or tables.
- **`/v1` grows only by addition:** new optional fields and endpoints only, and clients ignore unknown fields.
  The server rejects clients below a minimum version with HTTP 426 → E17. A breaking change means `/v2`.
- **Generic sync queue:** entries are `(entity_type, op, record_id, base_version, payload)` (ADR-002).

How later features attach:
- **Push:** a device-token table, plus an outbox row written in the same transaction as the triggering change
  and sent to FCM by a poller. Budget warnings move from the app to the server.
- **OCR:** produces a *draft* expense with `source = OCR` and goes through the normal create path and queue.
- **Custom categories:** a per-account `category` table with the 13 seeded as system codes, synced as a new
  `entity_type`. Budgets already key on codes.
- **Households:** records get an owning `household_id`, AccessPolicy checks membership, versioning covers co-editing.
- **Bank import:** a server job creates expenses with `source = BANK` through the expense service, deduplicated
  on a unique `external_ref`. Phones receive them by pull.
- **Broker:** when ADR-001's triggers are met, an outbox relay publishes to it, and producers don't change.

## Consequences
- Each feature is additive (new tables, `entity_type`s and optional fields) and needs no breaking migration.
- Discipline cost: reviews must reject cross-feature repository access and ID checks outside AccessPolicy.

## Alternatives rejected
- **Microservices or a generic plugin/event framework now:** network failure modes, operational cost and
  indirection with one developer, 10k accounts and no second consumer.
- **Building household or category tables now:** speculative schema that the open questions might invalidate.
