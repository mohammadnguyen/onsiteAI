import { useLeaveGuard, type LeaveQuestion } from '../siteLog/useLeaveGuard';
import type { SavePhase } from './useSavePayment';

const UNSAVED: LeaveQuestion = {
  title: 'clientPayments.leave.title',
  body: 'clientPayments.leave.body',
  confirm: 'clientPayments.leave.confirm',
  cancel: 'clientPayments.leave.cancel',
};

/** It may have been saved: the list will tell, once it can be read. */
const NOT_SURE: LeaveQuestion = { ...UNSAVED, body: 'clientPayments.leave.not_sure' };

/** Ask before leaving a form that is filled in and not known to be saved. */
export function useFormGuard(filledIn: boolean, phase: SavePhase): void {
  const sent = phase === 'sending' || phase === 'unsure';
  useLeaveGuard(sent || (filledIn && phase !== 'saved'), sent ? NOT_SURE : UNSAVED);
}
