## Layout

This is the "context directory".

### Work docs

- `work/<task>/`: task directories: the `rpi` skill's workflow documents. Committed.
  - When domain-modeling within a task, write glossary updates to `work/<task>/glossary.md`, _not_ to the context dir's `glossary.md`. They are merged into the context dir when the task is completed.
- `archive/<task>/`: closed task directories. Historical, may be out of date.
- `scratch/`: older notes and proposals. Historical.

### Design docs

- `glossary.md`: project vocabulary. Read it before discussing project work; use these terms, not synonyms. Authoring skill: domain-modeling.
- `adr/`: design decisions, and why.
- `Migrations.md`, `Testing.md`: how to write migrations and tests.
- `World-updates.md`: pitfalls and intended behavior when reading or updating world entities.
