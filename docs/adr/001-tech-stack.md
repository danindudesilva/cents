# ADR-001: Tech stack and hosting

Status: Accepted · 2026-12-20

## Context
Cents is an offline-first Android app with a small sync API (SPEC §2). It has to work on Android 7.0 / API 24,
install at ≤ 30 MB, cold-start in ≤ 2 s on a mid-range phone and scroll 500 rows at ≥ 55 fps. The server needs
p95 ≤ 300 ms at 50 req/s, 99.5% availability, daily backups kept 14 days and 10k accounts on one instance (§7).

## Decision
- **Server:** Spring Boot (Java 21) modular monolith, Postgres, Flyway migrations, one instance.
- **App:** Expo (React Native, Hermes), expo-sqlite as the **source of truth** for expenses and budgets, and
  TanStack Query only for online-only calls (auth, change password, delete account). The UI reads SQLite and never
  waits on the network (§5 Sync).
- **Hosting:** Render, with a paid always-on web service and managed Postgres.
- **No message broker.** Every v1 interaction is request/response. Sync is a client pull/push (ADR-002), and
  there is no push notification, background job or second consumer of any event. Deferred work, if it comes up,
  goes in a Postgres outbox table that the app polls.

## Consequences
- **Gate:** pin an Expo SDK whose Android minSdk is still 24, and re-check on every SDK upgrade. If Expo drops
  API 24, this choice breaks §7 and we must stay on the older SDK or reopen the decision.
- Size and speed need Hermes, Play AAB per-ABI delivery and FlashList for the month list. Track these in CI.
- Render free instances sleep, which breaks the 99.5% target and p95, so use a paid instance. Set JVM heap
  limits for the instance's memory.
- Backups must be daily with **exactly** 14-day retention: RPO ≤ 24 h, and deleted-account data has to expire
  within 14 days. If the Render plan's managed retention differs, run a daily `pg_dump` cron to object storage
  with a 14-day lifecycle rule. Rehearse a restore to prove RTO ≤ 4 h.
- **A broker becomes justified when** ≥ 2 independent async consumers react to domain events (e.g. push +
  OCR + bank import), workers need to scale or deploy separately from the API, or outbox polling can't keep up
  with volume or latency. Until then a broker adds a hosted service, failure modes and cost for no requirement.

## Alternatives rejected
- **Native Kotlin app:** smallest APK, but slower to build and a second codebase if iOS comes later.
- **Firebase / Supabase sync:** no control over idempotency keys or reject-on-stale conflicts (ADR-002).
- **WatermelonDB / Realm:** more machinery than a hand-written sync queue over SQLite needs.
- **Node/NestJS server:** viable, but Spring gives mature transactions, Security and Flyway out of the box.
- **Kafka / RabbitMQ now:** see the broker trigger above.
