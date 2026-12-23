# 0005 — AI Suggestions in the Backend

## Status

Accepted (2026-12-24).

## Context

DEC-AI-SUGGEST-001 lets a person in the Forey Test app ask AI to read one Site
Log entry and add what it suggests as an ordinary Task or Potential Variation.
It is the first model call in the backend. Until now the only place for one
was the expense parser, whose results go straight into a draft expense. Site
Log suggestions are different: nothing may be written before a person decides
(DEC-AI-BOUNDARY-001), a call takes up to 45 seconds on a server with one
process and a small connection pool, and what is known about the quality was
measured with one exact prompt, answer format and model.

## Decision

- **Its own package**, `backend/app/services/suggestions/`, not a stage of the
  expense parser. It is the only writer of `ai_readings` (one row per call)
  and `ai_candidates` (one row per item: as returned, as shown, as decided).
- **One module talks to the model**, `reader.py`. A string goes in, plain data
  comes out. It imports nothing that can reach the database, the model gets no
  tools, and it makes one attempt: no retry, no second model.
- **Suggestions cannot create records.** The create services of Tasks and
  Potential Variations call the suggestions package, never the reverse. A test
  reads the imports.
- **The database holds the same boundary by itself.** A Task or flag of origin
  `ai_suggestion` must name a suggestion, and the foreign key points at
  `(candidate_id, accepted_by_user_id)`: it can only be written once that
  suggestion was accepted, by the person who makes the record, and once.
  Acceptance and record share one transaction.
- **One door for the text.** `site_log.release_to_model` alone decides what of
  an entry may be sent (its text, its time, its Job's name) and records first,
  under the entry's lock, that a model read it. Such an entry can never serve
  as an unseen test note again.
- **Three steps, two short transactions.** Claim and commit; call the model
  with no database connection held; store the answer. A partial unique index
  keeps it to one running or finished reading per person and entry version. A
  reading without an answer after two minutes counts as failed, and an answer
  that comes later is thrown away.
- **The answer is taken as it is or not at all.** No repair of broken JSON.
  Amounts are cut from the wording of a flag; the stored item keeps them.
- **The prompt is a copy** of `guided-v2` from the practice tool, because the
  image does not contain `evals/`. A test in `tests/` compares the two letter
  by letter. A change is a new version that is measured first.
- **The `anthropic` package stays below version 2.** 1.x sends the API version
  that was measured.
- **Off unless three settings are right** (`AI_SUGGESTIONS_ENABLED`,
  `AI_SUGGESTIONS_END_DATE`, `ANTHROPIC_API_KEY`), and never where `APP_ENV`
  is `staging` or `production`, whatever they say. A wrong value leaves it off
  and is reported in one line at start; it cannot stop the server.

## Consequences

- The way back is the switch. Records made from suggestions stay ordinary
  records. The image before this one cannot load the new origin: before
  running it, two statements are needed; the migration `a4c5d6e7f8b9` has them.
- Readings are per person. Two people asking about one entry are two calls.
- No confidence number is stored: the model is not asked for one, and none
  would replace the person's decision.
- `docs/patterns/ai-output-pattern.md` now covers two ways AI output enters:
  the expense parser and this one.
- Reading voice, photos or several entries, asking back, or offering this in
  the real app needs a new decision, not a wider setting.
- Deploying needs the migration first: "Updating" in
  `docs/operations/forey-test-backend.md`, which also has the settings.
