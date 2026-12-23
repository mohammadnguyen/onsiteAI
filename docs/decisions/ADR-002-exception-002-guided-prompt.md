# ADR-002 exception 002 — Guided prompt and fixed answer format ahead of the baseline

**Status:** Accepted (founder, 2026-12-21); extended to `guided-v2` the same day
**Excepts:** ADR-002 "Execution order (binding sequence)": prompt and answer-format work starts before step 6 (Baseline v0.1)
**Decision it serves:** DEC-GATE-H2-001

## Decision

The eval runner gets a second prompt version, `guided-v1`: a prompt that states the labelling rules' own definitions, and an answer format (a JSON Schema) that the provider enforces. It may be run on the development corpus and on made-up cases before Baseline v0.1 exists. Its words and its schema are in `evals/extraction/runner-spec.md`.

## Reason

- The first development run with the naive prompt showed four kinds of problem: answers wrapped in something other than bare JSON, attribute names that changed from case to case, follow-up tasks nobody had asked for, and amounts the note did not state. None of them needs the held-out notes to describe or to work on.
- The founder chose to work on the prompt and the answer format together now, instead of after the baseline.
- The baseline is still the one ADR-002 asks for, because it keeps the naive prompt.

## Extension: `guided-v2`

The `guided-v1` run fixed those four, and showed new problems: some tasks came back only as facts, trades' own mistakes were flagged as variations, answers to Chinese notes were sometimes in Chinese and sometimes in English, amounts stayed on variations, and one attribute held a comment of the model's own. The founder agreed to one more version under the same scope, and settled the question it depended on: a problem found on site that may change the work is flagged as a possible variation even when the note mentions neither money nor a change (annotation-schema-v0.2 §4.1).

`guided-v2` keeps the answer format. It adds that ruling, says more precisely what the labelling rules already mean by a task and by a commercial change, and names the language to write in. It also leaves out trades' and suppliers' own mistakes and errors in their bills, which is a working reading and not part of the ruling. It gets one development run. Another version tuned on the same notes needs a new founder decision.

## Scope

- Eval tooling only: the runner, its provider adapter, its spec and their tests, and the labelling rule above where labels are made (the annotation schema and the labelling page's explanation).
- `naive-v0` stays the only prompt a `baseline` run accepts; the runner refuses any other.
- The held-out corpus is not read, run or used for tuning under this exception.
- Not covered: extraction in the app (model calls from the backend, candidate storage, confirmation screens), AI-proposed Potential Variations, any other feature. ADR-002's sequence is otherwise unchanged.

## Consequences

- Development results still support no claim about unseen notes. The new rules were written after reading failures on the same corpus, so a better result there is expected and proves little.
- Neither the prompt nor the answer format is a boundary (DEC-AI-BOUNDARY-001). The product's own schema must still keep amounts and approval off a Potential Variation (DEC-PV-001); `guided-v1` was told to leave amounts out and often did not.
- The CLAUDE.md eval rule applies: the development run is repeated with each guided prompt, and its numbers are reported next to the earlier ones, privately. Labels the ruling changes are changed before the run, and the earlier runs are scored again with them.
- Measuring a guided prompt on held-out notes would be a further founder decision. The runner spec's rule would apply: every prompt to be compared is fixed before any result on those notes is inspected.
