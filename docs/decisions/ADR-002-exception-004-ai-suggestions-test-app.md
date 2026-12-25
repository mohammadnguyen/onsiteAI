# ADR-002 exception 004 — AI suggestions in the test app ahead of the baseline

**Status:** Accepted (founder, 2026-12-24)
**Excepts:** ADR-002 "Execution order (binding sequence)": step 8 (Code) before step 6 (Baseline v0.1), in the test app only
**Decision it serves:** DEC-AI-SUGGEST-001 (Charter Amendment 13)

## Decision

The package that lets a person in the Forey Test app ask AI to read one Site Log entry, and add, reword or turn down the Tasks and Potential Variations it suggests, may be built and tried before Baseline v0.1 exists.

## What it sets aside

For the test app only, two lines of earlier exceptions:

- Exception 001: "Baseline v0.1 is still required before the AI line resumes, including any work that would let extraction propose Potential Variations."
- Exception 002: "Not covered: extraction in the app (model calls from the backend, candidate storage, confirmation screens), AI-proposed Potential Variations, any other feature."

For the real app both stay in force.

## Reason

- The founder chose on 2026-12-21 to connect the test app first and to keep the baseline as the condition for the real app: labelling the unseen notes takes the founder's own time, and the app would wait for it.
- How suggestions feel on a phone, on a weak connection, next to the forms people use now, cannot be learned in the eval tools.
- It tunes nothing. The app uses the model, prompt (`guided-v2`), answer format and message of the last development run as they are, and a test fails when they differ.

## Scope

- This package only: the change that introduces DEC-AI-SUGGEST-001, with its documents, schema, API, mobile screens and tests, and its trial on the test server with the Forey Test app.
- The held-out corpus is not read, run or used for tuning. An entry that AI reads in the app is marked as exposed before its text leaves, so it cannot be counted as an unseen note later.
- Not covered: the real app and the real server, another prompt version, asking back about unclear notes, voice, photos, a suggested assignee, date or Job, any other feature. ADR-002's sequence is otherwise unchanged.

## Consequences

- The value is unverified: the sceptic review returned `insufficient-evidence` (`DEC-AI-SUGGEST-001-sceptic-review.md`). PRODUCT.md states how the trial is judged and when it ends.
- Using it in the app says nothing about accuracy on unseen notes. The real app needs Baseline v0.1, a measurement on the same unseen notes of exactly what the app uses, and a separate founder decision. A baseline run accepts only the naive prompt (exception 002), so that measurement is a further run, with everything to be compared fixed before a result is seen.
- The CLAUDE.md eval rule: prompt, context and candidate format are the measured ones, so the numbers of the last development run stand. There is no baseline yet to repeat. Any change to one of them ends this and needs a new founder decision.
- Neither the prompt nor the answer format is a boundary (DEC-AI-BOUNDARY-001). What keeps AI from creating a record is in the code and the database: see `docs/adr/0005-ai-suggestions-in-the-backend.md`, which comes with the code.
- Once merged, the code and the tables reach the real server with its next release. They stay switched off there, the server has no key for a model, and the real app does not draw the section.
