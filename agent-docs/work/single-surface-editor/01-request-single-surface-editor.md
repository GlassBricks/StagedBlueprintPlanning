---
type: request
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "a4eedf67927be4270428508a6926e9ec168e3205"
---

# Original Request: Single-Surface Editor

Revisit the idea in `agent-docs/archive/scratch/single-surface-editor.md`: a project uses one surface
instead of one per stage. Switching stages changes the entities on that surface, and the player stays
where they are.

Only the idea carries over. The outline in that file is very much out of date.

## Why

Performance: memory, save size and UPS. Very large projects (20k+ entities, 15+ stages) are already known to be slow:

- UPS is low even on top-end hardware, with nothing "running".
- Loading the save takes about 1 minute.

## Source Pointers

- `agent-docs/archive/scratch/single-surface-editor.md`

## Risks Found Before Research

For the design session to check against the research:

- Destroying an entity by script makes its `built-entity` undo action invalid, so switching stages could
  break Ctrl+Z (`agent-docs/archive/content-change-records/02-research-content-and-undo.md`, finding 5).
- The content does not store that an entity is missing. `StageMark.Missing` is gone after the flush, and
  only the preview in the world remains.
- `WorldPresentation.hasErrorAt()` returns true for any stage that the entity is in but has no world entity.
- Blueprint creation reads live entities from the surface of each stage.
