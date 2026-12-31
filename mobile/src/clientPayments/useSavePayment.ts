import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';

import type { ClientPayment } from '../api/clientPayments';
import { useScreenActive } from '../siteLog/useScreenActive';
import { useAuthStore } from '../store/auth';
import { PAYMENTS_KEY, rememberPayment } from './queries';
import { saveProblem, wasRefused } from './refusals';

/**
 * `unsure`: no answer came back, so the change may have been saved or not.
 * A form then keeps its fields closed and can only send the very same request
 * `again`: the server recognises it and records nothing twice.
 */
export type SavePhase = 'idle' | 'sending' | 'unsure' | 'saved';

const sessionNow = () => useAuthStore.getState().sessionNonce;

/** One change to a client payment: sent once per tap, and never by itself. */
export function useSavePayment() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const onScreen = useScreenActive();
  const [phase, setPhase] = useState<SavePhase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef<(() => Promise<void>) | null>(null);
  const afterwards = useRef<(() => void) | null>(null);
  const busy = useRef(false);

  // Only after the render that says "saved": until then a form still asks
  // before it lets go of what was typed. And only for a screen in front.
  useEffect(() => {
    if (phase === 'saved' && onScreen.current) afterwards.current?.();
  }, [phase, onScreen]);

  const again = () => {
    if (busy.current || attempt.current === null) return;
    busy.current = true;
    setPhase('sending');
    setProblem(null);
    void attempt.current().finally(() => {
      busy.current = false;
    });
  };

  const save = (send: () => Promise<ClientPayment | void>, done: () => void) => {
    if (busy.current) return;
    const startedUnder = sessionNow();
    afterwards.current = done;
    attempt.current = async () => {
      try {
        const answer = await send();
        // Another account's session now: nothing here is theirs to see.
        if (sessionNow() !== startedUnder) return;
        if (answer) rememberPayment(qc, answer);
        setPhase('saved');
      } catch (error) {
        if (sessionNow() !== startedUnder) return;
        setPhase(wasRefused(error) ? 'idle' : 'unsure');
        setProblem(saveProblem(error, t));
      }
      // Also after a failure: the payment is not what this screen shows, or
      // the change was saved and only its answer was lost.
      void qc.invalidateQueries({ queryKey: PAYMENTS_KEY });
    };
    again();
  };

  /** Ready for the next change on the same screen. */
  const reset = () => {
    setPhase('idle');
    setProblem(null);
  };

  return { phase, problem, save, again, reset };
}

export type PaymentSaver = ReturnType<typeof useSavePayment>;
