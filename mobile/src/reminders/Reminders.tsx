import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useRouter, useSegments } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useMe } from '../api/hooks/useAuth';
import { useOpenPaymentsAsRead } from '../clientPayments/queries';
import { wasRefused } from '../money/refusals';
import { usePayDayAsRead } from '../payDay/queries';
import { useAuthStore } from '../store/auth';
import { todayISO } from '../util/dates';
import { useToday } from '../util/useToday';
import { onTap } from './phone';
import { ahead, forClientPayments, forPayDay, timeOf } from './plan';
import type { Notice, ReminderKind } from './plan';
import { choiceOf, useReminders } from './store';

const PAGES: Record<ReminderKind, string> = {
  payDay: '/pay-day',
  clientPayments: '/client-payments',
};

/**
 * Keeps the reminders on the phone in step with what the app read last, for as
 * long as somebody is signed in, and opens the page of one that was tapped.
 * Shows nothing. It asks the server for nothing either: the lists come from the
 * pages and from the lines on Home.
 */
export function Reminders() {
  const { t } = useTranslation();
  const { load, look } = useReminders.getState();
  useEffect(() => {
    void load();
    void look();
    // They may have been in the phone's own settings.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void look();
    });
    return () => sub.remove();
  }, [load, look]);

  const me = useMe();
  const isOther = me.data !== undefined && me.data.role !== 'admin';
  const payDay = usePayDayAsRead();
  const payments = useOpenPaymentsAsRead();
  useKeptUp('payDay', isOther ? [] : noticesOf(payDay, (now) => forPayDay(now, t)));
  useKeptUp('clientPayments', isOther ? [] : noticesOf(payments, (p) => forClientPayments(p, t)));
  useTaps();
  return null;
}

/** Null while nothing was read: then it is not known. None once the server
 * said no: they are for the builder only. */
function noticesOf<T>(
  q: { data: T | undefined; error: unknown },
  notices: (data: T) => Notice[],
): Notice[] | null {
  if (wasRefused(q.error)) return [];
  return q.data === undefined ? null : notices(q.data);
}

function useKeptUp(kind: ReminderKind, notices: Notice[] | null) {
  const userId = useAuthStore((s) => s.userId);
  const { choices, permission, plan } = useReminders();
  const today = useToday();
  const isKnown = choices !== null && permission !== null && userId !== null;
  const { on, time } = choiceOf(choices ?? {}, userId ?? '', kind);
  const wanted = on && permission === 'allowed' ? notices : [];
  const whole = isKnown && wanted !== null ? JSON.stringify(wanted) : null;
  useEffect(() => {
    if (whole === null) return;
    const reminders = (JSON.parse(whole) as Notice[]).map((n) => ({ ...n, time }));
    void plan(kind, ahead(reminders, todayISO(), timeOf(new Date())));
  }, [kind, whole, time, today, plan]);
}

/** A tap can start the app. Its page opens once the app has arrived on Home. */
function useTaps() {
  const router = useRouter();
  const [first] = useSegments() as string[];
  const hasArrived = first !== undefined && first !== '(auth)';
  const [tapped, setTapped] = useState<ReminderKind | null>(null);
  useEffect(() => onTap(setTapped), []);
  useEffect(() => {
    if (tapped === null || !hasArrived) return;
    setTapped(null);
    router.navigate(PAGES[tapped] as never);
  }, [tapped, hasArrived, router]);
}
