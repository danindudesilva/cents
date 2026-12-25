// Jest uses this file instead of expo-secure-store, whose native code only runs on a phone. It has only
// the methods we use.

const items = new Map<string, string>();

export const getItem = jest.fn((key: string): string | null => items.get(key) ?? null);

export const setItem = jest.fn((key: string, value: string): void => {
  items.set(key, value);
});

export const deleteItemAsync = jest.fn(async (key: string): Promise<void> => {
  items.delete(key);
});
