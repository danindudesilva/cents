# Mobile
Expo / React Native (TypeScript), Android only. Domain rules: root CLAUDE.md.

- Expo SDK upgrades must keep Android minSdk 24 (ADR-001). `appConfig.test.ts` checks it.
- Add Expo and React Native packages with `npx expo install <package>`, which picks the version for our SDK.
- Needs Node 22.13+, 24.3+ or 26+. CI uses 24.

## Commands (run from `mobile/`)
- Install: `npm ci`
- Run: `npx expo start`
- API address: `EXPO_PUBLIC_API_URL`. Development builds default to `http://10.0.2.2:8080`, which is this
  computer as the emulator sees it. Other builds need it set.
- Run on a phone on the same Wi-Fi, with this computer's current address:
  `EXPO_PUBLIC_API_URL="http://$(ipconfig getifaddr en0):8080" npx expo start --go --clear`
- Build check: `npx expo export --platform android` (release builds come in T32)
- Tests: `npx jest`
- Lint: `npx tsc --noEmit`, `npx eslint .` and `npx prettier --check .`; fix formatting with
  `npx prettier --write .`
