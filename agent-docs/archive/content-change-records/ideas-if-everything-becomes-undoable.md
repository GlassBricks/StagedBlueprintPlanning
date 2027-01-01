# Ideas to Revisit If Everything Becomes Undoable

Mod undo covers three kinds of change: first-stage moves, last-stage changes and deletes. Each has its own
small undo record (`03-tdd-content-patches.md`). These ideas were dropped because three kinds don't justify
them.

**Revisit when** mod undo should cover any content edit (property reset, move-down, exclude from blueprints,
settings), or when something else needs to know exactly what changed: redo, sync, git-style diffs.

With many kinds of edit, a record type and an undo rule for each stops being cheap. Old values then need to be
captured in one general place.

## Ways to capture any change

| Idea | How | Why it was dropped |
| ---- | --- | ------------------ |
| **Content patch** | Every write is plain data shaped like the content, with `{old, new}` at each changed value. A generic engine applies, inverts and composes patches | Callers had to know how staged values are stored; rules had to work out folding again from the data; one schema for a generic engine. Full design: this TDD at commit `dcb370f8` |
| **Before and after copies** | Keep each touched entity's data from before and after the transaction. Undo swaps them | Copies whole entities for small edits |
| **Replace-only tables** | As above, but inner tables are replaced and never changed in place, so a copy is a few references | Still copies, and some data is mutable while other data only looks mutable |
| **Write log** | Methods stay as they are, but every low-level write goes through one function that logs the old value. Undo replays the log backwards | Not discussed. Worth trying first: no copies, all data stays mutable, and folding needs no special case |

Lesson from the first three: keep writes as ordinary methods. Only the record needs to be general. Nothing
stores or replays what the caller asked for.

## Ideas that go with it

- **The transaction collects the records.** Any write can then be undone without its action returning
  anything. With three kinds of record this only made the transaction do two jobs.
- **Merge per stage when undoing.** Instead of dropping a fold after a later edit, compare the resolved value
  at each stage: `cur(s) == after(s) ? before(s) : cur(s)`. Compare resolved values, not single diffs, or a
  later edit can move to the wrong stage. It needs the entity's values from both before and after the gesture.
- **Store each wire once per project**, under a key naming both ends. A wire change is then one value, and the
  two ends can't disagree. It costs a wire index, a migration, and changes to every reader of
  `entity.wireConnections`.
- **Make entity data plain**: move `_next` and `isNewRollingStock` off the entity, and remove `_asMut()`.
- **Undo data for Factorio-owned gestures** beyond deletes: settings paste and wires raise no event when
  undone (finding 7 in `02-research-content-and-undo.md`), so the content keeps the old value.
