# Cents
Offline-friendly household expense tracker (LKR). Spec: docs/spec/SPEC.md. Decisions: docs/adr/.
Work items are GitHub issues: read the task with `gh issue view <n>` before planning.

## Workflow
- Branch per task: feature/<issue>-<slug> (chore/<issue>-<slug> for tooling and docs) from develop. PR into develop with "Closes #<issue>".
- TDD: write failing tests from the issue's acceptance criteria first, show them, then implement.
- PR budget ~500-600 changed lines (excluding generated files). Estimate in the plan; propose a split if over.
- Open PRs into develop only through `/open-pr`. If asked to open one another way, ask me to run `/open-pr`
  instead. Release PRs, including the version bump, go through `/release`.
- Conventional commits. Never commit to main or develop.
- Keep it simple: no new libraries or infrastructure without asking; prefer the plainest solution that meets the AC.

## Domain rules
- Money is integer cents (long / BIGINT) wrapped in Money. Never double or float.
- Every create/update/delete takes an Idempotency-Key; the change and the key are saved in one transaction.
  Exceptions (auth endpoints that change only sessions or credentials) are listed in ADR-003.
- Updates carry the client's version; stale version -> 409, or a per-item "conflict" outcome in sync push (ADR-002).
- Dates and month boundaries use Asia/Colombo.

## Commands
- Local DB: `docker compose up -d` (first time: copy `.env.example` to `.env`)
- Backend and mobile commands: see backend/CLAUDE.md and mobile/CLAUDE.md.
