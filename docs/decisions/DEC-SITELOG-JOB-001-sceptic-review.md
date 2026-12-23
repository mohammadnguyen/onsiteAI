# DEC-SITELOG-JOB-001 — sceptic-review record

PRODUCT.md §5 requires a sceptic-review record when a DIRECTION item is promoted into the active slice. This is that record for DEC-SITELOG-JOB-001 (Charter Amendment 12): two reviews verbatim, the reviewer's stated limits, what changed after each, and the founder's decision.

Both reviews looked at larger versions than the one taken: first a list of work per Job to tick off, then a mark set by hand on an entry. What is built starts from the simpler alternative the second review describes in its Q5. Both used DEC-PROGRESS-001 as a working name; it was never registered and stays free for Progress in the sense of Charter §30.

File and line references are to the repository at `705538a` (the branch of PR #28), before Amendment 12. "Charter" is `docs/product/forey-charter-v1.0.md`.

## First review (verbatim, clean-context reviewer, 2026-12-22): a list of work per Job

```
SCEPTIC-REVIEW
Proposal: Give each Job one flat list of its work, kept by hand (not started, in progress, done; day on site; optional source entry; history kept), as a new Slice-1 record under DEC-PROGRESS-001.
Current layer: L0 (memory, free-text entries, Tasks; below ADR-001:21-24) → proposed L1 (deterministic, human-entered)
Q1 Evidence: NO EVIDENCE of a documented failure. The friction log has 0 entries on any local ref (FOUNDER_FRICTION_LOG.md:15; git log). The trigger given is one founder request: an anecdote, with no case, date or cost. "Inaccurate progress" (Charter:297) is a claim without a case. No missed step, wrong answer or lost time is recorded.
Q2 Data dependency: Human taps, a standard list, the Job link, the entry and its version. Stale: an untouched row looks the same as a correct one; its date shows when it was set, not whether it still holds. Missing: a row nobody has checked reads "not started", and "rows above become done" stores states nobody stated. The phone sends no site date or place with an entry (submit.ts:234-235), so neither can be taken from it honestly (DEC-TIME-001, Charter:66). Wrong: an entry moved to another Job (site_log/admin.py:208-236) leaves its update on the old one. The proposal does not say how these are shown or corrected.
Q3 Behaviour dependency: After writing an entry, someone must also pick a row and a state: the same fact a second time (DEC-CAPTURE-001, Charter:81; :1379). About 18 rows on each of 5 to 10 Jobs is the full-table maintenance DEC-ATTENTION-001 rules out (Charter:91; :1478). The proposal names neither rule. Upkeep on real Jobs: NO EVIDENCE. The Charter's own note says small builders resist it (Charter:1754-1756, founder experience and anecdote). Hoped for, not observed.
Q4 Failure consequence: It goes out of date quietly while the Job page and Jobs list keep showing its counts. Likely (inference): a wrong "done" is repeated to a client or a trade, and only a walk on site shows it. Nobody is told. Any active account can cause it on any Job (site_log_access.py:41-43). Rollback is cheap if additive: hide screens and routes, keep the rows, withdraw the decision by Charter PR (PRODUCT.md:229-231). Lasting effect: a Job with rows can no longer be deleted, as with Tasks (services/jobs.py:700-715).
Q5 Simpler alternative: No new record. Show a Job's own Site Log entries, and its Tasks with their states, on the Job page. Both server reads exist (api/site_log.py:316; tasks/views.py:256-257) and no screen uses either by Job: the phone lists only the reader's own entries (site_log/views.py:157-161) and the Job page's Notes tab is a placeholder (jobs/[id]/index.tsx:398-406). No migration, no second entry, nothing to keep up, and it cannot disagree with its source. It needs paging, and a founder ruling because the Job workspace is DIRECTION (Charter:623). Enough to see, on the Job, what was written as started or finished and which follow-ups are open. Not enough for "what is left" or a one-line status. No record shows either is needed, so its insufficiency is unproven. If they prove needed, the next step is a started/finished mark on the entry itself, or one dated "where it is up to" line per Job; neither needs a list to maintain.
Q6 Kill criterion (PROPOSED): Three weeks after it starts on one running Job (extended once if fewer than 5 items really started or finished), judged by a site walk and dated notes, it comes off the screens (data kept) if either holds: fewer than 8 in 10 of the items that really started or finished in the period are right in the list; or fewer than 2 dated cases where it answered a question that Job's entries could not. No founder decision within a week of the end counts as off, so non-use cannot keep it alive. Adding AI or fields is not an accepted answer to failure (principle: Charter:116, :1683). Thresholds have no baseline. Only the founder signs.
Verdict: insufficient-evidence
```

**What changed after it:** the list was set aside. The proposal shrank to a mark on an entry that has already been written, next to a list of the Job's entries.

## Second review (verbatim, same reviewer, 2026-12-22): a mark on an entry

```
SCEPTIC-REVIEW
Proposal: Let a person mark a Site Log entry of a Job as progress with one line and show the newest line per Job, on top of a new per-Job list of all entries, as a Slice-1 record under DEC-PROGRESS-001.
Current layer: L0 (memory, free-text entries) → proposed L1 (deterministic, human-entered)
Q1 Evidence: NO EVIDENCE of a documented failure behind the mark, and the proposal says so: one founder request, an anecdote. Friction log: 0 entries (FOUNDER_FRICTION_LOG.md:15). Two other parts rest on gaps visible in the code: the app says a record can be linked to a job later (en.json:676) and no screen does it; and no screen lists a Job's entries although the server route exists (api/site_log.py:316).
Q2 Data dependency: Someone marking, the entry and its version, the server's clock. Stale: later entries nobody marks stay hidden behind the newest line, so it can state the opposite of the latest entry. Wrong: the "recorded" day is when the server received the entry (models/site_log.py:210-211); the phone's own time is not sent (submit.ts:231-242), so a note sent late outranks newer ones. Missing: voice or photo entries have no line to prefill (tasks/rules.py:43-46).
Q3 Behaviour dependency: One more act per entry, every time, on site or by the builder going through others' entries. Observed: NO EVIDENCE. DEC-CAPTURE-001 holds where a typed line is prefilled and fails for voice or photo entries, which must be typed again (Charter:81). Counting "most such entries are marked" as success turns an optional tap into a review queue (DEC-ATTENTION-001, Charter:91; :1917).
Q4 Failure consequence: An old or partial line is read as the state of the Job, and nobody is told. Any active account can write it (site_log_access.py:41-43). As described, a repeated or late save can put an old line back or restore a mark that was taken off, because only the current line is compared. Once confirmed facts exist, the same statement has two homes (DEC-ONTOLOGY-001, Charter:76). Rollback is cheap: hide the line and its routes, keep the rows; the entry list does not depend on them.
Q5 Simpler alternative: The same package without the mark: a Job's entries on its page with the newest few first lines on a card, the Job's name on each entry, and linking a Job later. No new table, no second act, nothing to keep up, works for voice and photos, and cannot lag behind the entries. Enough for "what was last written about this Job, by whom, when". Not enough if other kinds of entries crowd out progress; how often that happens on real Jobs is not measured. The proposal keeps this list whatever happens to the mark, so it can be tried first. It still needs a founder ruling: Job workspace and Team Visibility are DIRECTION (Charter:623, :821).
Q6 Kill criterion (PROPOSED): Three weeks on running Jobs. The mark comes off the screens (rows kept, entry list stays) if either holds: fewer than 2 dated cases where a marked line answered a question the newest entries did not; or, at 2 of 3 weekly site visits, the newest line was contradicted by the site or by a later entry. The share of entries marked is not a success measure. Thresholds have no baseline. Only the founder signs.
Verdict: insufficient-evidence
```

**What changed after it:** the mark was set aside as well. The proposal became Q5: a Job's entries on its page, and nothing to keep up.

## Reviewer's limits

- Read code and documents only: no app, server, database, phone, test run or network. Q5 in both reviews rests on reading code, not on trying it.
- Did not check what is deployed or which roles the real accounts have.
- Was not shown the private notes used for labelling practice; the proposals gave one count from them. Nothing in the two blocks comes from them.
- Its context carried some project notes beyond the files it was given, including a line about this plan. They were not used as evidence, but the reviewer was not fully blind. The same reviewer wrote both reviews.

## How the version taken differs from Q5

- **One line in the Jobs list.** Q5 does not include it. It is labelled as the latest entry and is one of the entries, so it cannot lag behind them. The risk that it is read as the state of the Job remains (Q4 of the second review); the label and the day are the only guard.
- **Nobody but the builder lists other people's entries.** Q5 leaves this to a founder ruling because Team Visibility (Charter §21) is DIRECTION. The narrower rule was taken: any other user lists only their own.
- **Moving an entry.** The builder can move an entry that sits on the wrong Job, with a reason. The server already allowed it; no screen did it.

## Founder decision (2026-12-22)

1. **Order.** Progress comes before further work on the AI suggestions. ADR-002 exception 003 records that order; this question did not name that document, the one of 2026-12-23 did.
2. **Version.** Asked whether to build the recommended version or a list to tick off, the founder chose the recommended one. The question described: the newest entry under each active Job, the newest five on the Job page and all of them behind it, a Job for an entry saved without one, and that the builder sees everybody's entries while other users see only their own. It also said that this does not pick out which entry is about progress and does not show what is left to do.
3. **Scope of the yes.** These documents, the code, the test server and a test build of the app. Merging and anything on the real server or the real app are asked separately.

## Founder decision (2026-12-23)

Asked after the founder had tried the test build on a phone: whether to merge on these four points, or which of them to change.

1. The value is unproven, with both verdicts `insufficient-evidence`.
2. It is judged after three weeks on real Jobs, by at least two times the phone answered where a Job was up to without asking anybody. In those weeks one thing may change, an easier choice of the Job; nothing else is added.
3. Once an entry has a Job, only the builder moves it to another one, with a reason.
4. The documents say that the founder put this package ahead of the baseline (ADR-002 exception 003).

The answer: get it done first, and change the interface and the way the app is operated as a whole once all features are live. No point was named for a change. This is taken as a yes to the four points, with one difference in the second: an easier choice of the Job is a change to how the app is operated, so it waits for that later pass as well.

Moving an entry is therefore a rule in PRODUCT.md. The registry entry stays as it was and does not mention it. The kill criteria in Q6 of both blocks belong to the versions set aside and are not adopted.
