# ADR-002 exception 007 — Entries without a Job ahead of the baseline

**Status:** Accepted (founder: chosen on 2026-12-28, the plan on 2026-12-30)
**Excepts:** ADR-002 "Execution order (binding sequence)": step 8 (Code) before step 6 (Baseline v0.1)
**Decision it serves:** DEC-JOB-ATTR-001 (a person chooses the Job), DEC-SITELOG-JOB-001 (an entry saved without a Job may be linked to one later by its author or the builder)

## Decision

The package that gives the builder one list of all Site Log entries without a Job, from which each can be opened and put on a Job, may be implemented before Baseline v0.1 exists.

## Reason

- The founder chose it on 2026-12-28 as the next step of the main line, while the extraction line is set aside.
- It opens the way to something already decided and built. An entry can be saved without a Job, and the builder may open such an entry and give it one. But no list showed it to anybody except its author; the builder got there only through a Task or a flag made from it. The server has had this list since the Site Log was built, and no screen asked for it.
- It touches no extraction prompt, context injection, candidate schema or eval set. The baseline measures extraction; this package neither uses nor changes it.

## Scope

- This package only: the change that adds "Entries without a Job" to PRODUCT.md, with its documents, API, mobile screens and tests. No migration.
- Not covered: notices, choosing the Job in the list or for several entries at once, a suggested Job, everybody's entries that do have a Job in one list (Charter §21), anything on the Job page or in the Jobs list, any extraction or eval work, any other feature.
- ADR-002's sequence is otherwise unchanged. Any other feature that wants to go ahead of the baseline needs its own exception, with its own reason and scope.

## Consequences

- No Charter change and no sceptic review: this is not a DIRECTION item. PRODUCT.md states how it is judged.
- Whoever has the admin role reads everybody's entries without a Job, the other admins' included. No screen showed them before.
- In the real app the list will bring more entries onto their Jobs, and the reading of the Job page that is due in mid-January 2027 (PRODUCT.md, "A Job shows its Site Log entries") would then measure both together. Whether the real app gets the list before or after that reading is asked with the release.
- The builder still cannot list withdrawn entries. What exception 006 requires before a real account without the admin role stands.
- Baseline v0.1 is still required where ADR-002 requires it. The CLAUDE.md eval rule is unaffected: nothing here changes extraction.
