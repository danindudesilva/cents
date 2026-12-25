// Jest uses this file instead of the date picker, whose native code only runs on a phone. Tests answer
// the dialog by calling the callbacks that `open` was given.

export const DateTimePickerAndroid = { open: jest.fn() };
