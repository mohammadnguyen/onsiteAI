# ADR-002 exception 005 — Baseline v0.1 labelled for tasks and possible variations only

**Status:** Accepted (founder, 2026-12-25)
**Excepts:** ADR-002 "Execution order (binding sequence)": what the labels behind step 6 (Baseline v0.1) cover
**Decision it serves:** DEC-GATE-H2-001

## Decision

The notes for Baseline v0.1 are labelled by two questions: is there a possible variation, and is there something to do. A "yes" gets one line per item. Plain facts are not labelled, and neither is who, which trade, when or where.

## Reason

- Labelling every fact with its details takes more of the founder's time than there is, and the real app waits for the result (DEC-AI-SUGGEST-001).
- In the app a person can add only Tasks and Potential Variations, and only their wording is taken over. Plain facts are shown and nothing more.

## What the baseline then measures

- Recall and precision of Tasks and of Potential Variations.
- Plain facts that the note does not support. These need no label: the note itself shows it.

It does not measure plain facts that were missed, nor a wrong person, trade or location. DEC-GATE-H2-001 lists those too, so this baseline alone does not pass H2. They stay open in PRODUCT.md, which is unchanged. A wrong time is not measured either.

## Scope

- How held-out notes are labelled (annotation-schema-v0.2 §4.2), the labelling page, the scoring sheets and the record of a run.
- Unchanged: at least 30 real notes, written at the time and seen by no AI; labelled by the founder alone, with nothing suggested; the second, blind pass a week later, which asks the same two questions; the naive prompt for the baseline. What is sent to a model does not change, and nothing in the app does.

## Consequences

- If the app is ever to let a person add plain facts, or to take over a person, a date or a place from a suggestion, those need labels and a measurement first.
- The page explains the two questions with examples. The working reading that a trade's or a supplier's own mistake is not a variation (annotation-schema-v0.2 §4.1) is not put to the founder as a rule: the page says that this is open, and on these notes their own answer counts. The app's prompt (`guided-v2`) leaves such mistakes out, so where the founder answers "yes" to one, the model has missed it.
- A label that covers everything stays valid. It answers the two questions as well.
