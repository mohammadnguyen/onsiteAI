# ADR-002 exception 003 — A Job's Site Log entries ahead of the baseline

**Status:** Accepted (founder: the order on 2026-12-22, that it is recorded as an exception on 2026-12-23)
**Excepts:** ADR-002 "Backlog discipline" (a new idea is recorded in the backlog only) and "Execution order (binding sequence)": step 8 (Code) before step 6 (Baseline v0.1)
**Decision it serves:** DEC-SITELOG-JOB-001 (Charter Amendment 12)

## Decision

The package that shows a Job's Site Log entries on its page and the newest one in the Jobs list, and lets an entry saved without a Job be given one on the phone, may be implemented before Baseline v0.1 exists.

## Reason

- The founder put it first on 2026-12-22, ahead of further work on the extraction line, having expected a saved note about finished work to be found on its Job.
- It touches no extraction prompt, context injection, candidate schema or eval set. The baseline measures extraction; this package neither uses nor changes it.
- It closes two gaps in what is already built: the phone has no screen that lists the entries of a Job, so the builder cannot look up what others wrote there; and an entry saved without a Job cannot be given one, although the capture screen says it can be linked later.

## Scope

- This package only: the change that introduces DEC-SITELOG-JOB-001, with its documents, API changes, mobile screens and tests. No migration.
- Not covered: marks, ticks, stages or any other form of Progress (Charter §30), team-wide listing (Charter §21), any extraction or eval work, any other feature.
- ADR-002's sequence is otherwise unchanged. Any other feature that wants to go ahead of the baseline needs its own exception, with its own reason and scope.

## Consequences

- The value is unverified: both sceptic reviews returned `insufficient-evidence` (`DEC-SITELOG-JOB-001-sceptic-review.md`). PRODUCT.md states how it is judged.
- Baseline v0.1 is still required where ADR-002 requires it. The CLAUDE.md eval rule is unaffected: nothing here changes extraction.
- Exception 002 belongs to the extraction line and is recorded separately; the two do not depend on each other.
