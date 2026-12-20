# Backend
Spring Boot (Java 21) and Postgres. Domain rules: root CLAUDE.md.

## Commands (run from `backend/`)
- Build: `./gradlew assemble`
- Run locally: `./gradlew bootRun` (needs the local DB; reads the root `.env`)
- Unit tests: `./gradlew test` (excludes the JUnit tag `integration`; the Stop hook relies on this)
- Integration tests: `./gradlew integrationTest` (Testcontainers, needs Docker)
- Lint: `./gradlew spotlessCheck`; fix with `./gradlew spotlessApply`
- Everything, before a PR: `./gradlew check` (must include `integrationTest`)

## Rules ([ADR-005](../docs/adr/005-future-extensions.md))
- Features call each other only through service interfaces, never another feature's repositories or tables.
- Ownership/ID checks live only in AccessPolicy. Controllers never compare IDs.
- Amounts use Money, never a raw number type in domain code.
