# DEC-AI-SUGGEST-001 — sceptic-review record

PRODUCT.md §5 requires a sceptic-review record when a DIRECTION item is promoted into the active slice. This is that record for DEC-AI-SUGGEST-001 (Charter Amendment 13): the review verbatim, the reviewer's stated limits, what became of it, and the founder's decision.

The review looked at a one-page proposal. The plan was written after it and took over part of it. The reviewer also gave the author a list of working points for the plan; it is not part of the verdict and is kept with the plan. "Charter" is `docs/product/forey-charter-v1.0.md`, before Amendment 13; the revisions the other references belong to are named under the reviewer's limits.

## Review (verbatim, clean-context reviewer, 2026-12-21)

```
SCEPTIC-REVIEW
Proposal: In the test app only, a person taps a button on one Site Log entry; a model reads its text and suggests Tasks and Potential Variations, and the person accepts each one (title editable) or dismisses it.
Current layer: L1 (a person decides; a fixed rule pre-fills the entry's first line, backend/app/services/tasks/rules.py:40-57) → proposed L2 in kind (a model following a fixed, versioned procedure), inside the backend. By analogy only: the ladder is written for the development system (ADR-001:5).
Q1 Evidence: NO EVIDENCE of a documented failure of the manual flows. The friction log has no entries on any local ref (FOUNDER_FRICTION_LOG.md:15), and neither row of the private issue list is about making a Task or a flag. Both flows are new (merged 2026-10-20 and 2026-11-27), so this is a missing record, not proof that nothing was missed. The Charter's claim of lost money is an anecdote: founder firsthand, wider validation still required (forey-charter-v1.0.md:1750). The private practice report compares the model with labels, not the manual flow with what people missed. One model family wrote the labels, the answers and the scores, and the prompt was tuned on the same notes. It supports trying the prompt on unseen notes; it supports no claim about accuracy or need.
Q2 Data dependency: The entry's text, a date, the job's name, an outside provider and a person's judgement. Missing: an entry with only a photo or a voice note has no text (backend/app/models/site_log.py:326), and the app sends no time with a note (mobile/src/siteLog/submit.ts:231-242), so the date can only be when the server saved it. Wrong: an entry has one job, so a note about two jobs files both jobs' suggestions under one (backend/app/services/tasks/create.py:148). Stale: an entry can change job without a new version (backend/app/services/site_log/admin.py:189-236). "Never people" is too strong: the text and the job's name can both name them. The practice notes hold little plain English, which DEC-LANG-001 makes first-class (forey-charter-v1.0.md:41).
Q3 Behaviour dependency: Someone must go back to a saved entry, tap, wait, judge each suggestion, and still read the entry for what was not suggested. NO EVIDENCE that anyone will: this is hoped for, not observed. A test app can show that the screens work, but made-up notes count towards neither H1 (forey-charter-v1.0.md:106) nor H3 (:1997). The real app also waits on the founder labelling the official notes, and this build draws on the same founder time, which ADR-001:9 calls the binding constraint.
Q4 Failure consequence: Worst: a change or a Task that the model leaves out looks like "nothing there", and nobody notices until work or money is lost. DEC-DETECTION-001 ranks a missed change as the worse error (forey-charter-v1.0.md:86). Dropping plain facts adds to this, because a Task that the model files as a fact disappears. Next: wrong suggestions accepted out of habit fill the builder's To Check list. Also silent, unless fixed: the existing services would record an accepted suggestion as made by hand, with the entry's first line as what was proposed (tasks/create.py:144,155,182-188; potential_variations/create.py:165,176,204-209), against DEC-EVIDENCE-001. Slow or failed calls show at once, and the manual buttons remain. Rollback is cheap: switch it off; the new tables are additive and accepted records stay.
Q5 Simpler alternative: (a) Measure first: run this exact prompt, answer format and model offline on founder-labelled unseen notes. It needs a founder decision (ADR-002-exception-002-guided-prompt.md:35) but no app code, and made-up notes in an app cannot replace it. (b) No model: let the person tap any line of the entry to start a Task or a flag with that text; today only the first line is offered. (c) For the screens alone: fixed suggestions on a few made-up notes show whether accepting and dismissing feels right. Insufficient, because (b) and (c) cannot point out what the person failed to recognise, which is the commercial claim (forey-charter-v1.0.md:1391-1398), and (a) does not show whether anyone would use it. That is a reason to measure first, not yet a reason to build.
Q6 Kill criterion (PROPOSED): Remove the button, the route and the provider key if, eight weeks after the first test install, this exact model, prompt and answer format has not been measured on founder-labelled unseen notes; or if that measurement misses more than one Potential Variation in ten, or finds more than one suggestion in three wrong. Switch off the same day if an AI-suggested Task or flag exists without an accepted suggestion and a named person, or if the feature answers on the real backend. The thresholds have no baseline; the founder fixes them before any result is seen.
Verdict: insufficient-evidence
```

