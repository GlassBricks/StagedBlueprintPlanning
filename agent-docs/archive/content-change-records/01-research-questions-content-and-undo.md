---
type: research-questions
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "62e2c7e071866cbd7b35fe0d2dd06ae3e1781cdb"
flow: tdd
---

# Research Questions: Project Content Changes and Undo

Topic: what the rest of the mod relies on when a project's entities and wires change, and how
Factorio's undo and redo behave toward a mod.

## Scope

Answer only what one grep or one file cannot. The design session reads these itself, so do not list
their fields, methods or call sites:

- Entity fields and mutators: `src/entity/ProjectEntity.ts`, `src/entity/StagedValue.ts`,
  `src/entity/ProjectContent.ts`
- Writes that skip `MutableProjectContent`: `src/import-export/entity.ts:140`,
  `src/import-export/from-blueprint-book.ts:49`, `src/project/index.ts:142`,
  `src/project/event-handlers/misc-events.ts:135`,
  `src/project/actions/underground-belt-actions.ts:187`
- The mod's own undo: `src/project/actions/undo.ts`, `src/project/actions/undo-records.ts`
- Settings remnants: grep `SettingsRemnant` (13 files); summary in
  `agent-docs/scratch/undo-system-revision.md`, "Settings Remnants"
- Storage, migration and test rules: `AGENTS.md`, `agent-docs/Migrations.md`,
  `agent-docs/Testing.md`

## Key Context Pointers

- Actions and world: `src/project/actions/ProjectActions.ts`, `src/project/WorldPresentation.ts`,
  `src/project/EntityStorage.ts`, `src/entity/registration.ts`
- Event handlers: `src/project/event-handlers/`; their tests in
  `src/test/project/event-handlers/` and `src/test/integration/`
- Factorio API typings, in `node_modules/typed-factorio/runtime/generated/`: `LuaUndoRedoStack`
  (`classes.d.ts:38530`), the `UndoRedoAction` variants (`concepts.d.ts:888`), `Tags`
  (`concepts.d.ts:13205`), `OnUndoAppliedEvent` (`events.d.ts:5132`)
- Earlier in-game experiments: `agent-docs/scratch/undo-system-revision.md`, sections "Factorio 2.0
  Undo/Redo API" and "Open Questions". Cite and extend those results rather than repeating them.
  The rest of that file is a proposal; leave it out.

## Questions

### In the mod

1. **Which rules about entities and wires does other code rely on, and where is each enforced?**
   Examples: at most one compatible entity per position and stage, `firstStage <= lastStage`, stage
   diffs inside the stage range, both ends of a wire present, underground belts paired. For each
   rule: is the check inside `MutableProjectContent`, or done by the caller before the call
   (`ProjectActions`, import, blueprint paste)? Leave out rules that only shape the UI. Answer as a
   table: rule, enforced at, relied on by.

2. **Does the `ContentObserver` path alone bring the world in line with a content change?**
   `WorldPresentation` reacts to the observer callbacks (`src/entity/ProjectContent.ts:36`), yet
   `ProjectActions` also calls it directly: 21 calls that change the world (`rebuildEntity`,
   `refreshEntity`, `replaceWorldOrPreviewEntity`, `deleteEntityAtStage`, `rebuildStage`, ...) and 8
   that read it (`getWorldEntity`, `hasErrorAt`). For each direct call: what it does that the
   observer's reaction to the same content change does not, and whether the code reads the world
   straight after a content write, so depends on the observer having run already. Include what
   `batch` (`src/entity/ProjectContent.ts:193`) delays at its 5 call sites.

3. **What holds a `ProjectEntity` object, and for how long?** Tables keyed by the object
   (`src/project/EntityStorage.ts:16`, `wireConnections` at `src/entity/ProjectEntity.ts:196`),
   lookups that return it (`src/entity/registration.ts:11`), and references kept across events or
   ticks (undo records, `src/ui/opened-entity.tsx`, `EventHandlerState`,
   `src/blueprints/blueprint-creation.ts:45`). What each does when the entity is deleted, and when
   the same object is added back (`readdDeletedEntity` at
   `src/project/actions/ProjectActions.ts:211`).

### Factorio's undo and redo

The mod's code cannot answer these: it uses none of `LuaUndoRedoStack` today. Use the typings and
the earlier experiments first, then new in-game tests. For each answer, name its source and mark
anything inferred rather than observed. Answer for the editor controller, which the test player uses
(`agent-docs/Testing.md`); cover the normal controller only where a source already shows a
difference.

4. **For each player action that changes content, is there an undo item when the mod's handler
   runs?** One row per action: build, drag-build, mine, rotate, flip, upgrade or fast replace,
   settings paste, wire add and remove, blueprint paste, deconstruction or upgrade planner over an
   area, each of the mod's selection tools, an edit in the mod's entity GUI.

   | Player action | Events the mod handles (`file:line`) | `player_index` given? | Undo actions Factorio creates | On the stack when the handler runs? |
   | ------------- | ------------------------------------ | --------------------- | ----------------------------- | ----------------------------------- |

   For an action that raises several events, add how the mod tells its first event from its last
   (`EventHandlerState` at `src/project/event-handlers/shared-state.ts:12`, `blueprint-paste.ts`,
   `selection-tools.ts:206`). Known so far: build, blueprint paste.

5. **What happens, in order, when a player undoes or redoes an item?** Per action type: the Lua
   events raised, with their `player_index` and `mod_name`; what the top of each stack holds at each
   event; when `on_undo_applied` or `on_redo_applied` fires; whether `actions[i]` in that event is
   action `i` of the item that lands on the other stack. What the mod's handlers do with the
   **echo** today. And when the world no longer matches the action (the target is gone,
   replaced or moved, or the position is taken): what Factorio skips, and whether the events and the
   stack entry still occur. Known so far: undo and redo of a build and of a blueprint paste; tags do
   not carry over to the other stack.

6. **What can a script add to the undo stack, and what can a tag hold?** For `create_entity`,
   `destroy` and `order_deconstruction` called with `player` and `undo_index`: the item and action
   created, and what undoing and redoing it does, in events raised and in what the player sees. For
   tags: what a round trip changes (the typings say numeric keys of non-sequence tables become
   strings, `concepts.d.ts:13209`; also empty tables and nesting), any size limit, the time to write
   and read a tag with thousands of entries, and the cost of `get_undo_item` on an item with
   thousands of actions. Also the stack's size limit and what clears the redo stack. Known so far:
   `destroy` with `undo_index: 0` makes a `removed-entity` action that takes tags; a nested tag of
   100 entries round-trips.

7. **How can an automated test make a player undo or redo?** `LuaUndoRedoStack` shows no trigger.
   Check `LuaPlayer`, input simulation and factorio-test. If there is none, name the closest stand-in. Today's tests call `_simulateUndo`
   (`src/project/actions/undo.ts:158`), which never touches Factorio's stack.
