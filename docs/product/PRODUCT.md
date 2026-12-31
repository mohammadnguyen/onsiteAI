# PRODUCT.md — Slice-1 Implementation Authority

**Status:** ACTIVE — this document is the current implementation authority.
**Strategic context:** `docs/product/forey-charter-v1.0.md` (Charter v1.0, SIGNED).
**Governance:** `docs/decisions/ADR-001-automation-and-agent-architecture.md`.

Binding Scope: global, slice-1

The scope line above is machine-read by the drift check: every DECIDED registry entry whose `Applies-To` intersects this scope must be acknowledged in this document. Out-of-scope entries (currently the H4/H5 gates) enter this document only when their horizon is promoted — extending the Binding Scope then forces their acknowledgement.

How to read this file: every binding section carries a `Source:` (stable Decision ID in the Charter registry) and an `Ack:` (the normalized hash of that decision as acknowledged here). `scripts/check_decision_drift.py` is a CI gate: if the Charter decision changes, the check fails until this file is reviewed and the Ack updated **in the same commit**. Charter DIRECTION items are **not buildable** unless explicitly promoted into this file first.

---

## 1. What Slice 1 is

One vertical loop, nothing more:

> **Low-friction Capture (voice / text / photo) → Site Log Event with preserved raw Evidence → AI Candidate(s) → Human Confirmation → Structured Site Truth**

Source: DEC-CAPTURE-001 (Charter §42, §62, Amendment 2)
Ack: d15a6ca6c986

Source: DEC-SLICE-001 (Charter §62)
Ack: 6418cdfc4da9

Supporting foundations are limited to what this loop needs: Jobs, project members, project locations, raw evidence storage, Site Log Events, extraction, confirmation, audit history, and basic Tasks where the vertical slice requires them (Charter §62). Nothing downstream (schedule, payments, forecast, quoting) is in Slice 1, except the list of client payments kept by hand and the pay-day list ("Client payments" and "Pay day" below).

---

## 2. Binding decisions

### ICP constraints that shape design

Owner-operated Australian small residential builder; no full-time office admin; ~5 active Jobs, up to ~10; mobile-first because facts originate on site. Design consequence: every Slice-1 interaction must survive one person moving between multiple sites; no workflow may assume desk time or continuous field maintenance.

Source: DEC-ICP-001 (Charter §2)
Ack: 6d3b0899a7d3

### Language

Mixed ZH/EN is a capability, not the customer definition. Pure-English input is first-class everywhere: prompts, UX copy assumptions, and **every eval corpus batch from the first batch**.

Source: DEC-LANG-001 (Charter §3)
Ack: 64ab1b10d48b

### Entry paths

Direct Job creation/import must always work. No feature may make a Forey Quote a prerequisite.

Source: DEC-ENTRY-001 (Charter §8)
Ack: 77a759bea271

### Information spine

Evidence → Candidate → Confirmation → Truth. Candidates live in candidate state/tables; Truth is written only by human confirmation, explicit human action, or deterministic operations on authoritative data.

Source: DEC-TRUTH-001 (Charter §6)
Ack: a347d0f0c005

### AI boundary is below the LLM

The extraction path must be **schema/permission-incapable** of writing Truth-designated records (e.g. variation status, confirmed events). Prompt instructions are not a boundary. Code review must reject any path where model output flows into Truth writes without a confirmation step.

Source: DEC-AI-BOUNDARY-001 (Charter §6, Amendment 5)
Ack: 6770e87d0196

### Evidence and delta retention

Raw evidence (audio, text, image) is stored and never destroyed by extraction. Confirmation records store the full delta: evidence ref, candidate-as-proposed, human edit, final confirmed result. This is a schema requirement from day one — retrofitting is an order of magnitude more expensive.

Source: DEC-EVIDENCE-001 (Charter §6, §17)
Ack: 3f991e60d3e5

### Two timestamps

`occurred_at` and `created_at` are separate columns on event-like records, both always stored. At the raw Evidence layer occurred_at is nullable — unknown stays NULL rather than being manufactured from upload time; a confirmed Site Log Fact must carry occurred_at or an explicit unknown/approximate marker (capture-slice concern).

Source: DEC-TIME-001 (Charter §17)
Ack: 79e4d0c77e8c

### Job attribution is explicit

The authoritative Job on a Capture is set by explicit user selection or confirmation. Navigation context / GPS / contextual intelligence may only prefill a suggestion. Being inside a Job Workspace counts as explicit context. AI inference alone never assigns the final Job. Target: ~one tap.

