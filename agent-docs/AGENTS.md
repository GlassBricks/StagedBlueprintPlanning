## Layout

This is the "context directory". Create docs/folders when first needed.

- `drivers.md`: goals, constraints, and standing preferences that tilt design choices. Weigh design choices against them.
- `glossary.md`: project vocabulary. Read it before discussing project work; use these terms, not synonyms. Authoring skill: domain-modeling.
- `work/<task>/`: task directories: the `rpi` skill's workflow documents. Committed with the rest of the context dir.
  - When domain-modeling within a task, write glossary updates to `work/<task>/glossary.md`, _not_ to the context dir's `glossary.md`. They are merged into the context dir when the task is completed.
- `archive/<task>/`: closed task directories. Historical only.
- `scratch/`: older notes and proposals from before `work/`. Unsettled; not current design.
- `Migrations.md`, `Testing.md`: how to write migrations and tests.
- `failure-log.md`: harness improvement and feedback log.

## Conventions

Link to line numbers using `file:line`, not `file#Lline`.
