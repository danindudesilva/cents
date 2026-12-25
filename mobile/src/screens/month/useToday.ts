import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { type CalendarDate, today, untilTomorrow } from '../../domain/dates';

/** Today in Colombo. Moves on at midnight, and on return to the app (AC-MON-06). */
export function useToday(): CalendarDate {
  const [date, setDate] = useState(today);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      setDate(today());
      clearTimeout(timer);
      timer = setTimeout(refresh, untilTomorrow());
    }
    refresh();
    // The timer doesn't run while Android has the app suspended.
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh();
      }
    });
    return () => {
      clearTimeout(timer);
      listener.remove();
    };
  }, []);
  return date;
}
