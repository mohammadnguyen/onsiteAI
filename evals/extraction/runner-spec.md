# Baseline Runner Spec (v0)

**Purpose:** produce the first ugly numbers. The runner's job is to make model output easy to hand-score against gold. **The runner's current contract is annotation-schema-v0.2**; v0.1 definitions (types, support levels, scoring procedure §9, privacy) apply only where v0.2 explicitly inherits them. Claude Code implements this; keep it boring.

**Data location (binding, founder ruling 2026-08-14):** this repository is public, so it never holds a real utterance, real gold label, model output over real data, or a scoring report. The runner reads the real dataset from the private workspace (`--private-root` / `$FOREY_PRIVATE_CALIBRATION`, outside every registered Git worktree) and writes every artefact back there. The same `path_policy.py` guard the calibration tools use applies to the runner: fail closed, exit 2, no partial output. Public synthetic fixtures may stay in the repo for smoke tests but never count toward a real baseline.

**Schema version:** the runner validates input against annotation-schema-v0.2 (corpus manifest required). `context.job_state` governs job context: `confirmed` cases receive the confirmed Job verbatim; `unassigned` cases receive an explicit job-unknown context — the runner never passes a suggested Job (suggestions are product telemetry, not extractor input). Records routed `multi_job` are excluded from single-Job runs.

**Provider neutrality (required):** the eval framework defines the I/O contract only and must not pre-decide the product's model vendor. Provider and model are run-time configuration, and comparing the same dataset across providers is an explicit design goal of this harness.

## Behaviour

1. Read the target corpus (labelled cases only — skip items with `"gold": null`). Refuse any dataset path inside a registered worktree. **A run named "baseline" reads `<private-root>/dataset.heldout.jsonl` ONLY** — the corpus manifest must satisfy the full eligibility quintuple (event_origin real, contemporaneous_capture, verbatim true, ai_exposure none, intended_use heldout), require ≥30 eligible labelled cases, AND the founder's explicit confirmation that independent labelling, the one-week blind relabel, disagreement resolution and freeze are complete — `--baseline-structure-ready` checks only structure+declared provenance and never substitutes for that confirmation. Development corpora (`dataset.v0.jsonl`) are for calibration only (smoke tests, trying a prompt version) and must be named as such — development results never support unseen-data claims.
2. For each case, call the configured model **once**. The default prompt, and the only one a `baseline` run accepts, is the deliberately naive v0 prompt, `naive-v0` (the others are under Prompts below):
   - System: you extract structured site facts for an Australian residential builder. Output JSON only: `{"facts":[{"type":"site_log_fact|task|potential_variation","summary":...,"attrs":{...}}]}`. Extract only what the utterance and provided context support. If nothing is actionable, return `{"facts":[]}`.
   - User: the frozen `context` object + the `utterance`, verbatim.
   - No few-shot examples, no schema hints beyond the above, temperature 0. That's the point of a baseline.
   - Note: Job is an input context STATE, never a model-prediction target (DEC-JOB-ATTR-001), and Job attribution is not scored by this eval. Not every case has a confirmed Job: for `job_state: confirmed` the runner passes the confirmed Job verbatim; for `job_state: unassigned` it passes an explicit unknown/unassigned Job context. It never passes a suggested Job.
3. Write `<private-root>/results/<YYYY-MM-DD>-baseline/outputs.jsonl` — one line per case: `{id, gold, model_output, error?}`. This file contains real gold and model output over real utterances, so it is private by construction and must never be written inside a worktree.
4. Write `run-meta.json` in the same folder (mandatory): `{provider, model, model_version_or_snapshot, prompt_version, answer_format, dataset_version, sample_count, label_scopes, temperature, retries_used, token_usage (est/actual where available), api_cost (est/actual where available), run_date}` — cost fields exist so future model comparisons weigh accuracy AND cost. `label_scopes` counts the cases by what their labels cover: `tasks_and_variations` (annotation-schema-v0.2 §4.2) or `everything`.
5. Generate `scoring_sheets.md`: one section per case showing utterance, context summary, gold facts as a checklist, model facts as a checklist, and blank tally lines (`captured / missed / hallucinated / attr-wrong: person|trade|time|location`). For a two-question label (annotation-schema-v0.2 §4.2) the model's plain facts are listed apart and without a checkbox, the tally counts potential variations and tasks on a line each (with the number in the label and the number the model gave), asks only for those plain facts the note does not support, and has no `attr-wrong` line.
6. Never write anything outside `<private-root>/results/`, and never write anything inside a registered worktree.

