---
date: 2026-11-29T21:55:00-06:00
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "7db88903efe141b4f02a3fccbe746b55cc6b6e3a"
topic: "Project content changes and undo"
type: research
tags: [research, project-content, world-presentation, undo, factorio-api]
status: complete
flow: tdd
---

# Research: Project Content Changes and Undo

## Research Question

1. Which rules about entities and wires does other code rely on, and where is each enforced?
2. Does the `ContentObserver` path alone bring the world in line with a content change?
3. What holds a `ProjectEntity` object, and for how long?
4. For each player action that changes content, is there an undo item when the mod's handler runs?
5. What happens, in order, when a player undoes or redoes an item?
6. What can a script add to the undo stack, and what can a tag hold?
7. How can an automated test make a player undo or redo?

## Research Methodology

This document describes the current system using facts from code, tests, and available documentation. Open
questions identify behavior that remains to be traced or understood.

Every Factorio claim carries its source:

| Mark | Source |
| ---- | ------ |
| **O** | Observed in-game, headless `factorio-test`, editor controller unless stated. Everything about undoing and redoing was observed on Factorio 2.1.28 and can be rerun with [`02-undo-experiments.test.ts.txt`](02-undo-experiments.test.ts.txt). The rest was observed on 2.1.25; those scripts and outputs are in git, `02-experiments/` at commit `be6f38d6`. |
| **P** | Observed in-game in February 2026 on Factorio 2.0, with undo and redo pressed by hand. No script or output was kept, so confirm on 2.1 where no other mark stands beside it. |
| **B** | Factorio behaviour as understood for 2.1, not observed in a run here. Confirm in-game before relying on it. |
| **I** | Inferred from the above, not seen directly. |

One limit applies to the **O** rows (the **P** rows used real key presses for undo and redo):

- Player actions were made through Lua stand-ins (`player.build_from_cursor`, `player.mine_entity`,
  `entity.rotate{by_player}`, `entity.copy_settings`, `entity.order_upgrade`). The build, mine, rotate and
  settings paste stand-ins behave as the player's own action does (**B**); drags and planners have no
  stand-in. `player.drag_wire` may stand in for wires; it was not tried.

`src/` is identical at the questions document's commit (`62e2c7e0`) and at `7db88903`.

File abbreviations: **PC** `src/entity/ProjectContent.ts`, **PE** `src/entity/ProjectEntity.ts`, **SV**
`src/entity/StagedValue.ts`, **PA** `src/project/actions/ProjectActions.ts`, **UG**
`src/project/actions/underground-belt-actions.ts`, **T** `src/project/actions/tile-actions.ts`, **WP**
`src/project/WorldPresentation.ts`, **EH** `src/project/event-handlers/`.

## Summary

**Content rules live outside `MutableProjectContent`.** The entity class asserts the stage range and keeps
diffs minimal; `ProjectActions` checks for overlap before it calls the content. `MutableProjectContent` itself
only keeps the two ends of a wire in step on add and delete. No layer fully enforces four rules: stage ranges
that do not overlap (callers check on some paths), diffs inside the stage range (trimmed on stage moves, not on
paste or import), ascending stage-key order, and one content per entity.

**The observer covers entity-level changes only.** `WorldPresentation` reacts to add, delete, value, stage and
wire changes of one entity. Tiles, stage insert and merge, and adopting a player-built `LuaEntity` have no
observer path. Of 33 direct world writes from the actions layer, 25 change the world when content did not
change. Three places read the world right after a content write and so need the observer to have run already.

**A deleted `ProjectEntity` keeps all its data.** Deletion removes it from the content's indexes, cleans the
other ends of its wires and destroys its world objects; the object keeps its values, stage range and its own
wire map. Undo records hold the object in `storage` with no purge. Re-adding the same object has no position,
stage or project check.

