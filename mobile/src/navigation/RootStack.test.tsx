import { fireEvent, render, screen } from '@testing-library/react-native';

import App from '../../App';

const heading = (name: string) => screen.findByRole('header', { name });
const tap = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

describe('navigation shell', () => {
  beforeEach(async () => {
    await render(<App />);
  });

  test('opens on Log in', async () => {
    expect(await heading('Log in')).toBeOnTheScreen();
  });

  test('moves between Log in and Sign up', async () => {
    await tap('Sign up');
    expect(await heading('Sign up')).toBeOnTheScreen();
    await tap('Log in');
    expect(await heading('Log in')).toBeOnTheScreen();
  });

  test.each(['Add expense', 'Edit expense', 'Budgets', 'Settings'])(
    'opens %s from the month view',
    async (name) => {
      await tap('Log in');
      expect(await heading('Month')).toBeOnTheScreen();
      await tap(name);
      expect(await heading(name)).toBeOnTheScreen();
    },
  );
});
