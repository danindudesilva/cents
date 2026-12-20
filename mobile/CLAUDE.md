# Mobile
Expo / React Native (TypeScript), Android only. Domain rules: root CLAUDE.md.

> Planned commands: they do not run until T13 (#36) creates the project. T13 must confirm or correct them.

## Commands (run from `mobile/`)
- Install: `npm ci`
- Run: `npx expo start`
- Build check: `npx expo export --platform android` (release builds come in T32)
- Tests: `npx jest`
- Lint: `npx tsc --noEmit` and `npx prettier --check .`; fix formatting with `npx prettier --write .`