**Entries without a Job.** An entry can be saved without a Job and is then on none. The builder finds all such entries that have reached the server, whoever wrote them, in one list opened from "My site log": newest first, page by page, with author and day recorded; withdrawn ones are left out. The line that opens it shows how many there are, with a plus when there may be more, and no number when they could not be read. The builder opens an entry and chooses the Job on its page; an entry leaves the list only when it gets a Job or is withdrawn. The app neither chooses nor suggests a Job here. Anybody else finds their own entries, with or without a Job, in their own list. In v1 the builder is the admin role.

Out: a notice, or a number anywhere else; choosing the Job in the list itself, or for several entries at once; marking an entry as belonging to no Job; everybody's entries that do have a Job in one list (Charter §21).

Validation: within four weeks on the real app the builder found an entry of somebody else in this list and put it on its Job. If nobody else saved one without a Job in that time, nothing is judged. Stopping point: this passage. The build goes ahead of ADR-002's baseline step under a scoped exception (`docs/decisions/ADR-002-exception-007-entries-without-a-job.md`).

Source: DEC-JOB-ATTR-001 (Charter Amendment 3)
Ack: 7a156a02619d

### Slice-1 ontology (closed list)

Extraction may propose exactly three top-level Candidate types: **Site Log Fact, Task, Potential Variation**. Issue is not a fourth conditional type — a future Issue workflow requires formally reopening DEC-ONTOLOGY-001 first. Anything else (Progress, Rework, Delay, EOT, Forecast…) is Ontology v2+ **as a Candidate type**: not in prompts, not in schema enums as extractable candidate types. Optional classification metadata inside a Site Log Fact (`fact_category`, closed 12-value list, see annotation-schema-v0.2) is not a Candidate type and is permitted; it creates no separate workflow, module or confirmation object. One Raw Evidence item may produce zero or more Facts, Tasks and Potential Variations. Expense and Labour remain outside this ontology in their existing structured modules.

Source: DEC-ONTOLOGY-001 (Charter Amendment 2, Amendment 10)
Ack: 48604a8dd3b6

### Site Log is the fact/evidence layer

Site Log is the slice's core surface: facts captured by text, voice, photo and attachment; capturing a fact must be substantially easier than filling a site-diary form.

Source: DEC-SITELOG-001 (Charter §16)
Ack: b8e132b6c1ca

### A Job shows its Site Log entries

A saved entry that has a Job is on that Job without another tap. The Job page shows the newest five and opens all of them, newest first, page by page. The Jobs list shows the newest one of each active Job, labelled as the latest entry, never as the state of the Job. An entry without text shows what it holds (for example "1 voice note"). The page of an entry names its Job, and its author when somebody else wrote it.

Who: the builder lists every author's entries, any other user only their own, and the screens say so once the app knows who is reading. In v1 the builder is the admin role. The rule for opening a single entry is unchanged. Listing a Job's entries for the whole team stays out until it is decided (Charter §21).

Linking: an entry saved without a Job can be given one from its own page by its author or the builder. A completed Job shows its entries and takes no new ones.

Moving: once an entry has a Job, only the builder moves it to another one, with a reason, and the page says so before a Job is chosen. The server has had this rule since the Site Log was built; what is new is that the page of an entry offers it.

Time: the day shown is the day the entry was recorded, never presented as the day the work happened (DEC-TIME-001). Recorded means that it reached the server: an entry written without signal carries the day it was sent.

