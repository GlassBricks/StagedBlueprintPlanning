# Use one undo record type per kind of change

Each undoable kind of content change returns its own small **undo record**, which only `ContentMutator.undo` reverses. With so few kinds, this is simpler than a general way to capture any change.

Revisit when undo should cover any content edit (`agent-docs/archive/content-change-records/ideas-if-everything-becomes-undoable.md`).

## Considered Options

- **Generic patches** with old and new values: callers had to know how staged values are stored, and folding had to be worked out again from the data.
- **Copies from before and after**: inefficient copies whole entities for small edits.
- **A log of low-level writes**, replayed backwards: not tried, but the most promising when revisiting.
