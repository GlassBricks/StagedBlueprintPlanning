---
type: research-questions
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "a4eedf67927be4270428508a6926e9ec168e3205"
---

# Research Questions: World State, Stages and Cost

Topic: what the mod keeps in the world of each stage, what depends on it, and what it costs.

## Scope

Leave out general architecture, import/export and UI styling. `AGENTS.md`, `agent-docs/glossary.md`,
`agent-docs/World-updates.md` and ADRs 0002 and 0004 already cover the main flow.

Questions 4 to 6 need throwaway in-game experiments with `factorio-test`, which the user has approved. Keep
the scripts beside the research document as `.test.ts.txt` files, not in `src/`.

## Key Context Pointers

- World updates: `src/project/world/WorldPresentation.ts`, `ProjectMutator.ts`, `EntityStorage.ts`,
  `ProjectSurfaces.ts`, `EntityHighlights.ts`, `WorldTiles.ts` (same folder)
- Whole stages: `src/project/stage-operations.ts`; stage insert and delete: `src/project/Project.ts`
- Earlier undo research: `agent-docs/archive/content-change-records/02-research-content-and-undo.md`,
  findings 5 and 6, and its script `02-undo-experiments.test.ts.txt`. Cite and extend it; don't repeat it.
- Test rules: `agent-docs/Testing.md`. Random project changes: `src/test/integration/random-changes.ts`
- Factorio API typings: `node_modules/typed-factorio/runtime/generated/classes.d.ts`

## Questions

### In the mod

1. **What state exists only in the world, and not in the project content?** Examples: missing entities,
   vehicle positions, train couplings, inventories, `disabled_by_script`. For each: who relies on it, and
   what happens to it in `rebuildStage()`? Answer as a table.

2. **Which code reads or writes the world at a stage other than the one the player is viewing?** Cover each
   step of `WorldPresentation.onFlush()`, wires, pole bridges, underground belts, highlights, `readWorld()`,
   tiles, blueprint creation (`src/blueprints/`) and the entity info GUI (`src/ui/opened-entity.tsx`). For
   each: which stages does it touch, could the content alone give the same answer, and what does it do when
   `getWorldEntity()` returns nil?

3. **How does the mod tell which stage an event, entity or player belongs to?** Cover
   `getStageAtSurface()`, `playerCurrentStage`, `playerStageChanged` and its listeners. Also list the data
   that holds a `LuaEntity`, surface or position across events or ticks, such as `EventHandlerState`,
   `possiblyOpenedModdedEntity`, `lastProjectSurface`, undo data and running tasks. What happens to each
   when its stage is rebuilt, or when several players view different stages?

### In Factorio (experiments)

4. **What happens to undo and redo items when a script changes their entities?** Try each of these after a
   build, mine, rotate, settings paste, upgrade and wire change, then undo and redo:
   - destroy the entity and create the same one at the same place
   - update it in place
   - teleport it to another surface, and back
   - clone it to another surface, and destroy the original

   For a `removed-entity` action, also try undoing it when the position is now taken by another entity.
   Which events does the mod get, and with which surface?

5. **How long does it take to change what is on a surface?** Time per entity to create, update in place,
   destroy, teleport to another surface and clone, for common entity types, previews and highlights. Then
   time `rebuildStage()` on projects of 1k, 5k and 20k entities, and split it by step: `resetStage()`,
   entities, wires, tiles, highlights. Which costs grow faster than the number of entities? Which entity
   types can't be teleported or cloned?

6. **What makes up a large project's memory, save size, load time and tick time?** The user
   reports low UPS with nothing "running", and a load time of about 1 minute, at 20k+ entities and 15+ stages.
   Measure at several smaller sizes and check whether the cost scales with entities times stages. Split it
   between:
   - real entities, previews, highlight boxes, render objects, and chunks and tiles
   - the mod's `storage`, above all `EntityStorage`
   - the mod's own event handlers, such as `on_tick` in `src/lib/task.tsx`

   How does tick time change with `setAllEntitiesDisabled()`, and when no player views the surface?
