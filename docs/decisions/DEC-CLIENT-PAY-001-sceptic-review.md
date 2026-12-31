# DEC-CLIENT-PAY-001 — sceptic-review record

PRODUCT.md §5 requires a sceptic-review record when a DIRECTION item is promoted into the active slice. This is that record for DEC-CLIENT-PAY-001 (Charter Amendment 14): the review verbatim, the gaps it named and what was taken from each, the reviewer's stated limits, and the founder's decision.

File and line references are to the repository at `538e8f2`, before Amendment 14. "Charter" is `docs/product/forey-charter-v1.0.md`. Two half-sentences about the founder's present work are left out and marked […], because this repository is public. Nothing else in the review was changed.

## Review (verbatim, clean-context reviewer, 2027-01-01)

```
SCEPTIC-REVIEW
Proposal: Give each Job a hand-kept list of client payments (not asked, asked, received), with "time to ask" and "overdue" worked out from dates, one list over all Jobs and a card on Home, as DEC-CLIENT-PAY-001 (part of Charter §31).
Current layer: L0 (bank account, paper, memory; below ADR-001:21-24) → proposed L1 (deterministic, human-entered)
Q1 Evidence: NO EVIDENCE of a documented failure, and the proposal names none. The friction log is empty (FOUNDER_FRICTION_LOG.md:15; git log on every local ref): a missing record, not proof that nothing went wrong. The trigger is one founder request, an anecdote: no late, forgotten or disputed payment, no date, no amount. "Delayed invoicing" (Charter:308) is a claim without a case. […] ADR-002:11 lets the founder choose from "real use and real need"; for payments neither is written down. Certain is only a gap in the app: a Job holds a contract value and nothing about money coming in (models/job.py:80-82).
Q2 Data dependency: A schedule typed in once, two taps per payment, rough dates, the Job's contract value. Wrong from the start: a rough date stands in for what a progress payment really waits for, a finished stage. Stale: building work slips, so later dates must be moved by hand, and an untouched row looks like a correct one. Missing: a receipt nobody typed looks like a client who has not paid; a payment without a date never prompts, and silence reads as "nothing to do". The contract value comes back up to a cent off (format.ts:59-77), under a setting that starts at "No GST" (models/job.py:112-121); changing either leaves no trace (services/jobs.py:228-233).
Q3 Behaviour dependency: Type the schedule in once per Job, then come back each time a claim goes out or money arrives. The effort is small; remembering is the risk: invoice and bank already hold the same facts, and a forgotten tap shows up only as a wrong reminder. Using the app for expenses and attendance (no figures given) shows a habit for costs; it does not carry over by itself to an act that comes up every few weeks. Moving rough dates after each delay comes close to the full-table maintenance DEC-ATTENTION-001 rules out (Charter:91). Observed: NO EVIDENCE […]. Hoped for.
Q4 Failure consequence: The costly error is the silent one. "Received" tapped with the full amount filled in when only part arrived, or the same part entered by two admins, and the payment looks paid. It leaves the overdue list, nobody chases the rest, and only the bank statement shows it. The save key Tasks use is per person and would not stop the second admin (models/task.py:209-214). A forgotten "received" is loud: a client who has paid is chased. No accounting line is crossed as drawn: entered by hand, no bank feed (Charter:1966). Rollback is cheap: hide the screens, keep the tables. But the builder loses the list (no export is mentioned) and those Jobs cannot be deleted.
Q5 Simpler alternative: No code. If invoices come from an accounting package, it already lists what is asked, unpaid and overdue and may stay the source (Charter:136); the proposal does not say what "the founder's own books" are. For what is not asked yet: the contract's payment table on one shared sheet and a phone reminder per due day. At 5 to 10 Jobs (Charter:36) that is a few dozen rows, each touched twice. It falls short on site and next to the costs; no record shows that this matters. If it must be in the app, less will do: the list, "asked" and "received" by hand, what is unpaid in one list, a Home card for overdue only.
Q6 Kill criterion (PROPOSED): The test can hardly fail, only wait: no end day, no running Job means no judgement, and one payment that agrees with the books is enough. That shows the app adds up, not that it was needed. Instead: run from the first payment asked on a running Job to the fourth, four months at most, then compare with the bank once. Off the screens (rows kept) if money still owed shows as received; or over one step in five was entered more than a week late; or fewer than two noted times it saved a look at the books. No running Job within six months of release: off. Thresholds have no baseline. Only the founder signs.
Verdict: insufficient-evidence
```

