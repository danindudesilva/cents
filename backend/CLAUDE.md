# Backend
Spring Boot (Java 21) and Postgres. Domain rules: root CLAUDE.md.

> Planned commands: they do not run until T02 (#25) creates the project. T02 must confirm or correct them.

## Commands (run from `backend/`)
- Build: `./gradlew assemble`
- Unit tests: `./gradlew test` (excludes the JUnit tag `integration`; the Stop hook relies on this)
- Integration tests: `./gradlew integrationTest` (Testcontainers, needs Docker)
- Lint: `./gradlew spotlessCheck`; fix with `./gradlew spotlessApply`
- Everything, before a PR: `./gradlew check` (must include `integrationTest`)

## Rules ([ADR-005](../docs/adr/005-future-extensions.md))
- Features call each other only through service interfaces, never another feature's repositories or tables.
- Ownership/ID checks live only in AccessPolicy. Controllers never compare IDs.
- Amounts use Money, never a raw number type in domain code.