Out: any mark, tick, stage, count or percentage; the word "progress" on these screens; planned dates, payment, acceptance; writing an entry from the Job page; AI on the Job page or in the Jobs list. (The trial on an entry's own page in the test app is a section of its own, "AI suggestions (test app)", and adds nothing to these screens.) Nothing new is stored except a Job chosen by a person, so the display can be taken off without losing anything.

Validation: after three weeks on real running Jobs, at least two dated times the builder found on the phone where a Job was up to instead of asking somebody, and a note of how often the answer was in the entries but too far down. Stopping point: this section; nothing is added to it before that reading. Changes to how these screens look and are operated, an easier choice of the Job among them, wait until the planned features are live and the interface is gone over as a whole (founder, 2026-12-23). The build goes ahead of ADR-002's baseline step under a scoped exception (`docs/decisions/ADR-002-exception-003-job-site-log.md`).

Source: DEC-SITELOG-JOB-001 (Charter §15, §16, Amendment 12)
Ack: f81238ff5412

### Capture-context metadata

Site Log records carry Job, author, location, attachments (with metadata), original content, edit history and audit history where technically appropriate — on top of DEC-TIME-001 timestamps and DEC-EVIDENCE-001 retention. Schema requirement from the first migration that touches these records.

**Correcting and withdrawing.** The author or the builder can correct the text of a saved entry or withdraw the entry, at any time and also when its Job is completed, and says why. Nothing is overwritten: a change is added as a new, complete version with who, when and why. The first version and its evidence stay as captured. The app shows the newest version; the entry's own page says that it was corrected and opens every version to everybody who may read the entry. A withdrawn entry is no longer shown in the lists or on its Job, to which it stays linked; its page keeps text, files and history and says that it was withdrawn, by whom, when and why. Who may open it does not change, and its author finds it again by asking their own list for withdrawn entries. It takes no further correction, Task or flag, and a withdrawal is final. Tasks and flags made from an entry stay as they are; to whoever may open the entry, their pages say when it has been corrected or withdrawn since. In v1 the builder is the admin role.

Out: deleting; changing or removing files; correcting place or time; taking a withdrawal back; notifying anybody; anything on the Job page or in the Jobs list, marks on corrected entries and a way to see withdrawn ones included (nothing is added there before the reading in "A Job shows its Site Log entries").

Validation: within four weeks on the real app, a wrong real entry was corrected or withdrawn by the person who wrote it, without help. Stopping point: this section. The build goes ahead of ADR-002's baseline step under a scoped exception (`docs/decisions/ADR-002-exception-006-correct-entries.md`).

Source: DEC-SITELOG-META-001 (Charter §17)
Ack: 00c2965fdb42

### Address vs internal location

Project address and internal site location are distinct fields. A capture may carry an internal location (e.g. "First Floor Ensuite") separate from the Job address.

Source: DEC-LOCATION-001 (Charter §19)
Ack: 66d5de582714

### Tasks

Task is a Slice-1 Truth object producible as a Candidate from capture; initial statuses To Do / In Progress / Blocked / Done; a Site Log Event generates a Task without re-entry of the same information.

Source: DEC-TASK-001 (Charter §22)
Ack: 4a8f0c5c6672

### Potential Variation (human flag)

A person flags an existing Site Log entry as a possible scope or commercial change for the builder to check, without retyping it, and finds it again by Job. Review states: To Check, Following Up, Follow-up Ended; ending keeps a reason (already in the contract, client not going ahead, handled outside Forey, flagged by mistake or duplicate, other — "other" needs a note). Independent of Task: neither changes the other. Not client approval, a price, entitlement to charge or authority to start work; no amount, approver or signature field exists.

Evidence: the flag pins the entry version the user saw; if the entry changed before saving, the user confirms again. Attachments belong to the entry and are shown as its current list, never as a snapshot of the pinned version.

Who: anyone who can read the entry may flag it; the flagger and the builder may view the flag; only the builder changes its state and reads the builder's note. A viewer who cannot read the entry sees no entry-derived text (the flag's title included) and no attachment summary. In v1 the builder is the admin role; before release the founder confirms that the real accounts' roles match this.

Out: AI-proposed Potential Variations, except as suggestions in the test app ("AI suggestions (test app)" below). Every later stage of the §38 lifecycle (scope review, draft, send, sign, authorise, invoice, pay) stays DIRECTION. The build goes ahead of ADR-002's baseline step under a scoped exception (`docs/decisions/ADR-002-exception-001-manual-potential-variation.md`); validation stays with H3.

Source: DEC-PV-001 (Charter §38, Amendment 11)
Ack: 320ab15b0725

### AI suggestions (test app)

In the Forey Test app (ADR-005) a person can ask AI to read one Site Log entry, on that entry's page. It is there and nowhere else: not on the Job page, not in the Jobs list, no badge, no reminder. The real app does not show it and the real server does not offer it.

What comes back: Tasks and Potential Variations as cards, plain facts as a list that is only shown. The original text stays above them. When it finds none, the page says that AI found no task or variation, never that there is nothing to do.

Adding: one tap creates an ordinary Task or flag in that person's name, through the same create route and under the same rules as one made by hand; a flag still pins the version and the Job on the screen. The wording can be changed first. Nothing else of the suggestion is taken over: no assignee, due date, Job or approval, and the suggested wording of a flag carries no amount. "No" puts a card aside; it can still be added afterwards. Nothing is selected in advance.

