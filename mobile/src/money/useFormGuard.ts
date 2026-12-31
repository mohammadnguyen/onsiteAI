import { useLeaveGuard, type LeaveQuestion } from '../siteLog/useLeaveGuard';
import type { SavePhase } from './useSave';

const UNSAVED: LeaveQuestion = {
  title: 'money.leave.title',
  body: 'money.leave.body',
  confirm: 'money.leave.confirm',
  cancel: 'money.leave.cancel',
};

/** It may have been saved: the page will tell, once it can be read. */
const NOT_SURE: LeaveQuestion = { ...UNSAVED, body: 'money.leave.not_sure' };

/** Ask before leaving a form that is filled in and not known to be saved. */
export function useFormGuard(filledIn: boolean, phase: SavePhase): void {
  const sent = phase === 'sending' || phase === 'unsure';
  useLeaveGuard(sent || (filledIn && phase !== 'saved'), sent ? NOT_SURE : UNSAVED);
}
