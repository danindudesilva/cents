import type { NetInfoChangeHandler, NetInfoState } from '@react-native-community/netinfo';

// Jest uses this file instead of netinfo, whose native code only runs on a phone. The phone is offline,
// so opening the app sends nothing. Tests that need a connection use `mockConnection`.

const addEventListener = jest.fn((listener: NetInfoChangeHandler) => {
  listener({ isConnected: false } as NetInfoState);
  return () => {};
});

export default { addEventListener };