Who: the person who asked, while they can read the entry. Nobody else sees the suggestions, not even the builder.

Boundary: the code that calls the model cannot reach the database, and the database refuses a Task or flag of AI origin that does not name a suggestion accepted by the person who created it (DEC-AI-BOUNDARY-001). Kept for every suggestion: the entry version, the item as the model returned it, the wording as shown, the final wording, who decided and when (DEC-EVIDENCE-001).

What leaves the app: the entry's text, its date and time, and the Job's name or that it has none; nothing else, and only when somebody asks. The screen says so and asks for made-up notes only. An entry that AI has read cannot serve as an unseen note in the held-out set; it is marked before the text leaves.

Out: asking back about unclear notes; reading without being asked; voice, photos and PDFs; a suggested assignee, due date or Job; notifications; several entries at once; anything about progress.

Validation: whether it works on a real phone, and whether reading the cards and tapping is less work than typing the same things in by hand. The founder judges it on made-up notes, which count towards no gate (H1, H2, H3). Stopping point: this section. It switches itself off eight weeks after it is switched on, and it is switched off the same day if a record of AI origin exists without its accepted suggestion, or if the feature answers anywhere but the test server. The real app waits for three things: Baseline v0.1 on record; the model, prompt, answer format and input in use measured on the same unseen notes; and a separate founder decision. The build goes ahead of ADR-002's baseline step under a scoped exception (`docs/decisions/ADR-002-exception-004-ai-suggestions-test-app.md`).

Source: DEC-AI-SUGGEST-001 (Charter §22, §38, Amendment 13)
Ack: 1170f57241f3

### Client payments

Each Job has a list of the payments its client is to make, typed in by the builder from the contract: what the contract calls it, the amount the client pays (with GST where the Job has GST) and, if known, the day it is expected. Extra work is a payment typed in like any other. Forey moves no money and sends nothing; clients pay as before.

Asked for: the builder records that they asked the client, outside Forey, with the amount, the day and the day it is due. Received: the builder records the amount and the day the money arrived, in one part or several, also for a payment that was never asked for. Nothing is saved by the first tap: the button that saves names the amount and the day it will record. More than what is still open is refused, and the same amount entered again within a day is asked about. If the payment was changed since the builder last saw it, nothing is saved and they look again.

What follows from the dates is worked out when it is shown, never stored: overdue from the day after the due day, and from the expected day on the question whether it can be asked for. "Not yet" moves the expected day. The app does not say that a stage is finished, or that the contract or the law allows the claim.

Where it shows. On the Job: received, asked for and still open, not asked for yet, with the contract price next to the sum of the list if the Job has one, and no verdict on the two. In one list over all Jobs, completed ones included: every payment not yet received in full, also those without a day, and the active Jobs that have a contract price and no payments. On Home: one line while something is overdue or the question is due, the two counted apart; when they cannot be read, the line says so. It is a count with a link, not the Today screen (Charter §47). Completing a Job changes nothing about its payments.

Who: only the builder sees or changes any of it. In v1 the builder is the admin role.

Kept: for every change who made it, the day it happened and the moment it was entered. A payment asked for or received by mistake is taken back, and a payment without money on it can be taken off the list; both stay on record. A Job with payments cannot be deleted.

Out: invoices and PDFs; sending anything; online payment; reading, matching or splitting bank transfers; credits and money paid back; statements; GST or BAS figures; amounts from a percentage; repeating payments; money held back; any check of what the contract or the law allows; a link to the Site Log, Tasks, flags or progress; AI.

Validation: on running Jobs, from the first payment asked for to the fourth, four months at most, then compared with the bank account once. It comes off the screens, with its records kept, if money still owed shows as received, if more than one step in five was entered over a week late, or if there are fewer than two dated times it saved a look at the books. If no Job with a contract has started by 30 June 2027, the founder decides whether it stays. Stopping point: this section; nothing is added to it before that reading.

Source: DEC-CLIENT-PAY-001 (Charter §31, Amendment 14)
Ack: 733fa8ba4b25

### Pay day

The builder sets how often wages are paid (weekly, fortnightly or monthly), the next pay day, and which days a pay day pays: the last full week, two weeks (Monday to Sunday) or month before it, or everything up to and including it. It can be switched off again. Wages are paid the way they are paid now; Forey pays nobody.

