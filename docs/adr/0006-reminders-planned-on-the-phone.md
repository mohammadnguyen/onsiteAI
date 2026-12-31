# 0006 — Reminders Planned on the Phone

## Status

Accepted (2026-12-31).

## Context

DEC-PAYDAY-001 and DEC-CLIENT-PAY-001 let the app remind the builder of pay day
and of client payments that are expected or overdue. Until now the app could not
reach anybody who had not opened it: the server has no scheduler and sends
nothing. The days are known well ahead, and the lists they follow from are
already read by the phone.

## Decision

- **The phone reminds, not the server.** The app hands iOS a day, a time and a
  text (a local notification), and iOS shows it, also while the app is closed.
  Whether and when is kept on that phone, per account. The server knows nothing
  about it.
- **No push.** `expo-notifications` asks for the right to receive pushes;
  `mobile/plugins/withoutPush.js` takes it out of the build again. No key at
  Apple, no address of a phone on the server.
- **One file knows the package**, `mobile/src/reminders/phone.ts`. It loads it
  when it is first needed, only on an iPhone, and only when its native part is in
  the app: importing it without that part ends the app. Without it the app runs
  and there are no reminders.
- **Planned from what the app read last.** `Reminders`, in the root layout while
  somebody is signed in, works them out again whenever the pay day or the client
  payments were read, and whenever the switch, the time, the day or what the
  phone allows has changed. It asks the server for nothing itself. A list that
  was not read changes nothing; one that the server refuses, or an account that
  is not the builder's, has none.
- **A plan replaces the one before.** The id of a reminder is its kind, day and
  time, and what the phone holds is read back from iOS, never remembered. That
  makes one of a kind a day. Only when the builder moves the time to later on a
  day whose reminder has already come does another one come that day.
- **Allowed means that it is seen.** When every place iOS could show it is
  switched off in the settings of the phone, the page says that the phone does
  not allow it.
- **A date on the clock of the phone**, not a number of seconds from now: it
  stays right when daylight saving starts or ends.
- **One change after the other.** Signing out takes all of them away, and no plan
  that was still being written puts one back.
- **A reminder carries a count at most**: no name, no Job, no amount.

## Consequences

- A phone on which the app was not opened for a while can remind of something
  already done, or not at all: it holds the next 8 pay days and 20 days for
  client payments. The page says when the next one comes.
- Two phones of one account each have their own switch and can both remind.
- iPhone only. Another phone needs its own way to plan and its own trial.
- A new version of `expo-notifications` or of Expo: look at the built app again,
  that it has no `aps-environment`.
- Reminding somebody who does not open the app, or of something only the server
  knows, needs reminders sent by the server: a new decision, not a wider plan.
