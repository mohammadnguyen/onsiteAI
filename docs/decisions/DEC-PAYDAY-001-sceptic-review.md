# DEC-PAYDAY-001 — sceptic-review record

PRODUCT.md §5 requires a sceptic-review record when something is promoted into the active slice. This is that record for DEC-PAYDAY-001 (Charter Amendment 15): the review verbatim, the gaps it named and what was taken from each, the reviewer's stated limits, and the founder's decision.

File and line references are to the repository at `538e8f2`, before Amendments 14 and 15. "Charter" is `docs/product/forey-charter-v1.0.md`. "Proposal A" is client payments (DEC-CLIENT-PAY-001). Nothing in the review was changed.

## Review (verbatim, clean-context reviewer, 2027-01-01)

```
SCEPTIC-REVIEW
Proposal: Give the builder a pay-day screen: a company setting for how often and when wages are paid, one line per worker with days, hours and a calculated amount, a "paid" tick, a card on Home and a reminder on the phone (working name DEC-PAYDAY-001).
Current layer: L0 (who has been paid and when it is due is kept outside the app, on top of the attendance summary) → proposed L1 (deterministic, human-entered)
Q1 Evidence: NO EVIDENCE of a documented failure. The friction log has no entries (FOUNDER_FRICTION_LOG.md:15). The proposal names no late pay, wrong amount or lost time; it rests on one founder request, an anecdote. The repository holds two traces, neither counted: a comment that admins "kept reading" the summary's week "as a payroll period" (SummaryView.tsx:229-230), and a gap the proposal misses: the screen offers only calendar months and Monday-to-Sunday weeks (SummaryView.tsx:92-103), so "any range of days" is true of the server route alone (api/labour.py:206-213). "Not recorded" is also incomplete: by the code's own rule a wage payment is an ordinary Labour expense (models/labour.py:8-10).
Q2 Data dependency: Attendance, the rate stored with each day, the pay-day setting and the default hours. The amount is a job-cost estimate, off for pay in known ways: a day without hours counts as 10 hours by default (models/org_settings.py:35-42); breaks stay in (services/labour.py:145-148); a full day on two sites on one date costs two (services/labour.py:349-354, 535-539). A rise entered late or a rate filled in later never reaches recorded days (models/labour.py:110-115). Missing: with a rate on only some days the sum is partial, and the worker's line does not say so (SummaryView.tsx:421-425). Stale: changing the default hours re-prices all day-only records, so old pay days show differences nobody made.
Q3 Behaviour dependency: The builder must complete attendance before pay day, pay in the bank, then tick in the app, and correct the amount wherever tax was withheld. Keeping attendance is reported as regular (also ADR-002 close-out:8); the ticking is hoped for: NO EVIDENCE. Where wages are entered as Labour expenses today, the tick is the same fact a second time (DEC-CAPTURE-001, Charter:81). Where it replaces that entry, a Job's cost and "Total paid" fall without a word, because both add up expenses only (budget_summary.py:291-304; jobs/[id]/index.tsx:678-698). The proposal says the tick writes no expense, not whether the builder still should. "Paid" for all is one tap, so unchecked figures can be stored as paid.
Q4 Failure consequence: Somebody is paid twice, short or late while the app says all paid; the worker notices first. Likely causes: an estimate accepted with "all"; days covered twice or never after a setting change; days recorded late; a missing reminder read as "nothing due". The note about tax and super helps, but "everybody ticked" still looks finished. A builder's "paid" is defensible (by analogy, Charter:1966); a calculated amount per worker and period, with corrections and differences, is a pay run without tax (DEC-BOUNDARY-ACCT-001, DEC-NOTNOW-001), and "full scope later" leads further in. Rollback is cheap on the server, but wage records about people stay, and planned reminders keep firing until the app is opened.
Q5 Simpler alternative: The request is for a date setting and a reminder. One layer lower: a repeating event in the phone's calendar, plus two weeks or free dates on the existing summary (the server takes any range). Payments stay Labour expenses. Weak spots: an expense belongs to one Job (expense_write.py:140-141), a bank transfer is split as if it held GST (models/expense.py:265-296), and nothing lists who is unpaid. No record shows this has hurt, so its insufficiency is unproven. In the app, at most: the setting, the reminder, the Home card, a link to the summary for those days and one dated "wages done" per pay day, without amounts. That meets the request as quoted and stays clear of payroll.
Q6 Kill criterion (PROPOSED): The proposal's own test can hardly fail: no end date, "all" meets it in one tap, and it checks use, not whether pay was right. Instead: after four pay days with attendance or ten weeks, whichever is first, it comes off the screens (rows kept) if any of these holds: two pay days not fully ticked within two days; one person paid twice, short or late through the list; fewer than two dated notes that the reminder or card caught something. If more than one line in four needed another amount, the amounts go. No founder decision within a week counts as off. The numbers have no baseline. Only the founder signs.
Verdict: insufficient-evidence
```

