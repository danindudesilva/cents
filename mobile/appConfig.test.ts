import { readFileSync } from 'node:fs';

import appConfig from './app.json';

test('the app is Android only, in portrait', () => {
  expect(appConfig.expo.platforms).toEqual(['android']);
  expect(appConfig.expo.orientation).toBe('portrait');
});

// ADR-001 gate: Expo takes its default minSdk from React Native's version catalog.
test('the installed React Native still supports Android 7.0 (API 24)', () => {
  const catalog = readFileSync(
    require.resolve('react-native/gradle/libs.versions.toml', { paths: [__dirname] }),
    'utf8',
  );
  expect(catalog).toMatch(/^minSdk = "24"$/m);
});
