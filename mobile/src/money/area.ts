/**
 * What differs between the features that share this folder: client payments
 * and pay day. In both the builder records by hand what happened to money
 * outside Forey, on pages with the same frame, the same fields and the same
 * care about an answer that never came.
 */
export type Area = {
  /** Its texts in src/i18n. Below `refused` stands one for every refusal. */
  texts: 'clientPayments' | 'payDay';
  /** Every word its service on the server can refuse with. */
  refusals: readonly string[];
  /** Everything read for it sits under this key: one change makes all of it
   * old. */
  key: readonly string[];
};
