import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { todayISO } from './dates';

const LOOK_EVERY_MS = 60_000;

/**
 * Today (YYYY-MM-DD, on this phone), kept right while a screen stays open.
 *
 * What is overdue depends on it, and the app is left open for days. A screen
 * that nothing else redraws would go on judging by the day it was opened.
 */
export function useToday(): string {
  const [today, setToday] = useState(todayISO);
  useEffect(() => {
    const look = () => setToday(todayISO());
    const timer = setInterval(look, LOOK_EVERY_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') look();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
  return today;
}
