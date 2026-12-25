import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';

import App from './App';

const layout = { x: 0, y: 0, width: 400, height: 800 };

test('the screens end above the keyboard, so it can’t cover a field', async () => {
  await render(<App />);
  const content = screen.getByTestId('above-keyboard');
  await fireEvent(content, 'layout', { nativeEvent: { layout }, persist: () => {} });
  expect(content).toHaveStyle({ paddingBottom: 0 });

  const endCoordinates = { screenX: 0, screenY: 500, width: 400, height: 300 };
  // Jest runs as iOS, where React Native listens for this event. On Android it is keyboardDidShow.
  await act(async () => {
    DeviceEventEmitter.emit('keyboardWillShow', {
      duration: 0,
      easing: 'keyboard',
      endCoordinates,
    });
  });
  expect(screen.getByTestId('above-keyboard')).toHaveStyle({ paddingBottom: 300 });
});
