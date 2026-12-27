# ADR-002 exception 006 — Correcting and withdrawing a Site Log entry ahead of the baseline

**Status:** Accepted (founder, 2026-12-27)
**Excepts:** ADR-002 "Execution order (binding sequence)": step 8 (Code) before step 6 (Baseline v0.1)
**Decision it serves:** DEC-SITELOG-META-001 (edit history), DEC-EVIDENCE-001 (raw evidence is kept)

## Decision

The package that lets the author of a saved Site Log entry, or the builder, correct its text or withdraw it, with a reason and with every version kept, may be implemented before Baseline v0.1 exists.

## Reason

- On 2026-12-27 the founder set the extraction line aside for the time being and wanted the main line to go on.
- It finishes something already decided. Entries have had numbered versions, and every reader takes the newest one, since the Site Log was built. Nothing could write a second version, so a wrong entry stayed wrong, and the only way out was another entry.
- It touches no extraction prompt, context injection, candidate schema or eval set. The baseline measures extraction; this package neither uses nor changes it.

## Scope

- This package only: the change that adds "Correcting and withdrawing" to PRODUCT.md, with its documents, API, mobile screens and tests. No migration.
- Not covered: deleting, files, place or time, taking a withdrawal back, notifications, anything on the Job page or in the Jobs list, any extraction or eval work, any other feature.
- ADR-002's sequence is otherwise unchanged. Any other feature that wants to go ahead of the baseline needs its own exception, with its own reason and scope.

## Consequences

- No Charter change and no sceptic review: this is not a DIRECTION item. PRODUCT.md states how it is judged.
- Nobody is told that an entry was withdrawn, and only its author can list it; others reach it through its Tasks and flags. **If a real account without the admin role exists by the time this goes to the real app, the builder must be able to list withdrawn entries first.**
- A corrected entry carries no mark on the Job page or in the Jobs list. Its own page has it.
- Baseline v0.1 is still required where ADR-002 requires it. The CLAUDE.md eval rule is unaffected: nothing here changes extraction.