## Prompts

A prompt version is its words and, where it has one, its answer format. Results stay on record under a version's name, so changing either makes a new version.

`naive-v0` is in Behaviour 2 and has no answer format: that is the point of it. `guided-v1` and `guided-v2` were added by [ADR-002 exception 002](../../docs/decisions/ADR-002-exception-002-guided-prompt.md), for `development` and `smoke` runs only. A `baseline` run with either is refused before anything is read or sent. The results of each get folders of their own, `<YYYY-MM-DD>-<run>-<prompt version>/`.

### guided-v1

Chosen with `--prompt guided-v1`. The user message is the same as for `naive-v0`. The definitions are the ones the labels follow (annotation-schema-v0.1 §3 and §10).

System:

```text
You turn one site note from an Australian residential builder into structured
facts. The note may be in English, Chinese or both. The builder checks every
fact before it counts, so record what the note says, not what you would advise.

Use only what the note and the context given with it support. Do not record
the same thing twice. If nothing in the note is worth recording, return an
empty facts list.

Types:
- site_log_fact: what happened, or what is the case. Plans, bookings, expected
  dates, things still being waited for, blockers and open questions belong here.
- task: someone needs to do something, because the note tells them to or they
  have taken it on. A follow-up that the note does not ask for is not a task,
  however sensible it is.
- potential_variation: a possible scope or commercial change, for the builder to
  check. A client's request or question about changing the scope is enough, and
  nothing has to be agreed yet. Missing one is worse than flagging one too many.
  Say what the change is and who raised it. Leave amounts out, and never treat
  it as approved or decide who pays.

Attributes: fill in only those the note or the context gives, and leave the
others out.
- person: who did it, said it or has to do it
- trade: the trade involved
- location: where on the site
- when: when it happened or is expected
- due: when a task has to be done
- requester: who asked for the change
- change: what would change
- dependency: what it is waiting for
- status: where it stands
Write a date as YYYY-MM-DD if the note and the reference time settle it,
otherwise in the note's own words.

Keep the note's doubts, such as "maybe", "probably" or "not sure whose fault",
in what you write. Give an amount of money only as the note states it, and never
work one out: no totals, no GST, no rates.
```

Answer format, sent with the request so that the provider holds the answer to it. The names under `attrs` are the ones annotation-schema-v0.1 §4 lists, plus `when`. There is deliberately none for an amount or an approval (DEC-PV-001).

```json
{
  "type": "object",
  "properties": {
    "facts": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "type": {
            "type": "string",
            "enum": [
              "site_log_fact",
              "task",
              "potential_variation"
            ]
          },
          "summary": {
            "type": "string"
          },
          "attrs": {
            "type": "object",
            "properties": {
              "person": {
                "type": "string"
              },
              "trade": {
                "type": "string"
              },
              "location": {
                "type": "string"
              },
              "when": {
                "type": "string"
              },
              "due": {
                "type": "string"
              },
              "requester": {
                "type": "string"
              },
              "change": {
                "type": "string"
              },
              "dependency": {
                "type": "string"
              },
              "status": {
                "type": "string"
              }
            },
            "additionalProperties": false
          }
        },
        "required": [
          "type",
          "summary",
          "attrs"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "facts"
  ],
  "additionalProperties": false
}
```

### guided-v2

Chosen with `--prompt guided-v2`. The user message and the answer format are those of `guided-v1`. It adds the founder's ruling on problems found on site (annotation-schema-v0.2 §4.1), leaves out trades' and suppliers' own mistakes (a working reading, same section), says more precisely what the labels already mean by a task and by a commercial change, names the language to write in, and asks for one short phrase per attribute and no amount on a variation even when the note gives one.