**Factorio's undo stack is per player, 100 items, and fully scriptable from 2.1.28.** A script can press undo
and redo ([finding 9](#9-from-2128-a-script-can-undo-and-redo)), add
`built-entity`, `removed-entity`, `upgraded-entity` and `built-tile` actions and attach tags to any action.
Whether the item is already on the stack when the mod's handler runs depends on the action: yes for build,
rotate, flip, tile and blueprint paste; no for mine, settings paste and planner selections. On undo, Factorio
pops the item, applies its actions in reverse, pushes a new inverse item, then raises `on_undo_applied`. Tags
do not carry to the inverse item, and action indexes do not line up between the two. The mod has no
`on_undo_applied` handler today, so every echo event runs through the same handlers as a live player action.

## Detailed Findings

### 1. `MutableProjectContent` enforces almost none of the content rules

Layers: **a** entity class (PE, SV), **b** `MutableProjectContent` (PC), **c** caller, **d** nowhere.

| # | Rule | Enforced at | Relied on by |
| - | ---- | ----------- | ------------ |
| 1 | At most one compatible entity per position and stage (non-movables): stage ranges of same-position, same-category, same-direction entities do not overlap | **b: none.** `addEntity` has no check (PC:414-423); `findCompatibleEntity` picks the smallest `firstStage` and never tests `firstStage <= stage` (PC:279-293). **c:** build reuses a match (PA:76-82) or blocks a different direction (PA:125-131); stage moves check for a neighbour (PA:555-557, 568-570, 575-586); book import reuses an exact match (`import-export/from-blueprint-book.ts:46-56`). **d:** `deserializeAllEntities` (`import-export/entity.ts:191-197`); revive of a remnant (PA:551 returns `NoChange` before the overlap check); undo re-add (PA:211) | Every world-to-project lookup (PA:77, 171, 252, 277; `entity/wires.ts:138`); the overlap checks expect one neighbour (PA:577, 584) |
| 2 | `firstStage <= lastStage` | **a:** asserts at SV:81 and SV:103. **c:** returns a result code first (PA:553, 566). `insertStage`, `mergeStage`, `discardStage` adjust both with no assert (SV:215-241) | `lastStageWith` (PE:217-220); WP:337-339, 346-349; `EntityHighlights.ts:292-295` |
| 3 | Stage diffs only in `(firstStage, lastStage]` | **a:** moving `firstStage` up folds earlier diffs into `firstValue` (SV:85-97); moving `lastStage` down drops later ones (SV:109-117); writes at `firstStage` go to `firstValue` (PE:346-349). No upper-bound check in `adjustValueAtStage` / `setPropAtStage`. **b:** `setEntityValue` installs diffs unchecked (PC:589-594). **d:** paste (PA:600-623), import (`import-export/entity.ts:142`) | `getValueAtStage` applies every diff key `<= stage` (SV:163-166); `blueprints/blueprint-creation.ts:105-106` indexes by diff stage |
| 4 | Diffs are minimal; empty diffs removed; `stageDiffs` nil when empty | **a:** `getEntityDiff` (`entity/stage-diff.ts:22-37`), `setPropAtStageInternal` (PE:476-489), `trimDiffs` (PE:501-523). Not by `setStageDiffsDirectly` (SV:119-121). **b/c/d:** `setEntityValue`, paste and import trust what they get | `hasStageDiff()` decides remnant vs delete (PA:195) and which entities a stage blueprint counts as changed (`blueprint-creation.ts:103-107`) |
| 5 | Stage-keyed tables iterate in ascending stage order | **d.** Holds because Factorio's Lua walks integer keys 1..n in order | `break`-on-first logic at SV:90, 148, 164; PE:508-521 |
| 6 | Both ends of a wire are in the content | **a+b:** `addEntity` → `syncIngoingConnections` (PC:421, PE:280-294); `deleteEntity` → `removeIngoingConnections` (PC:432, PE:295-303). `addWireConnection` does not check membership (PC:630-635). **c:** callers add the entity first (PA:155 before PA:157) | `wires.ts:39-47`; PA:196-203; export (`import-export/entity.ts:179-181`) |
| 7 | A wire is one object held by both ends; no equal duplicates | **a:** duplicate check by value (PE:255-259), removal by identity (PE:273). **b:** add and remove touch both ends (PC:630-642) | World wires are reconciled per entity against its own map (`wires.ts:141-145`) |
| 8 | Underground orientation lives only in `firstValue.type` + `direction` | **a:** PE:305-308. **c:** UG:55-56, 93-98. **d:** paste diffs, import | `entity/underground-belt.ts:44, 66`; PC:301-309 |
| 9 | Underground pairs agree. Not a content invariant: the pair is computed each time and a mismatch is shown as an error | **c only:** UG:32-60, 83-126, 185-200 | `WorldPresentation.hasErrorAt` |
| 10 | Movables (rolling stock, vehicles) exist on one stage | **a:** SV:76-80, 100-102. **c:** PA:552, 563 | Lookup by unit number, not position (PC:311-317) |
| 11 | Persistent entities (`space-platform-hub`): `firstStage == 1`, no `lastStage`, never discarded | **a:** PE:618-627. **b:** PC:488. **c:** PA:525, 550, 562 | `discardStage` |
| 12 | Settings remnants keep all data plus a flag; actions skip them | **a: none** (plain field, PE:193). **b:** sets and clears the flag only (PC:618-628). **c:** created only at PA:186-205; 13 guards in PA | WP:336, 555-567; export skips them (`import-export/entity.ts:161`) |
| 13 | Stage properties (`unstagedValue`, `excludedFromBlueprints`) keyed inside the stage range | **a:** range check for `setUnstagedValue` (PE:553); none for `setExcludedFromBlueprints` (PE:565-567). **d:** import | `blueprint-creation.ts:110-115`; `EntityHighlights.ts:302-307` |
| 14 | Direction and position are not staged; rotation only at the first stage | **a:** `stage-diff.ts:17`. **b:** `changeEntityPosition` keeps the position index in step (PC:449-460). **c:** PA:339-362 | One direction for all stages (WP:443) |
| 15 | No empty `ProjectTile`; no repeated consecutive values | Tile class (`tiles/ProjectTile.ts:44-66`); **c:** T:29-42. Tile values are written directly, not through the content (T:27, 41, 74) | `getFirstStage` errors on an empty tile (`ProjectTile.ts:76`) |
| 16 | An entity is in at most one content | **d.** `addEntity` only checks its own set (PC:416) | The single `_next` pointer per entity (PE:198) |

The five writes that skip `MutableProjectContent`:

| Write | When | Rules it skips |
| ----- | ---- | -------------- |
| `applyStageInfoExport`, `import-export/entity.ts:140` | On a new entity, before `addEntity` | 3, 4, 13: diffs and stage properties installed as given. `setLastStage` runs before the diffs are set, so no trimming applies |
| `applyUpgradeAtStage`, `import-export/from-blueprint-book.ts:49` | On an entity already in a content that has no observer yet | Records only `name` (and `quality` when the name is unchanged); no different-direction block |
| `setLastStage(firstStage)`, `project/index.ts:142` (migration 2.2.0) | Movables only | A no-op today: `setLastStage` returns at once for one-stage entities (SV:100-102) **(I)** |
| `isNewRollingStock = nil`, EH `misc-events.ts:135` | Entity found by unit number, not through the content | None of the rules; no membership check |
| `fixNewUndergroundBelt`, UG:187 | On a new entity, before `addEntity` (PA:147 then PA:155) | Does not check whether the pair already has a partner (contrast UG:108-116) |

#### Testing Patterns

`src/test/entity/` covers the entity-class rules: `ProjectEntity.test.ts` (stage moves, diff trimming, rolling
stock, persistent entities, stage properties), `connections.test.ts` (rules 6 and 7, with `_assertCorrect` at
PC:660-674 in `after_each`), `ProjectContent.test.ts` (lookups), `ProjectTile.test.ts`. No test was found for
`IntersectsAnotherEntity`, `CannotBuildDifferentDirection`, the out-of-range branch at PE:553, a cross-content
add, or the book-import and migration writes. There is no `src/test/project/actions/` directory; `ProjectActions`
is tested only through integration tests.

### 2. The observer updates one entity's world objects; tiles, stage insert and merge, and adoption have no observer path

`ContentObserver` (PC:36-51) and what `WorldPresentation` does for each callback:

| Callback | Fired by | `WorldPresentation` reaction |
| -------- | -------- | ---------------------------- |
| `onEntityAdded` | `addEntity` (PC:422) | World or preview entity in stages 1..last, highlights. **No wires** (WP:124-127, 358-361) |
| `onEntityDeleted` | `deleteEntity` (PC:433) | Destroys all world objects and highlights (WP:591-598) |
| `onEntityChanged(e, fromStage)` | 17 mutators (PC:458-653) | `updateWorldEntities`: entities from `fromStage`, wires, highlights (WP:334-342) |
| `onEntityLastStageChanged(e, old)` | `setEntityLastStage` (PC:535), `setEntityFirstStage` (PC:528) | Destroys or creates the stages between old and new (WP:344-356) |
| `onEntityBecameSettingsRemnant` / `onEntityRevived` | PC:620 / PC:627 | Previews plus remnant highlights / full rebuild (WP:555-573) |
| `onWiresChanged(e)` | `addWireConnection`, `removeWireConnection`, once per end (PC:633-641) | `updateWires` over the entity's stages (WP:149-152) |
| `onStageDiscarded` | `discardStage` (PC:514) | Deletes, updates, and tile updates for the listed items (WP:154-169) |

A refresh is wider than its stage argument: `updateWorldEntitiesInRange` starts at stage 1 when the start is
`firstStage`, and runs to `lastStage` when that is later (WP:445-446).

Content changes that fire **no** callback: `setTile` and `deleteTile` (PC:436-447), direct
`ProjectTile.setTileAtStage` (T:27, 41, 74), `insertStage` and `mergeStage` (PC:462-481), and the wire-map
changes that `addEntity` and `deleteEntity` make on *other* entities. `Project.insertStage` and
`Project.deleteStage` cover the stage cases by calling `onStageInserted` / `onStageDeleted` and `rebuildStage`
(`project/Project.ts:175, 195, 223, 230`).

The actions layer makes 43 direct calls into `WorldPresentation`: 33 writes and 10 reads (PA 21 + 8, UG 9 + 2,
T 3 + 0), plus 3 indirect reads through `saveWireConnections` and `findEntityExact`.

| Why the direct write exists | Observer equivalent | Call sites |
| --------------------------- | ------------------- | ---------- |
| Adopt a `LuaEntity` the player or game made (`replaceWorldOrPreviewEntity`) | None: the observer never adopts | PA:90, 154, 263, 288, 812 |
| World changed, content did not: revert a refused rotation, put back an entity mined at a later stage, show a preview for a dead entity, refresh a neighbour underground, fix tool, vehicle reset, cleared surface, new chunk | None: no content change, so no callback | PA:95, 105, 179, 359, 379, 435, 495, 502, 517, 661, 668, 670, 813, 826, 848; UG:41, 86, 130, 155, 181; `updatePair` (UG:28-29) from UG:45 |
| Refresh an underground again after the observer already updated it | Same update, run a second time | `updatePair` from UG:58 and UG:134; UG:129, 132 |
| Apply updates the observer skipped while `worldUpdatesBlocked` was set | The skipped callbacks | PA:978 (`rebuildStage` in `ResyncWithWorldTask`) |
| Tiles | None | T:34 (also uses the collision return value), T:48, T:83 |

`worldUpdatesBlocked` is a module-level `let` in WP (WP:72-80), not in `storage`.

Reads that follow a content write and so depend on the observer having run synchronously:

| Read | After | Why it depends on the observer |
| ---- | ----- | ------------------------------ |
| PA:162, `saveWireConnections` → `getWorldEntity` (`wires.ts:94`) | `content.addEntity` at PA:155 | The world entities of later stages exist only because `onEntityAdded` already ran |
| PA:425, `getWorldEntity` in `handleRotate` | The rotate writes | The `LuaEntity` may have been replaced by the observer's update |
| UG:150, UG:153, `getWorldEntity` in `handleUndergroundBeltUpdate` | `doUndergroundBeltUpdate` | Same |

The other reads come before any write: PA:200, 297, 303, 309, 494, 659, 676, and the indirect PA:459, 786.

`batch` (PC:193-200) defers three callbacks only: `onEntityChanged`, `onEntityLastStageChanged`,
`onWiresChanged`. Per entity it keeps the minimum changed stage, the first old last stage, and a wires flag,
then replays entities in first-touched order (PC:202-261). Add, delete, remnant, revive and discard fire at
once inside a batch. So do direct `WorldPresentation` calls: PA:359, PA:379, and UG:181, which refreshes the
pairs *before* the entity's own batched update. Outside a batch every callback is synchronous.

| `batch` site | Mutations inside | Without the batch **(I)** |
| ------------ | ---------------- | ------------------------- |
| PA:338 `handleUpdate` | direction, loader type or inserter positions, value or upgrade | One world pass per mutation, the first with new direction and old type |
| PA:599 `setValueFromStagedInfo` | first stage, last stage, value, stage properties | Up to four passes through half-applied states |
| PA:693 `setTrainLocationHere`, one per carriage | position, orientation | Two passes per carriage |
| UG:54 `handleUndergroundFlippedBack` | direction and type of the pair | A pass with direction and type mismatched |
| UG:92 `doUndergroundBeltUpdate` | direction and type of both undergrounds | Four passes |

#### Testing Patterns

`src/test/entity/MutableProjectContent-mutations.test.ts` uses a mock observer to pin which mutator fires which
callback, including `batch` (lines 391-525) and "`insertStage` fires nothing" (line 553).
`src/test/project/WorldPresentation.test.ts` uses a real `WorldPresentation` on real surfaces through
`createMockProject` (`src/test/project/Project-mock.ts:22-67`). `src/test/integration/*.test.ts` run a real
project end to end (`setupEntityIntegrationTest`, `integration-test-util.ts:192`).
`src/test/project/event-handlers/*.test.ts` stub `ProjectActions` and check only event-to-action dispatch. No
test uses a mock `WorldPresenter`.

### 3. A deleted `ProjectEntity` keeps its data; undo records hold it in `storage` with no purge

| Holder | In `storage` | When the entity is deleted | When the same object is added back |
| ------ | ------------ | -------------------------- | ---------------------------------- |
| Content `entities` set and `byPosition` chain with `_next` (PC:165-166, PE:198) | yes | Removed (PC:428-430) | Put at the head of the chain; no occupancy check |
| Other entities' `wireConnections` maps, keyed by this entity (PE:196) | yes | Cleaned (PE:295-303) | Restored only for ends that are members at that moment (PE:280-294) |
| The entity's own `wireConnections` map | yes | **Kept**, with connection objects that point at the other ends | Entries to non-members are dropped for good |
| `EntityStorage.data`, keyed by entity: world entities, previews, 9 highlight types (`project/EntityStorage.ts:16`) | yes | All destroyed, key dropped (WP:591-598) | Rebuilt by `onEntityAdded`, without wires |
| `storage.entityByUnitNumber` (`entity/registration.ts:11`), movables only | yes | Cleared when the world entity is destroyed | New world entity is registered |
| Undo entries `storage.players[i].undoEntries[n].data` (`project/actions/undo.ts:78`) | yes | Kept until run or until the slot is reused (ring of 100). Never purged on entity or project deletion | See below |
| Delayed undo, `storage.delayedEvents` (`lib/delayed-event.ts:32-33`) | yes | Kept about one tick **(I)** | Moves into `undoEntries` |
| `EventHandlerState.accumulatedUndoActions` (EH `shared-state.ts:21`) | yes | Kept from `on_marked_for_deconstruction` to `on_player_deconstructed_area` | n/a |
| `EntityProjectInfo.entity` in the open entity GUI (`ui/opened-entity.tsx:73`) | yes | Not checked; buttons pass it straight to actions (lines 189-217). The GUI closes on rerender only when no world entity is found (lines 275-282) | n/a |
| `BlueprintCreationTask` entity sets (`blueprints/blueprint-creation.ts:45-46`) | yes, while the task runs | No membership check; deleted entities drop out because they have no world entity | n/a |
| `batchedNotifications` (PC:170) | only during a batch | Not cleaned; the flush notifies without a membership check | n/a |

`EventHandlerState.lastPreBuild`, `toBeFastReplaced` and `lastWireAffectedEntity` hold `LuaEntity` or plain
info, not a `ProjectEntity`.

Delete and re-add through the force-delete undo:

```text
onEntityForceDeleteUsed (PA:505-512)
  content.deleteEntity(entity)                  // PC:425-434
    entities.delete, byPosition.delete (clears _next)
    removeIngoingConnections                    // other ends cleaned, own map kept
    observer.onEntityDeleted                    // world objects destroyed
  undoDeleteEntity.createAction({actions, entity})

undoDeleteEntity (undo-records.ts:39-41)
  actions.readdDeletedEntity(entity)            // PA:211-213
    content.addEntity(entity)                   // PC:414-423
      entities.add, byPosition.add
      syncIngoingConnections                    // members only
      observer.onEntityAdded                    // entities + highlights, no wires
```

What `undoDeleteEntity` does not do:

- Check `actions.valid`, so it runs against a deleted project.
- Check whether the position is taken. Two compatible entities can then share a position.
- Adjust stage numbers. A deleted entity is not in `entities`, so `insertStage`, `mergeStage` and
  `discardStage` skip it; it comes back with the stage numbers it had when deleted.
- Update world wires **(I)**: `onEntityAdded` does not call `updateWires`, and `syncIngoingConnections` fires
  no `onWiresChanged`. `addNewEntity` calls `saveWireConnections` afterwards (PA:157); re-add does not.

Only five actions register a mod undo: force delete, manual stage move, send to stage, bring to stage, and last
stage change. A selection tool joins its entities' records into one `_undoGroup` entry (`undo.ts:96-109`).
Settings, wire, stage-diff and paste changes register none.

The four records other than `undoDeleteEntity` (`undo-records.ts:43-81`) go through
`findCompatibleEntityForUndo` (PA:833-842): nil when `!actions.valid`; the same object when it is still a
member; otherwise a compatible entity with equal `firstStage` and `deepCompare`-equal `firstValue`. They then
run the normal `trySetFirstStage` / `trySetLastStage` checks.

Identity and membership:

- `ProjectEntity` has no validity flag. `content.hasEntity` (PC:263-265) is the only membership test, and
  outside the content only `findCompatibleEntityForUndo` calls it. Most content mutators (PC:517-654) do not
  check membership and notify regardless.
- Code that compares by object identity and would fail on a re-created copy: the `entities` set, `EntityStorage`
  keys, `entity/map2d.ts:63, 80`, wire lookups and removal (`entity/wire-connection.ts:17-40`, PE:273,
  `wires.ts:142`), PA:434, PA:578, UG:112-115, the export `entityMap` (`import-export/entity.ts:158`).
- Other identifiers in use: position + name or category + direction + stage (`findCompatibleEntity`,
  PC:267-294); unit number for movables; entity numbers inside one export (`import-export/entity.ts:163-205`).

#### Testing Patterns

`src/test/entity/connections.test.ts` covers delete and re-add of wired entities ("deleting entity removes
ingoing connections only" :83, "adding back a deleted entity restores connections" :91, "won't restore
connection to deleted entity" :107). `src/test/integration/undo-redo.test.ts` covers all five undo records
through fake selection events and `_simulateUndo`; none sets up wires. No test was found for re-adding into a
taken position, after a stage insert or delete, or into a deleted project, nor for the non-member branch of
`findCompatibleEntityForUndo`.

### 4. The undo item is on the stack in the build, rotate, flip, tile and paste handlers, and arrives after the handler for mine, settings paste and planner selections

All rows are for the editor controller. "Required" means the typings give `player_index: PlayerIndex`;
"optional" means `player_index?`.

| Player action | Events the mod handles | `player_index` | Undo actions Factorio creates | On the stack when the handler runs? |
| ------------- | ---------------------- | -------------- | ----------------------------- | ----------------------------------- |
| Build by hand, including over a ghost | `on_pre_build` EH `build-events.ts:62`; `on_built_entity` :167 | required | One new item per build: `built-entity`; `removed-entity` for conflicting ghosts (**B**) | `on_pre_build`: no. `on_built_entity`: **yes** (**O**; **B**) |
| Drag-build (belts, pipes) | Same two, once per placed entity | required | The drag's later steps merge into the first step's item. Electric poles: a new item per pole | `on_built_entity`: yes, the item holds the drag so far (**B**) |
| Rail planner | `on_built_entity` per rail, no `on_pre_build` | required | One item per planner action | **No**: pushed after all rails are built (**B**) |
| Mine | `on_pre_player_mined_item` `build-events.ts:104`; `on_player_mined_entity` :151 | required | One new item per mined entity: `removed-entity` | **No**: pushed after `on_player_mined_item` (**O**; **B**) |
| Rotate | `on_player_rotated_entity` EH `entity-events.ts:62` | required | New item per keypress: `rotated-entity` | **Yes** (**O**; **B**) |
| Flip | `on_player_flipped_entity` `entity-events.ts:60` | required | New item: `rotated-entity`; there is no flip type | Yes (**B**) |
| Fast replace by building over | `on_pre_build`, `on_pre_player_mined_item`, `on_player_mined_entity`, `on_built_entity` | required | One item `[removed-entity old, built-entity new]`; no `upgraded-entity` | Mined events: no. `on_built_entity`: **yes**, both actions (**O**; **B**) |
| Upgrade planner, one entity or an area (editor instant upgrade) | `on_player_mined_entity` with no pre-mined event, then `on_built_entity`. Other controllers: `on_marked_for_upgrade` `entity-events.ts:64` | mined, built: required. marked: optional | One item per selection: `upgraded-entity` per entity | **No**: pushed after the whole selection (**B**). Not observed: `order_upgrade{player}` writes straight into a same-tick top item, so it does not stand in for the planner |
| Settings paste | `on_entity_settings_pasted` `entity-events.ts:53` | required | New item per destination: `copy-entity-settings` | **No**, in both the pre and post event (**O**; **B**) |
| Wire add and remove | No wire events exist. Custom inputs `bp100_build` EH `wire-events.ts:35` and `bp100_remove-pole-cables` :41 mark the entity; `on_selected_entity_changed` :44 saves its wires | required | New item per click: `wire-added` / `wire-removed` (**B**) | At the custom input: not determined. At `on_selected_entity_changed`, when the mod writes content: yes, and other items may sit above it **(I)** |
| Blueprint paste | `on_pre_build` (blueprint branch) `build-events.ts:66-70`; `on_built_entity` per new entity; `on_blueprint_settings_pasted` :52 per existing entity | pre-build, built: required. settings pasted: optional | One new item per stamp, never merged: `built-entity` per new entity; `copy-entity-settings`, `rotated-entity`, `upgraded-modules` for existing ones; `upgraded-entity` only in super-forced mode | `on_pre_build`: no. `on_built_entity` and `on_blueprint_settings_pasted`: **yes**, all actions present (**P**; **O**; **B**). Exception: a super-forced instant upgrade raises its `on_built_entity` before the push (**B**) |
| Deconstruction planner over an area | Editor instant deconstruction: `script_raised_destroy` `entity-events.ts:26` per entity. Other controllers: nothing until the entity is removed | none on `script_raised_destroy` | One item per selection: `removed-entity` per entity | Per-entity events: no. `on_player_deconstructed_area`: yes (**O**, by hand on 2.1.28). Vanilla cut raises the same per-entity events but no area event; its item is there at the end of the tick (**O**, by hand on 2.1.28). `deconstruct_area{player}`: item added after the events (**O**) |
| Mod selection tools: `bp100_cleanup-tool`, `-stage-move-tool`, `-stage-deconstruct-tool`, `-staged-copy-tool`, `-staged-cut-tool`, `-force-delete-tool`, `-exclude-from-blueprints-tool` | `on_player_*selected_area` through `src/lib/selection-tool.ts:35-40` | required | **None** (**B**) | Nothing to find. The mod then adds its own item (finding 8) |
| `bp100_filtered-stage-move-tool`, a deconstruction item | `on_marked_for_deconstruction` EH `selection-tools.ts:206`; `on_player_deconstructed_area` :227 | marked: optional, and the handler returns without it. area: required | As a deconstruction planner: one `removed-entity` item per selection **(B, I)** | Per-entity: no. Area event: yes **(B)** |
| Edit in the mod's entity GUI (`ui/opened-entity.tsx`) | `on_gui_click` handlers | required | None | Nothing to find |
| Edit in a vanilla entity GUI | `on_gui_closed` `entity-events.ts:54` | required | None (**B**) | Nothing to find |
| Tile build | `on_player_built_tile` `tiles/tile-events.ts:47` | required | One item per build action: `built-tile` per tile | Yes (**O**; **B**) |

Mining a project entity at a stage after its first leaves **no** undo item (**O**). Probably because the mod
rebuilds the entity in the handler, so the action is no longer valid when Factorio pushes it **(I)**.

In the editor a pasted blueprint's entities start as ghosts and are revived one at a time: at the first
`on_built_entity` the other actions' `target.name` still read `entity-ghost` (**O**).

Tagging or extending a paste's undo item from `on_built_entity` (**P**):

- The item already holds every action at the first `on_built_entity`, so its last action is not the one for the
  current entity. Tagging `item.length` each time overwrote one tag three times in a three-entity paste. The
  action's `target.position` can identify the entity **(I)**; this was not tried.
- `create_entity{player, undo_index = 1}` in the handler adds its action to the paste's item. One undo then
  reverses the paste and the added entity together, and the added action's tags reach `on_undo_applied`.
- Outside the editor, without construction robots, the paste leaves ghosts. Undo removed those ghosts but only
  marked the script-made real entity for deconstruction; redo cancelled the mark.

How the mod tells the events of one action apart (EH `shared-state.ts:12-22`, `build-events.ts:62-231`,
`blueprint-paste.ts:20-81`):

```text
pre_build(P, item)  -> lastPreBuild = {P, item, surface}; commit(toBeFastReplaced)
pre_mined           -> preMinedItemCalled = true
mined(E)            -> f = preMinedItemCalled; preMinedItemCalled = nil
                       if f == nil or isFastReplaceMine(E): toBeFastReplaced = info(E)   // defer the delete
                       else onEntityDeleted(E)
built(N)            -> lp = lastPreBuild; lastPreBuild = nil
                       if tags.bp100 or tags.bp100Items: applyPastedEntity; return
                       if toBeFastReplaced matches N: onEntityPossiblyUpdated(N); return
                       commit(toBeFastReplaced)                                           // = onEntityDeleted(old)
                       u = onEntityCreated(N); if lp and u: registerUndoActionLater(u)
marked_for_deconstruction (filtered tool) -> accumulatedUndoActions.push(...)
player_deconstructed_area                 -> registerGroupUndoAction(accumulated); clear
```

- `isFastReplaceMine` needs a `lastPreBuild` from the same tick, player and surface (`build-events.ts:123-149`).
- A mine with no pre-mined event is how the mod spots an instant upgrade.
- Nothing marks the start or end of a drag, or the end of a blueprint paste. Each `on_built_entity` and
  `on_blueprint_settings_pasted` is handled alone.
- A selection tool delivers all its entities in one event.

#### Testing Patterns

`src/test/project/event-handlers/build-events.test.ts` covers build, mine, fast replace, instant upgrade (fake
mined + built, lines 146-166) and belt drags. `selection-tools.test.ts` covers every tool, including the
filtered tool's event pair (lines 249-272). `_test-setup.ts` asserts after each test that `EventHandlerState`
and `toBeFastReplaced` are empty. Tests drive actions with real API calls (`player.build_from_cursor`,
`player.mine_entity`, `entity.rotate`) or with `Events.raiseFakeEventNamed`. No test reads
`player.undo_redo_stack`.

### 5. Actions hold live entity references, and "automatic" placement means the top item if it was made this tick

A `built-entity` action stores a reference to the entity, not a copy. Its `target` is read from the live entity
each time (**O**: it showed a recipe and filter set after the build). A `removed-entity` action stores
a copy: settings, module requests as `insert_plan`, wires to live entities, a train schedule, and a ghost's
tags. It does not store inventory contents (**O**; **B**).

| What happens to the entity | The action afterwards |
| -------------------------- | --------------------- |
| Revived from a ghost, upgraded, fast-replaced, died into a ghost | Follows the entity (revive: **O**; the rest **B**) |
| Fast-replaced by a script call without `player` | Invalid (**O**) |
| Destroyed by an undo, then rebuilt by a later undo or redo | Valid again (**O**) |
| Teleported | Still targeted, at the new position (**O**) |
| Destroyed with `{player}`, so a `removed-entity` is recorded | Keeps `target`, loses `surface_index` (**O**) |
| Destroyed by script without a player, or its surface is deleted | Stays in the item as `{type, tags}` only: invalid (**O**) |

`get_undo_item_count` counts invalid and empty items (**O**).

Where a script-made action goes (**O**; **B**):

| `player` | `undo_index` | Result |
| -------- | ------------ | ------ |
| nil | any | Nothing recorded |
| set | nil | The top item if that item was created this tick, whatever made it; otherwise a new item |
| set | `0` | A new item, even in the same tick |
| set | `n >= 1` | The n-th most recent item, 1 being the top. Beyond the count: error `undo_index out of bounds: n > count` |

`entity.rotate{by_player}`, `entity.copy_settings(src, by_player)`, `player.mine_entity` and
`player.build_from_cursor` always start a new item (**O**).

### 6. Undo pops the item, applies its actions in reverse, pushes a new inverse item, then raises `on_undo_applied`

Redo is the same with the stacks swapped. The sequence, the example and the table of stack tops below are
**O**. What a mod sees when the player undoes:

```text
1. The newest valid item leaves the undo stack. Invalid and empty items above it are dropped.
   No valid item -> nothing happens, no event
2. The item's actions are undone in REVERSE order. Each raises its echo events
3. A new inverse item lands on the redo stack, unless every action failed. The undo stack is not cleared
4. on_undo_applied {player_index, actions} fires, also when every action failed.
   actions = the item's valid actions, in forward order, as they were before step 2
```

Example for an item `[a1, a2, a3]`: echo events of a3, then a2, then a1; the redo stack gains
`[inv(a3), inv(a2), inv(a1)]`; then `on_undo_applied {actions = [a1, a2, a3]}`.

| Moment | Undo stack top | Redo stack top |
| ------ | -------------- | -------------- |
| Echo events of an undo | Next older item | Unchanged: the new item is not pushed yet |
| `on_undo_applied` | Next older item | The new inverse item |
| Echo events of a redo | Unchanged | Next redo item |
| `on_redo_applied` | The new inverse item, stamped with this tick | Next redo item |

A script call with `player` and no `undo_index` therefore behaves differently by moment (**O**): in an echo
event of an undo, or in `on_undo_applied`, it starts a new item and clears the redo stack; in
`on_redo_applied` it writes into the item that was just redone. A handler can tag the new inverse item:
`set_redo_tag` in `on_undo_applied`, `set_undo_tag` in `on_redo_applied` (**O**).

What each action type does when undone. No echo event carries `mod_name`; `on_undo_applied` and
`on_redo_applied` carry `player_index` and `actions` only (**B**).

| Action undone | Editor (instant) | Other controllers | Inverse action |
| ------------- | ---------------- | ----------------- | -------------- |
| `built-entity` | `script_raised_destroy {entity}`, **no `player_index`**; entity destroyed (**O**) | `on_marked_for_deconstruction {player_index}`; entity stays, marked (**P**; **O**, god). Ghost target: `on_pre_ghost_deconstructed`, then destroyed (**O**, god) | `removed-entity` |
| `removed-entity` | A ghost is made and silently revived: `on_built_entity {player_index, entity = real entity, tags = the action's tags}` (**O**). If the removed entity was itself a ghost, it stays a ghost (finding 10) | Entity still marked: `on_cancelled_deconstruction {player_index}`. Entity gone: `on_built_entity {entity = ghost, tags = the action's tags}` (**O**, god) | `built-entity` |
| `upgraded-entity` | `on_player_mined_entity` with no pre-mined event, then `on_built_entity`, both with `player_index` (**O**) | `on_marked_for_upgrade` or `on_cancelled_upgrade` | `upgraded-entity` |
| `rotated-entity` | `on_player_rotated_entity {player_index}` (**O**) | Same | `rotated-entity` |
| `copy-entity-settings` | **No event** (**O**) | Same | `copy-entity-settings` |
| `wire-added`, `wire-removed` | **No event**: Factorio has no wire events (**B**) | Same | The opposite |
| `built-tile`, `removed-tile` | Hand-built concrete (**O**): undo restores the old tile at once, with `script_raised_destroy` for a `deconstructible-tile-proxy`. Redo raises `on_built_entity` for a `tile-ghost` and leaves the ghost: the tile is not built | `on_built_entity` for a tile ghost | Tile actions |

`actions` in the event and the item on the other stack do not line up by index (invalid actions and reversed
order **O**; the last line is **I**):

- `actions` lists the undone item's actions in forward order, as they were before applying. Invalid actions are
  left out, though `get_undo_item` still returns them as `{type, tags}`.
- An action that fails while applying is still listed.
- The inverse item is new. Inverses are appended in reverse order, and an action can add zero, one or several.
- `inverse[j]` matches `actions[n - 1 - j]` only when every action is valid, succeeds, and adds one inverse.

Tags are not copied to the inverse item (**O**); a ghost target is the exception
([finding 10](#10-a-ghost-anchor-survives-undo-and-redo-as-long-as-the-restored-ghost-is-kept)). One path does
move them: a `removed-entity` action's tags become the `tags` of the `on_built_entity` raised when it is undone,
and the tags of the restored ghost (**O**). The mod reads `e.tags.bp100` in that event (`build-events.ts:190`).

When the world no longer matches:

| Situation | What Factorio does |
| --------- | ------------------ |
| An action's target is gone | The action is invalid: left out of `actions`, not applied (**O**) |
| No action of the item is valid, or the item is empty | The item is dropped silently, with no event and nothing pushed. The same key press goes on to the next valid item (**O**) |
| `removed-entity` and the position is now blocked | Buildability check fails; the action is skipped and adds no inverse (**O**) |
| Target belongs to another force | `built-entity`: nothing happens but it counts as applied. Others: skipped (**B**) |
| Every valid action fails | The item is used up, nothing is pushed on the other stack, `on_undo_applied` still fires (**O**) |
| The item's first valid action is on a surface the player is not viewing, or the item was added more than a minute before the last item undone (before now, when none was undone since) | A real Ctrl+Z asks the player to confirm first (**B**). `undo()` does not ask, and works from another stage (**O**). Each stage of a project is its own surface |
| Surface deleted | Items stay, with invalid actions (**O**) |
| Player changes force | Both stacks are cleared (**B**) |

### 7. The mod has no `on_undo_applied` handler: echo events run through the same handlers as live actions

`src/` has no `on_undo_applied`, `on_redo_applied` or `undo_redo_stack` (grep). The one origin check is the
inner name `bp100_undo-reference` in `on_built_entity` (`build-events.ts:171-174`). `mod_name` checks only skip
the mod's own raises (`entity-events.ts:20, 27`).

Combining finding 6 with the handlers gives what a vanilla undo does to a project today. The editor rows for a
build, a mine, an upgrade, a rotate at the first stage and the mod's own item are **O**; the rest is **I**.

| Echo event | Handler | Effect on the project |
| ---------- | ------- | --------------------- |
| Undo of a build, editor: `script_raised_destroy`, no `mod_name` | `entity-events.ts:26` → `onEntityDeleted` (PA:170) | At the entity's first stage: delete, or make a settings remnant. At a later stage: the entity is rebuilt |
| Undo of a build, other controllers: `on_marked_for_deconstruction` | `selection-tools.ts:206` | Ignored unless the cursor holds the filtered stage-move tool. Content unchanged; the entity stays marked |
| Redo of a build or undo of a mine, editor: `on_built_entity` with a real entity and no `lastPreBuild` | `build-events.ts:167` → `onEntityCreated` (PA:76) | A compatible entity exists: adopt and refresh, revive a remnant, or move the first stage down with no mod undo registered. None exists: a new `ProjectEntity` with no stage diffs |
| The same, other controllers: `on_built_entity` with a ghost | `build-events.ts:184` | Ignored: ghosts are not project entities |
| Undo of an instant upgrade: mined with no pre-mined event, then built | `setToBeFastReplaced`, then `tryFastReplace` (`build-events.ts:160, 217-227`) | Treated as an upgrade back |
| Undo of a rotate: `on_player_rotated_entity` | `entity-events.ts:62` → `onEntityRotated` (PA:408) | As a live rotate: applied at the first stage, reverted elsewhere |
| Undo of a settings paste or a wire change | No event | The mod is not told. Content keeps the old value until something else calls `onEntityPossiblyUpdated` or `onWiresPossiblyUpdated` |
| Undo of the mod's own item (finding 8): `on_built_entity` with an undo-reference ghost | `onUndoReferenceBuilt` (`undo.ts:146-156`) | Destroys the ghost and runs the mod's undo record |

Settings remnants exist for the first row: a first-stage delete makes a remnant when the entity has stage diffs
or a wire to an entity with no world entity at that stage (PA:186-205), and building over the remnant revives
it (PA:91-93, 844-850).

### 8. A script can add entity and tile actions and tag any action; a table with many non-sequence keys is slow to write

A script cannot add an action without a real entity or tile operation, and cannot change an action's own data.
`LuaUndoRedoStack` (`typed-factorio/runtime/generated/classes.d.ts:39473`) only reads items, removes items or
actions, and gets, sets or removes tags; 2.1.28 adds `undo` and `redo` (finding 9). The action types
(`concepts.d.ts:4294`) are `built-entity`, `removed-entity`, `upgraded-entity`, `upgraded-modules`,
`rotated-entity`, `copy-entity-settings`, `wire-added`, `wire-removed`, `built-tile` and `removed-tile`.

Calls that record an action when given `player` (**O**; **B**):

| Call | Action | Events at the call (editor) |
| ---- | ------ | --------------------------- |
| `surface.create_entity{player, undo_index}` | `built-entity` | None unless `raise_built` |
| `entity.destroy{player, undo_index}` | `removed-entity` | None unless `raise_destroy` |
| `entity.order_deconstruction(force, player, undo_index)` | `removed-entity`, added after the event | `script_raised_destroy`, no `player_index`; the entity is destroyed at once. God controller: `on_marked_for_deconstruction {player_index}`, entity marked (**O**) |
| `entity.order_upgrade{player, undo_index}` | `upgraded-entity` | `on_player_mined_entity`, `on_built_entity` |
| `surface.set_tiles(tiles, ..., player, undo_index)` | `built-tile` per changed tile | None unless `raise_event` |
| `surface.deconstruct_area{player}` / `cancel_deconstruct_area{player}` | `removed-entity` / `built-entity` per entity (**O**; cancel in the god controller) | `script_raised_destroy` / `on_cancelled_deconstruction` |
| `create_entity{fast_replace = true, player}` | `[removed-entity old, built-entity new]` (**O**) | The mined events, with `player_index` |

Calls that record nothing: `entity.cancel_deconstruction(force, player)` (**O**), wire connector
`connect_to` / `disconnect_from`, which also raise no event (**O**), `revive`, `clone`, and any script
write to an entity setting (**O**; **B**).

Undoing and redoing these is as in finding 6 (**O** for create, destroy and upgrade). A real undo also shows the player the usual flying text
(**B**).

Which entities a script can record an action for (**O**; reasons **B**):

| Entity | `create_entity{player}` | `destroy{player}` | Reason |
| ------ | ----------------------- | ----------------- | ------ |
| Vanilla `simple-entity-with-owner` (hidden) | `built-entity` | `removed-entity` | Passes both checks |
| `bp100_undo-reference`, `bp100_blueprint-reference-data`, `bp100_paste-pole` | **nothing** | `removed-entity` | A built action needs buildable + `player-creation` + minable; these prototypes are not minable. A removed action needs buildable + `player-creation` + an item that places it |
| `bp100_preview-entity-*` | nothing | nothing | No `player-creation` flag |
| `entity-ghost` holding `simple-entity-with-owner` or `bp100_undo-reference`. A preview entity cannot be a ghost | `built-entity` | `removed-entity`, named after the inner entity | Ghosts always pass |
| `tile-ghost` | `built-tile` | `removed-tile` | |
| `big-rock`, `fish` | `built-entity` | nothing; the built action goes invalid | No item places them |
| `set_tiles` with `player` | `built-tile` | n/a | Valid while the surface exists (**B**) |

What the mod's own undo leaves on Factorio's stack today (**O**): `registerUndo` (`undo.ts:65-84`)
creates an `entity-ghost` of `bp100_undo-reference` at `[index, 0]` on the player's surface and mines it with
`player.mine_entity`. Each registration adds one item, `[removed-entity bp100_undo-reference@index,0]`. The
world entities the mod creates on other stages add nothing, because those calls pass no player.

Tag round trips (**O**). Each action has its own named tags.

| Value written | Value read back |
| ------------- | --------------- |
| A sequence: keys exactly 1..n | Same |
| Sparse array, keys from 0, one numeric key, float key | Numeric keys become strings: `"5"`, `"1.5"` |
| Sequence part plus string keys | **All** keys become strings: `"1"`, `"2"`, `"x"` |
| Both `1` and `"1"` as keys | Error: `Duplicate key "1" in property tree` |
| `{}`, nested empty tables | `{}` |
| Numbers | Same double, including 2^53, `-0`, `1e308`, `inf`, `nan` |
| Booleans; strings with NUL bytes, empty, 10 MB long | Same |
| Nesting 1000 deep | Same |
| Boolean key; function value | Error |
| LuaObject value | **Dropped without error**: `{p = player}` reads back as `{}` |

Tag names can hold `:`, `.`, spaces and non-ASCII. A read returns a copy. `get_undo_tag` of a missing name is
nil; `get_undo_tags` of an action with no tags is nil, not `{}` (**P**; **B**).

Cost, headless on this machine (**O**):

| Tag value | `set_undo_tag` | `get_undo_tag` |
| --------- | -------------- | -------------- |
| List of 1,000 small tables (70 kB as JSON) | 0.4 ms | 0.3 ms |
| List of 10,000 (720 kB) | 3.8 ms | 5.1 ms |
| List of 100,000 (7.4 MB) | 56 ms | 57 ms |
| List of 1,000,000 (76 MB) | 556 ms | 632 ms |
| **One table with 1,000 non-sequence keys** | 3.3 ms | 0.1 ms |
| **One table with 10,000 non-sequence keys** | **325 ms** | 2.0 ms |
| One table with 100,000 non-sequence keys | Did not finish in 15 s | not reached |

Lists cost linear time; one table with k non-sequence keys costs about k² to write. No size limit was hit.

| Call | Converts | Measured |
| ---- | -------- | -------- |
| `get_undo_tag`, `set_undo_tag` | Only the named tag | 1-7 µs for a small tag beside a 76 MB one |
| `get_undo_tags` | Every tag of the action | 63 ms beside a 7.4 MB tag |
| `get_undo_item(i)` | Every action and every tag of the item | 4.9 ms for 5,000 untagged actions; 86 ms for one action with a 7.4 MB tag |
| Tagging 5,000 actions one by one | | 2.2 ms to set, 1.4 ms to read |

Stack limits:

- 100 items per stack; a new item drops the oldest (**O**; **B**). No limit on actions per item
  was found; 5,000 worked.
- One undo stack and one redo stack per player. Both stacks, with tags, are saved in the map (**B**).
- One item can span surfaces and mix create and destroy actions. Undo and redo raise all of its echo events in one
  tick, and each action keeps its own tags (**P**).
- Removing an item's last action leaves an empty item that still counts (**O**). It still answers to
  `undo_index = 1`, and undo skips it (**B**).
- The redo stack is cleared by any new undo item whatever made it, script calls included (**O**), and by a merge
  into the top item during a drag (**B**). Writing into an existing item (`undo_index >= 1`, or the automatic
  same-tick case) does not clear redo (**O**, finding 11). Pushing the inverse item during undo or redo does not
  clear the other stack (**B**).

### 9. From 2.1.28 a script can undo and redo

```ts
player.undo_redo_stack.undo(): boolean     // raises on_undo_applied
player.undo_redo_stack.redo(): boolean     // raises on_redo_applied
```

- They act "as if the player used undo", without the sound or the confirmation for old items (API docs). All
  events are raised before the call returns (**O**).
- They return whether an action was applied. When every valid action fails, `on_undo_applied` still fires but the
  call returns false (**O**).
- They work headless under `factorio-test`, in the tick the item was made (**O**).
- typed-factorio 4.9.0, the latest release, describes 2.1.25 and lacks both. Declare them until it catches up, as
  the experiment script does.
- Before 2.1.28 there was no trigger, so today's tests call `_simulateUndo` (`undo.ts:158`). It runs the mod's
  undo record directly and skips Factorio's stack, the undo-reference ghost and `on_built_entity`.

Still without a script stand-in: dragging with a planner or selection tool, vanilla cut, belt drags, and the
confirmation prompt.

### 10. A ghost anchor survives undo and redo as long as the restored ghost is kept

Findings 10 to 15 are follow-up lookups made while revising the TDD. Findings 10 to 13 are **B** unless marked.

Finding 10 corrects finding 6 in two places: a `removed-entity` whose target was a ghost comes back as a ghost
in every controller, and its tags do reach the redo side, through the ghost. The cycle below is **O**.

```text
script: ghost.destroy{player, undo_index}
  undo stack: removed-entity for the ghost       tags = the ghost's tags, plus later set_undo_tag calls
                                                 valid while the surface exists
undo
  a new ghost G' appears, with tags = all the action's tags
  on_built_entity {player_index, entity = G', tags}
  redo stack: built-entity targeting G', no tags
redo
  on_pre_ghost_deconstructed {player_index, ghost = G'}
  G' is destroyed
  undo stack: removed-entity for G', tags = the tags G' had before the event; redo is not cleared
```

- A restored ghost stays a ghost under instant building too, so the editor, god and character controllers behave
  alike.
- The inverse item is pushed only if it is still valid after every action has applied. If a handler destroys G'
  inside `on_built_entity`, as `onUndoReferenceBuilt` does today (`src/project/actions/undo.ts:146-156`), nothing
  is pushed to the redo stack (**O**).
- The cycle has no limit **(I)**.
- **A `[built-entity, removed-entity]` pair for one ghost needs no kept ghost** (**O**). Make it with
  `create_entity{player, undo_index = 0}`, `ghost.destroy{player, undo_index = 1}`, and tag action 2. Every undo
  and every redo raises `on_built_entity` with the tags; Factorio then removes the ghost itself, and the tags are
  on the new inverse item. Observed with `simple-entity-with-owner`. With `bp100_undo-reference`, today's handler
  destroys the ghost first, which was not tried.
- The same pair on a real entity, with instant deconstruction, raises `on_built_entity` and then
  `script_raised_destroy` on every undo and every redo, and leaves no entity (**P**).
- Restoring checks buildability as a blueprint ghost. An equal entity at the same position fails that check.
  `bp100_undo-reference` has no `collision_box`, and zero-size boxes never collide, so identical ghosts can share
  a position **(I)**. It is
  restored at every position tried, ungenerated chunks included; `simple-entity-with-owner`, which has a collision
  box, was refused at some of the same positions (**O**, cause not determined).
- A failed check consumes the action and adds no inverse. The action still appears in `on_undo_applied.actions`.
- The player sees flying text on every undo and redo: "Undo deconstruction of <entity name>". There are no
  alerts.

### 11. A script can append an action to any undo item and remove any action; neither clears redo

- `undo_index = n >= 1` appends at the end of item n's actions. n counts from the top over all items, valid or
  not. It reaches the undo stack only.
- Appending does not clear the redo stack (**O**) or change the item's age; only a new item does. An append is not
  validity-checked, unlike a new item.
- `remove_undo_action(i, a)` erases one action and later actions shift down. An emptied item stays and still
  counts. `remove_undo_item(i)` erases the item. The redo versions match. Neither has other side effects.
- Actions apply in reverse, so an action appended last is applied first on undo. Its inverse is then first in
  the redo item and applied last on redo **(I, from finding 6)**.

### 12. A drag step merges into whatever item is on top of the undo stack

A drag step merges when all of these hold: the player's undo-merging setting is on, the drag's last built entity
is alive, and the placed entity is not an electric pole.

The step merges into whatever item is on top at that moment, whatever that item contains. The merge resets the
item's age, clears redo, and happens before `on_built_entity`.

| A script, between two drag steps | The next step |
| -------------------------------- | ------------- |
| Changes the top item's actions | Merges into that item |
| Pushes a new item | Merges into the new item |
| Removes the drag's item | Merges into the older item below and resets its age |

### 13. Nothing signals an undo before `on_undo_applied`, and an item's age is not readable

- The API has no earlier event, flag or field. A custom input linked to `undo` fires first, but also when nothing
  is undone, and a confirmation prompt can delay the undo **(I)**.
- Two in-band markers exist: `on_built_entity.tags` during the undo of a tagged `removed-entity`, and
  `ghost.tags` in `on_pre_ghost_deconstructed` during the redo of a ghost's `built-entity`.
- `get_undo_item` returns actions only, with no tick or other item data. The automatic placement rule of finding
  5 uses the top item, valid or not, when it was made in the current tick.
- `on_undo_applied.actions[].tags` holds every tag of every valid action, with no size or count cap. Raising the event
  should cost k² in the number of tag names on one action **(I, from finding 8)**.

### 14. Mod facts looked up for the TDD

| Topic | Fact |
| ----- | ---- |
| Nil placeholder in `storage` | One empty table, `storage.nilPlaceholder`, made in `on_init` (`src/utils/diff-value.ts:17`), compared by identity at 6 sites (`diff-value.ts:24, 32`; `entity/stage-diff.ts:41`; `import-export/entity.ts:70`; `tiles/ProjectTile.ts:35, 86`). Also used by `ProjectTile.values` and `DiffedProperty` |
| Nil placeholder elsewhere | Entity export and blueprint tag `bp100`: `{__nil: true}` (`import-export/entity.ts:48`; `ui/create-blueprint-with-stage-info.ts:53`). Project-settings export: the string `"__nil"` (`import-export/project.ts:20`) |
| `deepCompare` (`src/lib/_util.ts:23-34`) | Structural. Two `{__nil: true}` tables are equal. Today's `{}` placeholder equals any empty table **(I)**; `getDiffDiff` and `trimDiffs` compare diff values with it (`stage-diff.ts:65`, `ProjectEntity.ts:511`) |
| `bp100_undo-reference` | `simple-entity-with-owner`, flags `player-creation` and `placeable-off-grid`, empty collision mask, empty sprite, hidden; no `collision_box`, `selection_box` or `minable` (`src/prototypes/entity-marker.ts:13-37`). The blueprint filter excludes it (`ui/edit-blueprint-filters.tsx:29`) |
| Tags read from build events | `bp100` and `bp100Items`, in `on_built_entity` and `on_blueprint_settings_pasted` (EH `build-events.ts:57-58, 190-191`) |
| Controllers | The editor is not required. The mod suggests it once and skips the prompt for cheat mode, editor or god (`ui/mod-button.tsx:35-66`). Tests use the editor (`src/test/test-init.ts:21, 70`) |
| Deferred work | `DelayedEvent` registers a destroyed render object and runs on `on_object_destroyed`, at the end of the current or next tick (`src/lib/delayed-event.ts:24-44`). `registerUndoActionLater` uses it for hand builds only (`build-events.ts:213`). The only always-on `on_tick` is `src/lib/task.tsx:150` |
| `EntityStorage` | `LuaMap<ProjectEntity, LuaMap<type, LuaMap<StageNumber, object>>>`, keyed by entity object, 8 public methods that all take the entity, one instance per `WorldPresentation`, in `storage` (`project/EntityStorage.ts:16-101`; `WorldPresentation.ts:111`) |
| `newProjectEntity` | 4 call sites outside tests (`import-export/entity.ts:147`; `import-export/from-blueprint-book.ts:53`; PA:1017, 1028) and 104 in tests. `src/test/entity/ProjectEntity.test.ts` works only on entities that are in no content |

### 15. Facts looked up for the program design review

| Topic | Fact |
| ----- | ---- |
| Fast replace by an upgrade or a rotated copy, first stage | The mod updates the entity and deletes nothing, but Factorio's item is `[removed-entity old, built-entity new]`. Undo raises `script_raised_destroy` for the new entity, which the mod handles as a delete, then `on_built_entity` for the old one (**O**) |
| The same, today | With a stage diff, the delete makes a settings remnant, and the build revives it: stage diffs survive, but the entity stays upgraded, so undo appears to do nothing. Without one, the entity is deleted and added again (**O**) |
| Holding that delete back | Prototype: `script_raised_destroy` calls `setToBeFastReplaced`, and `on_undo_applied` and `on_redo_applied` call `clearToBeFastReplaced`. Undo, redo, undo of an upgrade, a rotated belt and an upgraded underground pair then each update the same entity and keep its stage diffs; undoing a plain build still deletes (**O**). Two existing tests failed, both because they expect a script destroy to act at once |
| `isFastReplaceable` (EH `build-events.ts`) | Compares position and type, not surface or stage |
| Mining a vehicle that has moved | The action has the position it was mined at. The content has the position it was built at (**O**) |
| Two rails crossing at one position | Two `removed-entity` actions that differ only in `target.direction`, absent for north (**O**) |
| Refreshing a vehicle | `updateEntity` never moves one: it only adds equipment, or rebuilds it in place when its name or quality changed (`entity/save-load.ts`). `updateWorldEntitiesInRange` skips its position check for movable types |
| World write missing from finding 2's counts | `forceFlipUnderground(worldEntity)` at UG:50, for a refused rotation |

## Code References

Key files, not exhaustive.

**Content and entities**

- `src/entity/ProjectContent.ts`: `ContentObserver` (:36-51), `batch` (:178-261), lookups (:263-388), mutators (:414-654), `_assertCorrect` (:660-674)
- `src/entity/ProjectEntity.ts`: wire maps (:196, :255-303), value and diff writes (:340-523), stage properties (:553-642)
- `src/entity/StagedValue.ts`: stage range asserts and diff folding (:74-121), stage insert and merge (:215-241)
- `src/entity/wires.ts`, `src/entity/wire-connection.ts`, `src/entity/registration.ts`, `src/entity/map2d.ts`

**Actions and world**

- `src/project/actions/ProjectActions.ts`: create and overbuild (:76-165), delete and remnants (:170-213), update (:217-473), stage moves (:521-586), paste (:590-631), undo lookup (:833-842)
- `src/project/actions/underground-belt-actions.ts`, `src/project/actions/tile-actions.ts`
- `src/project/actions/undo.ts`, `src/project/actions/undo-records.ts`
- `src/project/WorldPresentation.ts`: observer reactions (:124-169), update methods (:334-361), range update (:441-515), `worldUpdatesBlocked` (:72-80)
- `src/project/EntityStorage.ts`, `src/project/Project.ts` (:175-230)

**Event handlers**

- `src/project/event-handlers/build-events.ts`, `entity-events.ts`, `wire-events.ts`, `blueprint-paste.ts`, `selection-tools.ts`, `shared-state.ts`, `misc-events.ts`
- `src/lib/selection-tool.ts`, `src/tiles/tile-events.ts`, `src/ui/opened-entity.tsx`, `src/prototypes/entity-marker.ts`

**Tests**

- `src/test/entity/`, `src/test/project/`, `src/test/project/event-handlers/`, `src/test/integration/` (helpers: `integration-test-util.ts`, `Project-mock.ts`, `_test-setup.ts`)

**Experiments**: [`02-undo-experiments.test.ts.txt`](02-undo-experiments.test.ts.txt). Its header says how to run it
and add to it.

## Architecture Documentation

```text
Factorio event
  -> event-handlers/*            parse the event; EventHandlerState links events of one action
    -> ProjectActions            checks (overlap, stage range), decides what changes
      -> MutableProjectContent   mutates entities, notifies the observer (batched or not)
        -> WorldPresentation     observer: rebuilds world entities, wires, highlights
      -> WorldPresentation       direct: adopt a LuaEntity, refresh when content did not change, tiles
    -> undo.ts                   registerUndo: a mined ghost on Factorio's stack + a record in storage
```

- Content rules are split across three layers; the content collection enforces the fewest.
- The world is updated synchronously, inside the content mutator, unless a `batch` is open.
- The mod's undo and Factorio's undo are two separate records joined by one hidden ghost per mod undo. Factorio's
  own undo of a player action reaches the mod only as ordinary build and destroy events.

## Open Questions

1. **Does the custom input `bp100_build` fire before or after the wire item is on the stack?** Not determined.
2. **What does `bp100_filtered-stage-move-tool` do in the editor with instant deconstruction?** The
   editor is understood to raise `script_raised_destroy` and destroy the entity instead of raising
   `on_marked_for_deconstruction`, which is the event the tool's handler listens to. Its tests use fake events.
3. **Real planner and drag gestures** (deconstruction planner, upgrade planner, belt drag, wires) were not
   observed; their rows in finding 4 are **B**.