## The gaps it named, and what was taken

- **The same money twice.** A save key stops one phone's repeat, not a second admin. Taken: every change names the version of the payment the person was looking at; if it was changed since, nothing is saved. The app also asks back when the same amount is entered again within a day.
- **Amount and day filled in beforehand.** Taken: nothing is saved by the first tap. The button that saves names the amount and the day it will record.
- **"Time to ask" is the calendar alone.** Taken: it is a question ("can this be asked for?"), with "not yet" next to it, which moves the day. Forey does not say that a stage is finished.
- **The card on Home.** Taken: overdue and "can this be asked for?" are counted apart; when the list cannot be read, the card says so. The list over all Jobs also shows payments without a day and names active Jobs that have a contract price and no payments. The card is a count with a link, as for Potential Variations, not the screen of Charter §47.
- **Difference to the contract price.** Taken: no difference is worked out. The sum of the list and the contract price stand next to each other, without a verdict; a cent does not count.
- **Sums, ends and days.** Another amount than planned is entered when asking. More than is open is refused: the builder raises the amount or records the rest on the next payment. One transfer for two payments is entered on each. A reduced payment gets the lower amount, with the old one kept in the history. Money paid back is out. A completed Job keeps its payments, and they stay on the list over all Jobs. "Today" is the day on the builder's phone; the server only refuses a day that is not yet today anywhere in Australia.
- **Claim or invoice.** Taken: "asked for" is the `Mark as invoiced externally` of Amendment 6, with its own amount. There is no invoice in Forey. Extra work is a payment typed in like any other; it says nothing about a Variation and has no link to a Potential Variation.
- **Where it stops.** Taken into the decision and the section in PRODUCT.md: no splitting or matching of transfers, credits, statements, GST or BAS figures, and no check of legal or contract limits.

## Reviewer's limits

- Read documents, code and the git history at 538e8f2 only. Nothing was run: no app, test, server, database, phone or network. One sum was done outside the app to check the cent in the contract price.
- The law lines were taken from the proposal and not checked at the source; they are for one state.
- "No evidence" means none in the repository. I asked nobody and saw no bank, invoice or private record of a late or missed payment.
- My context carried project notes beyond the files I was given, some about this plan and about real use. I did not use them as evidence, but I was not fully blind. I am also an AI model, probably of the same family as the author, which a clean context does not change (ADR-001:15).

## How the version taken differs from the smaller one in Q5

- **The question on the expected day.** Q5 has the card for overdue payments only. The founder asked how progress payments are scheduled and to be reminded, so the expected day is used, as a question.
- **A reminder on the phone.** It comes with the pay-day package, not with this one, is switched on per phone, and names no Job, person or amount.
- **Payments not asked for yet are in the list over all Jobs as well**, below the others, so that an empty list means that nothing is open.

## Founder decision (2026-12-31)

1. **Order.** After looking back at what had been built, the founder named client payments and pay day as the next two features: a small first version of each, the full scope later.
2. **Version.** The founder was shown the plan and pictures of the screens, with what is in it and what is out: recorded and reminded only, "asked for" and "received" by hand, part payments, extra work as its own line, no invoices, no bank link, no tax figures. The answer was to start.
3. **Scope of the yes.** These documents, the code, the test server and a test build of the app. Merging and anything on the real server or the real app are asked separately.
4. **What the founder did not have yet.** The answer came before this review. Its verdict, the changes above and the end test in PRODUCT.md go to the founder with the question whether to merge.
