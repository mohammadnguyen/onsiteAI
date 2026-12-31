import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import * as phone from './phone';
import type { Reminder, ReminderKind } from './plan';

/** Whether this account wants to be reminded on this phone, and at what time. */
export type Choice = { on: boolean; time: string };

const AT_FIRST: Record<ReminderKind, Choice> = {
  payDay: { on: false, time: '15:00' },
  clientPayments: { on: false, time: '09:00' },
};

/** By account, and only what somebody changed. */
type Choices = Record<string, Partial<Record<ReminderKind, Choice>>>;

type State = {
  /** Null until they were read. Then it is not known what the builder wants,
   * and what the phone holds stays as it is. */
  choices: Choices | null;
  permission: phone.Permission | null;
  /** What the phone really holds; null until it was read. */
  planned: phone.Planned[] | null;
  /** The phone did not take the last plan of these. */
  failed: Partial<Record<ReminderKind, boolean>>;
  load: () => Promise<void>;
  choose: (userId: string, kind: ReminderKind, change: Partial<Choice>) => Promise<void>;
  /** Read again what the phone holds and allows. */
  look: () => Promise<void>;
  ask: () => Promise<void>;
  plan: (kind: ReminderKind, reminders: Reminder[]) => Promise<void>;
  clear: () => Promise<void>;
};

const STORAGE_KEY = 'reminders';

async function readDisk(): Promise<Choices> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  try {
    return (JSON.parse(raw ?? '{}') as Choices | null) ?? {};
  } catch {
    // Nobody can read it. They can be chosen again.
    return {};
  }
}

// The storage is asked for one thing at a time, in the order they came up.
let chain: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work);
  chain = run.catch(() => undefined);
  return run;
}

export const choiceOf = (choices: Choices, userId: string, kind: ReminderKind): Choice =>
  choices[userId]?.[kind] ?? AT_FIRST[kind];

/**
 * The reminders on this phone. Every call ends without an error; when a change
 * did not work, what is shown goes back to what the phone has.
 */
export const useReminders = create<State>()((set, get) => {
  const load = () =>
    inTurn(async () => set({ choices: await readDisk() })).catch(() => undefined);
  const look = async () => {
    try {
      const [permission, planned] = await Promise.all([phone.permission(), phone.planned()]);
      set({ permission, planned });
    } catch {
      // What was known stays.
    }
  };
  return {
    choices: null,
    permission: null,
    planned: null,
    failed: {},
    load,
    choose: async (userId, kind, change) => {
      const before = get().choices;
      if (before === null) return;
      const choice = { ...choiceOf(before, userId, kind), ...change };
      const choices = { ...before, [userId]: { ...before[userId], [kind]: choice } };
      // Shown at once: a switch that waits for the storage jumps back first.
      set({ choices });
      try {
        await inTurn(() => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(choices)));
      } catch {
        // Not kept, so it would be gone with the next start.
        await load();
      }
    },
    look,
    ask: async () => {
      try {
        set({ permission: await phone.askPermission() });
      } catch {
        await look();
      }
    },
    plan: async (kind, reminders) => {
      const failed = await phone.plan(kind, reminders).then(
        () => false,
        () => true,
      );
      set((s) => ({ failed: { ...s.failed, [kind]: failed } }));
      await look();
    },
    clear: async () => {
      await phone.clear().catch(() => undefined);
      set({ planned: null, failed: {} });
    },
  };
});
