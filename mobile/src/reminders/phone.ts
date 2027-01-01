/**
 * The reminders this phone holds, and whether it may show them. The only file
 * that knows expo-notifications (docs/adr/0006): the app hands the phone a day,
 * a time and a text, and iOS shows it, also while the app is closed. Nothing
 * is ever pushed to the phone.
 */
import { Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

import type { Moment, Reminder, ReminderKind } from './plan';

type Native = typeof import('expo-notifications');

/** `none`: not an iPhone. `not_asked`: iOS has not asked its owner yet. */
export type Permission = 'none' | 'not_asked' | 'allowed' | 'denied';

let native: Native | null | undefined;

/**
 * Loaded when it is first needed, and only where its native part is there: to
 * import it without that part ends the app, and no `catch` helps against it.
 * A reminder is not worth that, so then there simply are none.
 */
function load(): Native | null {
  if (native !== undefined) return native;
  native =
    Platform.OS === 'ios' && requireOptionalNativeModule('ExpoNotificationScheduler') !== null
      ? (require('expo-notifications') as Native)
      : null;
  // iOS asks what to do with one that comes while the app is open. Show it.
  native?.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  return native;
}

// One change after the other, in the order they were asked for: what signing
// out takes away is not put back by a plan that was still being written.
let chain: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: (n: Native) => Promise<T>, without: T): Promise<T> {
  const run = chain.then(() => {
    const n = load();
    return n ? work(n) : without;
  });
  chain = run.catch(() => undefined);
  return run;
}

export type Planned = Moment & { kind: ReminderKind };

const idOf = (kind: ReminderKind, { day, time }: Moment) => `${kind}:${day}T${time}`;

function read(id: string): Planned | null {
  const found = /^(payDay|clientPayments):(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(id);
  return found && { kind: found[1] as ReminderKind, day: found[2], time: found[3] };
}

/** What the phone really holds. */
export function planned(): Promise<Planned[]> {
  return inTurn(async (n) => {
    const all = await n.getAllScheduledNotificationsAsync();
    return all.map((r) => read(r.identifier)).filter((p) => p !== null);
  }, []);
}

/** From now on the phone holds exactly these of this kind. */
export function plan(kind: ReminderKind, reminders: readonly Reminder[]): Promise<void> {
  return inTurn(async (n) => {
    const wanted = new Set(reminders.map((r) => idOf(kind, r)));
    for (const { identifier } of await n.getAllScheduledNotificationsAsync()) {
      if (read(identifier)?.kind === kind && !wanted.has(identifier)) {
        await n.cancelScheduledNotificationAsync(identifier);
      }
    }
    for (const r of reminders) {
      const [year, month, day] = r.day.split('-').map(Number);
      const [hour, minute] = r.time.split(':').map(Number);
      await n.scheduleNotificationAsync({
        // One with the same id takes the place of the other.
        identifier: idOf(kind, r),
        content: { title: r.title, body: r.body, sound: true },
        // The clock on the wall, wherever the phone is and whatever daylight
        // saving did in between. A `date` trigger counts seconds from now.
        trigger: {
          type: n.SchedulableTriggerInputTypes.CALENDAR,
          year,
          month,
          day,
          hour,
          minute,
          repeats: false,
        },
      });
    }
  }, undefined);
}

/** None are planned any more, and none lie on the lock screen. */
export function clear(): Promise<void> {
  return inTurn(async (n) => {
    await n.cancelAllScheduledNotificationsAsync();
    await n.dismissAllNotificationsAsync();
  }, undefined);
}

type Answer = Awaited<ReturnType<Native['getPermissionsAsync']>>;

/** Allowed, and yet shown nowhere, when its owner has switched off every place.
 * iOS says null for a place it does not have. */
function isSeen({ ios }: Answer): boolean {
  if (ios === undefined) return true;
  const places = [
    ios.allowsAlert,
    ios.allowsDisplayOnLockScreen,
    ios.allowsDisplayInNotificationCenter,
  ];
  return places.includes(true) || !places.includes(false);
}

function permissionOf(answer: Answer): Permission {
  if (answer.granted) return isSeen(answer) ? 'allowed' : 'denied';
  return answer.status === 'undetermined' ? 'not_asked' : 'denied';
}

export async function permission(): Promise<Permission> {
  const n = load();
  return n ? permissionOf(await n.getPermissionsAsync()) : 'none';
}

/** iOS asks the owner of the phone once. After that it only says what they
 * answered, and only its own settings can change it. */
export async function askPermission(): Promise<Permission> {
  const n = load();
  if (!n) return 'none';
  return permissionOf(
    await n.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    }),
  );
}

export function openPhoneSettings(): void {
  void Linking.openSettings();
}

/** Tells of a tap on a reminder, also of the one that started the app. */
export function onTap(tell: (kind: ReminderKind) => void): () => void {
  const n = load();
  if (!n) return () => undefined;
  const seen = (response: { notification: { request: { identifier: string } } }) => {
    // It would be told again the next time somebody listens.
    n.clearLastNotificationResponse();
    const tapped = read(response.notification.request.identifier);
    if (tapped) tell(tapped.kind);
  };
  const listener = n.addNotificationResponseReceivedListener(seen);
  const before = n.getLastNotificationResponse();
  if (before) seen(before);
  return () => listener.remove();
}