## Reviewer's limits

- **References:** the repository at `705538a` (backend and mobile match `main` at `239da8e`). ADR-002 exception 002, the runner spec and the runner are cited at `497e0f8` on `claude/extraction-guided-prompt`. The annotation-schema lines come from the working copy, which I did not compare in full with that branch.
- **Nothing was run:** no code, test, app or model, and no server or database access. "No documented failure" means none in the friction log or the issue list. I have no count of Tasks or flags made by hand, or missed.
- **One private report read:** I did not read the notes, labels, answers or per-note scoring behind it, so its results are taken as given. I cannot tell whether the practice notes carried lists of people, suppliers or places.
- **The proposal is one page,** with no schema, API or screen design. My points on accepting, visibility, retries and dates are about what it leaves unsaid, not faults in existing code.
- **No waiting time has been measured,** so I cannot say whether a call fits the app's time limit.
- **Rollback:** I did not check how easily a new "origin" value could be removed from the database again. "Rollback is cheap" covers the feature and its tables, not that value.
- **Not an independent reviewer:** I am Claude Opus 5.5, the model the proposal would use, and from the family that labelled and scored the practice notes. A clean context does not change that (ADR-001:15).

## What became of it

Taken into the version that is built:

- **A question, an end and a same-day switch-off (Q6).** The trial asks whether suggestions work on a phone and save work against typing. It ends by itself eight weeks after it is switched on; Q6 counts from the first test install and makes the end depend on a measurement, the version taken does neither. The same-day switch-off is taken as proposed.
- **The gate for the real app (Q5a, Q6).** Exactly what the app uses is measured on founder-labelled unseen notes first, next to Baseline v0.1.
- **Plain facts are shown (Q4),** so that a Task the model files as a fact can be seen.
- **A record of AI origin says so (Q4).** It carries its origin and the suggestion it came from; the item as returned, the wording as shown and the final wording are kept.
- **The day a date is counted from is shown (Q2),** because the server only knows when an entry reached it.
- **"Never people" is not claimed (Q2).** The text and the Job's name can name people, and the documents say so.

Not taken:

- **Measuring first (Q5a) as a condition for the test app.** The founder chose on 2026-12-21 to connect the test app first and to keep the measurement as a condition for the real one.
- **Letting a person tap any line of an entry to start a Task or a flag, without a model (Q5b).** As the review says, it cannot point out what the person did not recognise.
- **The thresholds of Q6 as a decision.** More than one Potential Variation in ten missed, or more than one suggestion in three wrong, stands in the plan as a proposed limit for the real app. The founder fixes the limits before any result on unseen notes is seen.

Still open: a change or a Task the model leaves out can still look like "nothing there"; a note about two Jobs still files both under one; and nobody has shown that people will go back to an entry and ask.

## Founder decision (2026-12-24)

Asked on the evening of 2026-12-23 whether to start on the test version by the plan, with a sketch of the screen. The message said:

1. **What it does.** On the page of an entry, a person taps a button and gets the Tasks and possible variations AI found. Nothing is created until the person taps "Add". The wording can be changed first, or the suggestion turned down.
2. **What the first version leaves out.** Asking back when a note is unclear, voice and photos, filling in dates or an assignee. It appears on the page of a single entry only, not on the Job page.
3. **Two rules are loosened, for the test app only.** AI-proposed Potential Variations were out, and Baseline v0.1 had to come first, described as 30 notes AI has not seen, labelled by the founder. The real app still waits for it.
4. **What a yes does not cover.** The real app, the real server, and merging the feature. They are asked separately.
5. **Cost and end.** The price of a reading, a proposed monthly limit, and that it switches itself off eight weeks after it is switched on.
6. **What the practice results are worth.** The prompt was tuned on the practice notes, so new notes will go less well.

The answer, on the morning of 2026-12-24: start.

The proposed limits for the real app were not put to the founder by name. They stay proposals.