The AI suggestions in the test app use a copy of it (`backend/app/services/suggestions/prompt.py`, DEC-AI-SUGGEST-001). `tests/test_app_prompt_is_the_measured_one.py` fails when the two differ.

System:

```text
You turn one site note from an Australian residential builder into structured
facts. The note may be in English, Chinese or both. The builder checks every
fact before it counts, so record what the note says, not what you would advise.
Write in the language the note is mainly in, and keep its own trade words.

Use only what the note and the context given with it support. Do not record
the same thing twice. If nothing in the note is worth recording, return an
empty facts list.

Types:
- site_log_fact: what happened, or what is the case. Plans, bookings, expected
  dates, things still being waited for, blockers and open questions belong here,
  and so does what has already been done.
- task: someone needs to do something, because the note tells them to, they have
  taken it on, or the note says it has to be done, checked or fixed without
  naming anyone. A follow-up that the note does not ask for is not a task,
  however sensible it is.
- potential_variation: a possible scope or commercial change, for the builder to
  check. A client's request or question about changing the scope is enough, and
  so is a trade asking for more than was allowed for. A problem found on site
  that may change the work counts too, such as a hidden condition or something
  that does not match the drawings, even if the note mentions neither money nor
  a change; what was found is still a site_log_fact of its own. Nothing has to
  be agreed yet. A trade's or a supplier's own mistake that they only have to
  put right does not count, and neither does an error in their bill. Missing one
  is worse than flagging one too many. Say what the change is and, where the
  note says so, who raised it. Leave amounts out, even when the note gives one,
  and never treat it as approved or decide who pays.

Attributes: fill in only those the note or the context gives, and leave the
others out. Each is one short phrase, with no comments of your own.
- person: who did it, said it or has to do it
- trade: the trade involved
- location: where on the site
- when: when it happened or is expected
- due: when a task has to be done
- requester: who asked for the change
- change: what would change
- dependency: what it is waiting for
- status: where it stands
Write a date as YYYY-MM-DD if the note and the reference time settle it,
otherwise in the note's own words.

Keep the note's doubts, such as "maybe", "probably" or "not sure whose fault",
in what you write. In the other two types, give an amount of money only as the
note states it. Never work one out: no totals, no GST, no rates.
```

## Config

```
EVAL_PROVIDER=<provider id>        # e.g. anthropic | openai | ...
EVAL_MODEL=<model id>
<provider-specific API key env>
```

One thin `call_model(system, user, answer_schema) -> text` adapter per provider; adding a provider must not touch the harness logic. `naive-v0` has no `answer_schema`; an adapter that is given one and cannot hold the answer to it refuses the run. Retries: 2 with backoff. Batch budget: support `--limit N` and an inter-call delay (env `EVAL_CALL_DELAY_MS`, default 0); a full baseline run is ~30–50 calls. Malformed JSON from the model is recorded as `error`, not repaired (a baseline that needs repair is itself a finding).

## Held-out and AI-exposure lifecycle

`ai_exposure` in a corpus manifest records AI exposure during corpus
construction, annotation, schema/prompt development and pre-evaluation
preparation. **Running the frozen corpus through the model under
evaluation does not mutate the corpus manifest** — no automatic manifest
mutation exists or is added. Every run records dataset version, prompt
version and model version in `run-meta.json`; independence is judged
against that record, not against the manifest alone.

A held-out corpus is valid for a given run only if it was not used to
design or tune that run's prompt/model configuration. Once humans inspect
its failures and use them to tune a later configuration, it is no longer
independent Held-out evidence **for that later configuration** — later
independent Baseline claims require a fresh held-out corpus or a clearly
pre-registered untouched partition. Cross-provider comparison on one
held-out corpus is valid only when the compared configurations are fixed
before any results are inspected; sequential tuning against the same
held-out failures is not a Held-out comparison.

## After scoring

Founder tallies by failure type and writes `<private-root>/results/<...>/baseline-001.md` (private — it quotes real utterances and gold), opening with the run-meta block verbatim, then counts per type, PV recall/precision as raw fractions, and one reading note per failure case. Those notes — not the fractions — are the input to the next strategy conversation (ADR-002 re-entry bar). Cross-provider baselines are compared per failure type against the same dataset version, never as a single blended score.
