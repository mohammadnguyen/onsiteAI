/**
 * What an iPhone does with reminders, played by the test. Stands in for
 * expo-notifications:
 *
 *   jest.mock('expo-notifications', () => require('./iphone').notifications);
 */
type Trigger = {
  type: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  repeats: boolean;
};
type Request = {
  identifier: string;
  content: { title: string; body: string; sound: boolean };
  trigger: Trigger;
};
type Status = 'undetermined' | 'granted' | 'denied';
type Response = { notification: { request: { identifier: string } } };
type Handler = { handleNotification: () => Promise<Record<string, boolean>> };

const listeners = new Set<(response: Response) => void>();
let last: Response | null = null;
const responseTo = (identifier: string): Response => ({ notification: { request: { identifier } } });

export const iphone = {
  /** By identifier. */
  held: new Map<string, Request>(),
  /** Shown already, and still on the lock screen. */
  onLockScreen: [] as string[],
  status: 'undetermined' as Status,
  /** Where it shows them, as its owner has set it. Null: it has no such place. */
  places: { banners: true, lockScreen: true, centre: true } as Record<string, boolean | null>,
  /** What its owner says when it asks. */
  owner: 'granted' as Status,
  asked: 0,
  refuses: false,
  handler: null as Handler | null,

  reset(): void {
    iphone.places = { banners: true, lockScreen: true, centre: true };
    iphone.held.clear();
    iphone.onLockScreen = [];
    iphone.status = 'undetermined';
    iphone.owner = 'granted';
    iphone.asked = 0;
    iphone.refuses = false;
    last = null;
  },
  /** What it will say, and when: "2027-03-12 15:00 Pay day today". */
  says(kind = ''): string[] {
    const two = (n: number) => String(n).padStart(2, '0');
    return [...iphone.held.values()]
      .filter((r) => r.identifier.startsWith(kind))
      .map(({ trigger: at, content }) => {
        const when = `${at.year}-${two(at.month)}-${two(at.day)} ${two(at.hour)}:${two(at.minute)}`;
        return `${when} ${content.title}: ${content.body.replace('\n', ' / ')}`;
      })
      .sort();
  },
  /** The days and times it holds, soonest first. */
  moments: (kind = ''): string[] => iphone.says(kind).map((said) => said.slice(0, 16)),
  /** Somebody taps one. The app is running, or is started by it. */
  tap(identifier: string): void {
    last = responseTo(identifier);
    for (const listener of listeners) listener(last);
  },
};

/** The bridge to the native part answers later, never at once. */
const later = () => new Promise((resolve) => setImmediate(resolve));
const answer = () => ({
  status: iphone.status,
  granted: iphone.status === 'granted',
  ios: {
    allowsAlert: iphone.places.banners,
    allowsDisplayOnLockScreen: iphone.places.lockScreen,
    allowsDisplayInNotificationCenter: iphone.places.centre,
  },
});

export const notifications = {
  SchedulableTriggerInputTypes: { CALENDAR: 'calendar' },
  setNotificationHandler: (handler: Handler) => {
    iphone.handler = handler;
  },
  getAllScheduledNotificationsAsync: async () => {
    await later();
    return [...iphone.held.values()];
  },
  scheduleNotificationAsync: async (request: Request) => {
    await later();
    if (iphone.refuses || iphone.status !== 'granted') throw new Error('not allowed');
    iphone.held.set(request.identifier, request);
    return request.identifier;
  },
  cancelScheduledNotificationAsync: async (identifier: string) => {
    await later();
    iphone.held.delete(identifier);
  },
  cancelAllScheduledNotificationsAsync: async () => {
    await later();
    iphone.held.clear();
  },
  dismissAllNotificationsAsync: async () => {
    await later();
    iphone.onLockScreen = [];
  },
  getPermissionsAsync: async () => {
    await later();
    return answer();
  },
  requestPermissionsAsync: async () => {
    await later();
    if (iphone.status === 'undetermined') {
      iphone.asked += 1;
      iphone.status = iphone.owner;
    }
    return answer();
  },
  addNotificationResponseReceivedListener: (listener: (response: Response) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
  getLastNotificationResponse: () => last,
  clearLastNotificationResponse: () => {
    last = null;
  },
};