The list of a pay day has one line for every worker with recorded attendance up to its last day that no payment covers: days, hours, and what they cost by the hourly rate kept with each day, worked out as in the labour summary. The line says what it is made of: days without a rate (then it shows no amount), days without hours (counted with the company's default), a date with more than one day on it, days from before this period, a date this worker was already paid for (such a line is recorded on its own). Attendance from before the day the builder started with is not listed; that day is shown and can be changed. A worker who is not paid through the list, for instance because they send a bill, can be taken off it and put back.

Paid: the builder records that a worker was paid, with the amount and the day, one by one or several together, also before pay day. The amount starts as the cost and can be changed; without a cost the builder types it. Nothing is saved by the first tap: the button that saves names the amount and the day, and for several workers every name and amount stands above it. They are saved together or not at all. If attendance, or an entry by somebody else, has changed the list since the builder last saw it, nothing is saved and they look again.

A day of attendance belongs to one payment at most. So nothing is counted twice when the settings change, and a day recorded late, or a pay day nobody marked, is on the next list. Attendance that was changed after the payment is shown on that payment as days and hours, never as money owed, and nothing changes by itself.

Where it shows: a page of its own, opened from the labour tab and from the settings, with the last pay day and those before it. On Home: one line from pay day until nobody on its list is open; when the list cannot be read, the line says so.

The reminder: once it is switched on there, a phone reminds the builder at a time they choose: on pay day, and for client payments on the day one is expected and on the first day one is overdue. At most one of each kind a day, without a name, a Job or an amount; a second one comes only when the builder moves the time to later on a day whose reminder has already come. The phone plans them itself from what the app last read, so a phone on which the app was not opened for a while can remind of something already done, or not remind at all. The page says whether the phone allows it and when the next one comes. Signing out removes them.

Who: only the builder sees or changes any of it. In v1 the builder is the admin role.

Kept: for every payment who recorded it, the day it was paid, the moment it was entered, the attendance it covered as it was then, and the cost next to the amount. A payment recorded by mistake is taken back and stays on record; its days are open again.

The pages say that no tax is taken off, that superannuation is not in it, and that marking somebody as paid writes no expense: what a Job costs is counted as before.

Out: tax, superannuation, payslips, leave, overtime, allowances and awards; anything owed, advanced or carried over; paying, or a file for a bank; writing expenses; subcontractors' bills; workers seeing it; reports to an authority; reminders sent by the server; AI.

Validation: from the first pay day with attendance, after four of them or ten weeks, whichever comes first. It comes off the screens, with its records kept, if two of those pay days were not fully marked within two days, if a worker was paid twice, short or late because of the list, or if there are fewer than two dated times the reminder or the line on Home caught something. If more than one line in four needed another amount, the amounts go. If no pay day with attendance has come by 30 June 2027, the founder decides whether it stays. Stopping point: this section; nothing is added to it before that reading.

Source: DEC-PAYDAY-001 (Charter Amendment 15)
Ack: 748d45ff208b

### Active recall / passive precision

Deliberate captures: tune for recall (a missed client change is worse than one extra confirmation). Passive background detection (when it exists): tune for precision; no false-alert inbox.

Source: DEC-DETECTION-001 (Charter §44)
Ack: 78ead8fb8a09

### Attention budget

Confirmation UX must batch/queue, prioritise material items, and avoid duplicate confirmations. A capture yielding multiple candidates is confirmed in one flow, not N separate interruptions.

Source: DEC-ATTENTION-001 (Charter §46, Amendment 2)
Ack: 1c1fea3cb498

### Personalization boundary

Context injection (people, trades, suppliers, locations, shorthand, prior confirmations) improves input understanding per project/org. Ontology, commercial semantics and Truth-layer rules are global and never adapt per user.

Source: DEC-PERSONALIZATION-001 (Charter §45 + registry)
Ack: be2d49a7782b

### Autonomy (forward constraint)

No autonomous commercial action exists in Slice 1. Any future gate must be deterministic and auditable; confidence scores are never sufficient. Provisional withdrawal threshold 2% correction/reversal.

Source: DEC-AUTONOMY-001 (Charter §58, Amendment 5)
Ack: 6f1265241b91

### Boundaries

No client accounts required; no subcontractor adoption required.

Source: DEC-BOUNDARY-PORTAL-001 (Charter §48, §49)
Ack: c94b9972e91c

Not accounting software: no bank reconciliation, BAS, general ledger, payroll, or full AP/AR accounting. The builder's own record of client payments and of pay day ("Client payments" and "Pay day" above) stays inside this line: nothing in it is read from a bank, matched, credited or reported, no tax or superannuation is worked out, and nothing says what a worker is owed.

Source: DEC-BOUNDARY-ACCT-001 (Charter §50)
Ack: be1d249c590b

External-system compatibility (forward guardrail): native capability adoption is never a prerequisite; core workflows must function without paid third-party API integrations. No Slice-1 build impact — recorded so nothing in Slice 1 or its schema assumes native-only issuance downstream.

Source: DEC-BOUNDARY-EXT-001 (Charter Amendment 6)
Ack: 2bc188a64bef

Active NOT NOW list applies (takeoff, estimating DB, price books, enterprise Gantt/CPM, accounting/payroll, internal chat, mandatory portals, contractual adjudication, liability determination, autonomous approval/pricing/invoicing, benchmarking, worker ranking, broad autonomy).

Source: DEC-NOTNOW-001 (Charter §52)
Ack: 705ac9c0dee5

### Existing surfaces (existing-maintain)

Expenses, labour, budget and related cost views shipped before the Charter hold existing-maintain status: keep them working under the light gate — bug fixes, regression fixes, security and compatibility fixes, test repair, correctness fixes, small UX repairs, necessary maintenance refactors, minimal schema changes required to restore existing behaviour. Do not grow them as "maintenance": no new business workflows, no domain scope expansion, no large new features, no whole-module redesign, and never remove existing capability merely because the Charter does not emphasise it. New capability requires promotion through this document first. The Slice-1 audit assigns every module one of: slice-1-foundation / existing-maintain / untouched-for-now / conflicts-with-decision.

Source: DEC-EXISTING-001 (Charter Amendment 8)
Ack: 4c16d5631ca6

---

## 3. Validation gates for this phase

### H1 — Capture behaviour

3 consecutive weeks, real projects, ≥3 meaningful captures per active site day (floor, not target), ≥80% confirmations resolved within 48h, friction log maintained (`docs/product/FOUNDER_FRICTION_LOG.md`). Founder non-use = product-design failure.

Source: DEC-GATE-H1-001 (Charter §53, Amendment 4)
Ack: 2d12f6e2e943

### H2 — Extraction quality

Corpus mixes EN / ZH / mixed / shorthand / trade & supplier names; pure-English mandatory from batch 1. Extraction metrics: fact recall & precision, Task precision, PV recall & precision, direct-confirm rate, correction time, wrong person/trade/location rate, commercially-important misses. Wrong-Job suggestion rate is capture-attribution telemetry (H1/product measurement, per DEC-JOB-ATTR-001), not an extraction metric. Raw evidence preserved as reusable eval set. See `evals/extraction/annotation-schema-v0.2.md` (CURRENT; v0.1 definitions apply only where v0.2 explicitly inherits them).

Source: DEC-GATE-H2-001 (Charter §54, Amendment 4)
Ack: 6a617ad8020d

### H3 — Commercial proof

Variation protection: 6 weeks founder usage; if no event, +4 weeks on ≥1 seed-builder project; still nothing → reopen the hypothesis. Seed-builder list is private, never committed.

Source: DEC-GATE-H3-001 (Charter §55, Amendment 4)
Ack: 6a5f8a38e45f

---

## 4. Explicitly out of Slice 1

Everything the Charter marks DIRECTION (quoting, estimating, signature, schedule beyond slice needs, payments beyond the list kept by hand ("Client payments" above), cost control, forecast, daily-log assembly, comments, weather chains, scope items, Today screen) and everything in DEC-NOTNOW-001. If work seems to need one of these, STOP and surface it — do not build it "small" as a side effect.

---

## 5. Changing this document

1. Change the Charter (registry entry and/or body) via its own PR.
2. Update the affected PRODUCT.md section and its `Ack:` in the same commit.
3. `python scripts/check_decision_drift.py` must pass in CI.

Slice planning follows the five criteria of DEC-BUILD-001: independent user value, long-term data architecture preserved, operable by existing capacity, defined validation result, explicit stopping point.

Source: DEC-BUILD-001 (Charter §61)
Ack: 8bbd36e32015

Promotion of a DIRECTION item into the active slice requires: a Charter registry entry (or status change to DECIDED), a new binding section here, and a sceptic-review record for the decision.
