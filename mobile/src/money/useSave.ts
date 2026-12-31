import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

import { useAuthStore } from '../store/auth';
import type { Area } from './area';
import { saveProblem, wasRefused } from './refusals';

/**
 * `unsure`: no answer came back, so the change may have been saved or not.
 * A form then keeps its fields closed and can only send the very same request
 * `again`: the server recognises it and records nothing twice.
 */
export type SavePhase = 'idle' | 'sending' | 'unsure' | 'saved';

export type Saver = {
  phase: SavePhase;
  /** Why nothing was saved, or that nobody knows whether it was. */
  problem: string | null;
  /** The very same request once more. */
  again: () => void;
  /** Ready for the next change on the same screen. */
  reset: () => void;
};

/** How a page starts a change. `done` runs once it is saved. */
export type Saving<T> = Saver & { save: (send: () => Promise<T>, done: () => void) => void };

const sessionNow = () => useAuthStore.getState().sessionNonce;

/**
 * One change: sent once per tap, and never by itself. `remember` puts the
 * server's answer into what the phone has read.
 */
export function useSave<T>(
  area: Area,
  remember: (qc: QueryClient, answer: T) => void,
): Saving<T> {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [phase, setPhase] = useState<SavePhase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef<(() => Promise<void>) | null>(null);
  const afterwards = useRef<(() => void) | null>(null);
  const busy = useRef(false);

  // Only after the render that says "saved": until then a form still asks
  // before it lets go of what was typed. And only for a page in front: one
  // with another page on top of it goes on once it is in front again.
  useFocusEffect(
    useCallback(() => {
      if (phase === 'saved') afterwards.current?.();
    }, [phase]),
  );

  const again = () => {
    if (busy.current || attempt.current === null) return;
    busy.current = true;
    setPhase('sending');
    setProblem(null);
    void attempt.current().finally(() => {
      busy.current = false;
    });
  };

  const save = (send: () => Promise<T>, done: () => void) => {
    if (busy.current) return;
    const startedUnder = sessionNow();
    afterwards.current = done;
    attempt.current = async () => {
      try {
        const answer = await send();
        // Another account's session now: nothing here is theirs to see.
        if (sessionNow() !== startedUnder) return;
        remember(qc, answer);
        setPhase('saved');
      } catch (error) {
        if (sessionNow() !== startedUnder) return;
        setPhase(wasRefused(error) ? 'idle' : 'unsure');
        setProblem(saveProblem(area, error, t));
      }
      // Also after a failure: things are not as this screen shows them, or the
      // change was saved and only its answer was lost.
      void qc.invalidateQueries({ queryKey: area.key });
    };
    again();
  };

  const reset = () => {
    setPhase('idle');
    setProblem(null);
  };

  return { phase, problem, save, again, reset };
}