## The gaps it named, and what was taken

- **The line to payroll.** Taken into the decision: Forey holds when pay day is and what the builder says was paid. It never says what is owed, carries a difference into another pay day, works out tax, super, overtime or leave, or makes anything for a worker or a bank. A wider version needs both decisions reopened first.
- **Two figures.** Taken: what the attendance costs and what the builder says was paid are two figures with two names in both languages, and both are kept with the payment. The amount is what the worker got; the page says that no tax is taken off. "All" saves only amounts that stand above the button next to a name.
- **What the amount is made of.** Taken: a line says which days have no rate (then it shows no amount at all, not a partial one), which are counted with the default hours, which date has more than one day, and which days are from before this period. Each case has a test, and one test compares the cost with the labour summary.
- **Expenses.** Taken: marking somebody as paid writes no expense, and the page says so. Whoever enters wages as Labour expenses goes on doing that; what a Job costs is counted as before.
- **Days covered.** Taken further than asked: a payment does not cover "from ... to ..." but the attendance records that were on the line, with a copy of each. A record belongs to one payment at most. The two switches the review describes (last full week to "up to pay day", and back) leave nothing out and count nothing twice, whatever the settings are changed to. Both are tested.
- **Calendar.** Taken: a week starts on Monday, as in the summary. Monthly on the 31st is the last day of shorter months and the 31st again after them. A pay day that is moved after some ticks does not list those days again. A fortnight can be moved by a week. A worker can be paid before pay day.
- **After the tick.** Taken: a day recorded late is on the next list and named there. Attendance changed or deleted after the payment is shown on the payment as days and hours.
- **Who is on the list.** Taken: a worker can be taken off the list and put back. The note from the roster stands under the name. A deactivated worker with open days is listed.
- **Two people, one clock.** Taken: changes happen one after the other. If the list has changed since it was read, nothing is saved, and the list then shows who recorded what and when. "Pay day", "paid on" and "today" are Sydney's day.
- **Reminders.** Taken: several pay days are planned ahead; they are removed at sign-out, when switched off and when the list is done; the page shows whether the phone allows them and when the next one comes; Home says when the list could not be read. The half for client payments comes with this package, which builds on theirs. Another phone still learns of a tick only when the app is opened there, and PRODUCT.md says so.

## Reviewer's limits

- Read code and documents only, at commit 538e8f2: no app, phone, server, database, test run or network. How phone calendars and planned reminders behave is general knowledge, not checked.
- Did not check that attendance is in regular real use, how wages are paid and written down today, or how many admins there are.
- Not fully blind: the session carried the project's instructions and a short index of working notes, with a line saying the founder chose these two features next, as a small first version that only records and reminds, and some usage counts, left out here. The proposer's other files were not opened.
- Proposal A was not read; the reminder it shares was judged from this page only.

## How the version taken differs from the smaller one in Q5

Q5 would keep to the setting, the reminder, the line on Home, a link to the summary and one dated "wages done" per pay day, without amounts. The version taken has one line per worker with an amount and a tick, because:

- the founder chose from pictures that showed exactly that, and one "wages done" cannot say who is still open;
- without knowing which days a payment covered, late days and moved pay days are lost or paid twice, which is the costly failure of Q4.

The amounts have their own end test in PRODUCT.md: if more than one line in four needs another one, they go and the ticks stay.

## Founder decision (2026-12-31)

1. **Order.** After looking back at what had been built, the founder named client payments and pay day as the next two features: settings for when wages are paid and a reminder from the app; a small first version of each, the full scope later.
2. **Version.** The founder was shown the plan and pictures of the screens, with what is in it and what is out: days and amounts from the attendance already recorded, changeable, a tick per worker, a reminder; no tax, super, payslips or transfers, and a tick does not become an expense. The answer was to start.
3. **Scope of the yes.** These documents, the code, the test server and a test build of the app. Merging and anything on the real server or the real app are asked separately.
4. **What the founder did not have yet.** The answer came before this review. Its verdict, the changes above and the end test in PRODUCT.md go to the founder with the question whether to merge.
