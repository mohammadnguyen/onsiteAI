# ADR-002 — Strategy Phase Close-out

**Status:** Accepted; the execution order was ended by the founder on 2026-12-31
**Date:** August 2026

## Ended: the execution order (founder, 2026-12-31)

The order below kept every feature waiting until Baseline v0.1 had measured the AI extraction. Baseline v0.1 was never run, and seven exceptions were recorded instead. Meanwhile expenses and labour, the parts in daily use, got little that was new. The founder ended it after looking at what is really used.

- No feature waits for Baseline v0.1 any more, and none needs an exception to this document. The seven exceptions stay as history.
- "Backlog discipline" and "Re-entry bar for strategy discussion" ended with it. What comes next is chosen by the founder from real use and real need.
- PRODUCT.md and its decisions are unchanged, among them what DEC-AI-SUGGEST-001 asks for before AI suggestions reach the real app. That is taken up again if the founder wants them there.
- The practice and labelling tools were removed. Their last version is in commit 3ae0dc5. The founder's own notes and labels were never in the repository and are not touched.

## State at close

- Product strategy phase: **CLOSED**
- Charter: **v1.0 SIGNED** (`docs/product/forey-charter-v1.0.md`) — Amendments 1–5 at signing; Amendments 6–9 added post-close, pre-landing (2026-08-09)
- Implementation authority: **`docs/product/PRODUCT.md`** (Slice-1 binding subset; every section registry-backed — enumerate via `scripts/check_decision_drift.py --print-hashes`)
- Automation governance: **DECIDED** (ADR-001)
- Slice-1 ontology: **LOCKED** — Site Log Fact / Task / Potential Variation (DEC-ONTOLOGY-001)
- Decision drift mechanism: **ACTIVE** — stable Decision IDs + normalized-hash acknowledgement + DECIDED body-coverage rule (Amendment 7), enforced by `scripts/check_decision_drift.py --require-full-coverage` (scope-aware per Amendment 9) as an L1 CI gate, itself fixture-tested (`tests/test_check_decision_drift.py`)

## Execution order (binding sequence)

1. Repo audit — map existing modules to Slice-1 foundation vs untouched, and determine whether an existing storage/evidence implementation or open PR already satisfies DEC-EVIDENCE-001 (last known open item at close: PR 6, Tigris storage — verify against the repo, do not assume; the storage provider is an implementation choice, not a decision). Any unresolved prerequisite is surfaced and closed first as its own gated PR.
2. Land governance docs (Charter, ADRs, PRODUCT.md, drift check in CI).
3. `evals/extraction/annotation-schema-v0.1.md` finalised.
4. (Parallel, founder) raw corpus collection — daily real site captures, mundane samples included, pure-English included.
5. Founder annotation calibration set (10–20 items — tests the schema, produces no baseline metrics), blind re-label after one week, disagreements become worked examples.
6. Baseline v0.1 — 30+ labelled samples, naive prompt, numbers recorded however ugly.
7. Slice-1 implementation plan (plan-review skill applies).
8. Code.

## Backlog discipline

Any new idea arriving mid-sequence (quoting, Gantt, new candidate types, integrations…) is recorded in the backlog **only**. It does not enter planning without evidence and does not interrupt the sequence.

## Recorded exceptions

Each exception to the sequence above is a separate founder decision with its own reason and scope.

- [Exception 001](ADR-002-exception-001-manual-potential-variation.md) — manual Potential Variation (DEC-PV-001) built ahead of Baseline v0.1; that package only; the AI line stays paused (founder, 2026-11-07).
- [Exception 002](ADR-002-exception-002-guided-prompt.md) — a guided prompt with a fixed answer format (`guided-v1`, then `guided-v2`) in the eval runner ahead of Baseline v0.1; development and smoke runs only; the baseline keeps the naive prompt; nothing in the app (founder, 2026-12-21).
- [Exception 003](ADR-002-exception-003-job-site-log.md) — a Job shows its Site Log entries (DEC-SITELOG-JOB-001), built ahead of Baseline v0.1; that package only (founder, 2026-12-22).
- [Exception 004](ADR-002-exception-004-ai-suggestions-test-app.md) — AI suggestions from an entry's text (DEC-AI-SUGGEST-001), built and tried in the Forey Test app ahead of Baseline v0.1; the real app keeps the order (founder, 2026-12-24).
- [Exception 005](ADR-002-exception-005-two-question-labels.md) — the notes for Baseline v0.1 are labelled for Tasks and Potential Variations only; plain facts and details are not measured, and H2 stays open on them (founder, 2026-12-25).
- [Exception 006](ADR-002-exception-006-correct-entries.md) — correcting and withdrawing a saved Site Log entry (DEC-SITELOG-META-001), built ahead of Baseline v0.1; that package only (founder, 2026-12-27).
- [Exception 007](ADR-002-exception-007-entries-without-a-job.md) — the builder's list of Site Log entries without a Job (DEC-JOB-ATTR-001, DEC-SITELOG-JOB-001), built ahead of Baseline v0.1; that package only (founder, chosen 2026-12-28, the plan 2026-12-30).

## Re-entry bar for strategy discussion

Strategy-level discussion reopens only with real evidence in hand: baseline eval numbers plus per-failure reading notes (e.g. "PV recall 72%, precision 91%, wrong-job 0%; 3 misses were all indirect client requests"). Prediction: the first baseline numbers should look bad — their function is to create an immediate measuring stick, not to look good.
