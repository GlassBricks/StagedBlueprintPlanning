---
date: 2027-01-01 20:40 PST
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "c127d9dd830a1e17a0539248990cc0a60fd94d3b"
topic: "World state, stages and cost"
type: research
tags: [research, world, stages, undo, performance]
status: complete
---

# Research: World State, Stages and Cost

## Research Question

The six questions in
[`02-research-questions-world-state-and-cost.md`](02-research-questions-world-state-and-cost.md): what state is only in
the world (1), what reads or writes other stages (2), how a stage is identified (3), what script changes do to undo
items (4), what world changes cost (5), and what a large project costs (6).

## Research Methodology

This document describes the current system. Findings 1 to 3 come from reading the code. Findings 4 to 6 come from
experiments on **Factorio 2.1.28**, headless, on an Apple M4 Pro with 48 GB. Scripts:

| Script | Finding |
| ------ | ------- |
| [`03-undo-after-script-changes`](03-undo-after-script-changes.test.ts.txt) | 4 |
| [`03-viewed-surface-and-rebuild-undo`](03-viewed-surface-and-rebuild-undo.test.ts.txt) | 4, 6 |
| [`03-entity-operation-costs`](03-entity-operation-costs.test.ts.txt) | 5 |
| [`03-project-cost`](03-project-cost.test.ts.txt), run by [`03-project-cost-runner`](03-project-cost-runner.test.ts.txt) | 5, 6 |

Numbers are medians, with `[min-max]`. "Inferred" marks what was neither read in code nor measured. At the user's
request, generated projects stop at 8,000 entities; nothing was measured at 20k. Paths are under `src/`; `WP` is
`project/world/WorldPresentation.ts`.

## Summary

`rebuildStage()` reads nothing from the world first, so what is only in the world is lost: vehicle positions, train
schedules, inventories, `disabled_by_script`, and the fact that an entity is missing. A flush touches every stage that
changed, whoever is viewing it, and redraws highlights in all stages. Placement errors, wires made by Factorio, blocked
tiles and blueprints cannot be worked out from the content alone.

An undo item follows one world entity. Updating an entity in place, or moving it on its own surface, keeps undo and redo
working. Destroying it and making the same one again, cloning it, or moving it to another surface disables the item, even
if it is moved back. So after `rebuildStage()`, actions in that stage that target an existing entity can't be undone.

Rebuilding a stage takes about 30 µs per project entity and grows almost in proportion to their number. Only cars and
spidertrons can move between surfaces; everything else buildable can be cloned, except space platform hubs.

Save size, load time and memory grow with entities × stages. Idle tick time grows faster than that, and nearly all of it
is in real entities (inserters and the electric network). The mod's storage and its one tick handler cost almost nothing
per tick. These measurements do not explain the reported 1-minute load: a map with 119k world entities loads in under
half a second here.

## Detailed Findings

### 1. `rebuildStage()` loses everything that is only in the world

```text
rebuildStage(stage)                         project/stage-operations.ts:17
├ WP.resetStage(stage)                      WP:201   does not read or save anything
│ ├ destroy trains, then all player-creation entities, in the content or not
│ ├ reset tiles that an item can place, and all tiles in the content
│ └ destroy previews
└ mark every entity Dirty at this stage -> onFlush
  ├ make world entities or previews again   WP:308
  ├ wires at this stage
  └ highlights of every entity, in ALL stages
```

| State only in the world | Who relies on it | In `rebuildStage()` |
| ----------------------- | ---------------- | ------------------- |
| Missing entity: a preview where a real one belongs. The mark itself lasts one flush (`world/ProjectMutator.ts:96`) | `hasErrorAt()` WP:142; set when an entity dies, a surface is cleared, or a rail under a carriage goes | **Lost**: the entity is built again |
| Entity that could not be placed, or an underground belt of the wrong type | `hasErrorAt()`, error highlights | Tried again |
| Vehicle position and orientation | Updates keep them (WP:328); `actions/vehicle-actions.ts:11,37` | **Lost**: back to the content's position |
| Train couplings | Removed when saved, `entity/save-load.ts:445` | **Lost**: carriages that touch are coupled |
| Train schedule, manual mode, speed | Blueprints (`include_trains`); `locomotivesPendingAutomatic` | **Lost** |
| Inventories, fluids, energy, crafting progress, health, circuit state | Only the fuel inventory index, for a highlight (`EntityHighlights.ts:341`) | **Lost**. Modules, item requests and vehicle equipment come back from the content |
| `disabled_by_script` | Set only by `setAllEntitiesDisabled()` (`stage-operations.ts:65`, two buttons) | **Lost**: entities are enabled |
| Upgrade and deconstruction marks | `WorldEdits.ts:282` | **Lost** |
| Settings or wires not read yet; data that other mods keep per entity | `readWorld()`; the other mod | **Lost**. Other mods get script destroy and build events |
| Untracked player-creation entities | `readWorld()` would add them | **Lost** |
| Untracked tiles that an item can place, such as landfill under entities | Blueprints (`always_include_tiles`) | **Lost** |
| Entity ghosts; other terrain; surface properties; time of day; chunks | `syncMapGenSettings()` reads surface settings | Kept |
| Highlights and render objects | Display only | Drawn again |

`resyncWithWorld()` runs `readWorld()` before it rebuilds. That saves settings, direction and wires, but not positions,
schedules, inventories or tiles.

#### Testing Patterns

Integration tests on real surfaces: `test/integration/stage-operations.test.ts` ("rebuildStage", "resyncWithWorld"),
`trains-and-vehicles.test.ts` ("rebuilding stage does not delete train", "rebuilt train stays in manual mode"),
`item-requests.test.ts`, and `test/project/world/WorldPresentation.test.ts` ("resetStage…", missing marks). No test was
found for inventories or `disabled_by_script` after a rebuild.

### 2. A flush works on every changed stage, and several steps need the world's answer

No step knows which stage a player is viewing. In the order of `WP.onFlush()` (WP:92):

| Step | Stages | Can the content alone answer? | `getWorldEntity()` is nil |
| ---- | ------ | ----------------------------- | ------------------------- |
| Delete removed entities | All | Yes | Nothing to do |
| Pole bridges (`pole-bridges.ts`) | All | **No**: Factorio chooses which bridges to make | Skips the stage |
| Destroy outdated entities; carriages on rails | Past the last stage, and marked stages | **No**, for rails: needs the carriages on them | Nothing to do |
| Tiles (`WorldTiles.ts:42`) | First changed to last | **No**: an entity can block a tile, and the tile that stays is written to the content | — |
| Create or update entities (WP:308) | First changed to last. From stage 1 if it starts at or before the first stage | Values yes; whether placement succeeds **no** | Creates it, or a preview |
| Underground belts (`underground-belts.ts:49`) | Changed stages | **No**: Factorio pairs them and sets the type | Skips |
| Save wires that Factorio made | First to last stage of the entity | **No** | No wires |
| Connect and disconnect wires (`wires.ts:17`) | Changed stages | Wanted wires yes; existing ones **no** | Skips that wire |
| Highlights (`EntityHighlights.ts:315`) | **All stages up to the last** | All except errors | Shows an error |

Outside a flush:

| Code | Stages | Can the content alone answer? | Nil |
| ---- | ------ | ----------------------------- | --- |
| `readWorld()`, `readTiles()` (`stage-operations.ts:29,44`) | All | **No**; reading the world is their purpose | Skips, so missing entities stay in the content |
| Insert, merge or discard a stage (`Project.ts:175-236`) | The new or neighbouring stage is rebuilt. Discard also flushes affected stages | Yes, except a platform hub | Makes it |
| Blueprint books and exports (`blueprints/blueprint-creation.ts:146-210`) | **Every stage**: runs `create_blueprint` on its surface | **No**: entities, wires, tiles and schedules come from the surface. Which entities to keep, and the area, come from the content | Left out of the blueprint |
| Blueprint settings preview (`edit-blueprint-settings.ts:64`) | The chosen stage; the last stage for the defaults | **No** | "Empty" message |
| Entity info GUI (`ui/opened-entity.tsx:36,96`) | Viewed stage only. On a stage change it opens the same entity there | **No**: needs a `LuaEntity` to open, and the error state | Closes; offers "delete" |
| Reset or set vehicle location (`vehicle-actions.ts`) | **First stage**, whatever is viewed | **No**: train and position | Reset builds it; set does nothing |
| `/clean-broken-entities` (`ui/commands.ts:14`) | **First stage of every entity in every project** | **No** | **Deletes the entity from the project** |
| Undo and redo of settings and wires (`undo/reread-undone.ts:62`) | The stage named in the undo action | **No**: the event holds no result | Skips |
| `on_chunk_generated` (`misc-events.ts:13`) | The event's stage, then the same chunk in **all** stages | **No** | Skips |
| Cleanup tool (`PlayerEdits.ts:113`) | Checks the viewed stage, rebuilds in all | **No** | Counts as broken |

Taking a blueprint does not change the surface. Creating or updating an entity places a short-lived ghost
(`save-load.ts:175`).

#### Testing Patterns

Each world step has a unit test in `test/project/world/` (`WorldPresentation`, `EntityHighlights`, `wires`,
`EntityStorage`), and integration tests in `test/integration/` (`wire-connections`, `underground-belt`, `tile-updates`).
`random-changes.ts` compares world and project in all stages after random edits. Blueprints: `test/blueprints/`.

### 3. The surface is the only link from an event, entity or player to a stage

`getStageAtSurface(index)` reads the map `storage.surfaceIndexToStage` (`Project.ts:82,298`). Every event handler, tool and
hotkey starts from the surface of the event, entity or player. Inserting or deleting a stage rewrites the map; the `Stage`
objects stay the same and get new numbers. `rebuildStage()` does not touch it. If something else deletes a stage's
surface, the stage is merged (`Project.ts:379`).

`playerCurrentStage(player)` is a property per player, set in `updatePlayer()` (`ui/player-current-stage.ts:32`). That runs
on `on_player_changed_surface`, and when a stage or project is deleted. A rebuild does not trigger it.

| Listens to | What it does |
| ---------- | ------------ |
| `playerStageChanged` | `opened-entity.tsx:36` opens the same entity in the new stage. `stage-move-tool.ts:60` relabels the tool. `ProjectSettings.tsx:252` redraws for another project |
| The `playerCurrentStage` property | Stage selector, project list, stage and blueprint settings tabs |

Data kept across events or ticks that points at a stage's world:

| Data | Scope | When the stage is rebuilt | Several players |
| ---- | ----- | ------------------------- | --------------- |
| `entityStorage` (`world/EntityStorage.ts`): every world entity, preview and highlight, by entity and stage | Project | Replaced; invalid ones are dropped when read | Shared, correct |
| `entityByUnitNumber`, `surfaceByUnitNumber` (`entity/registration.ts:10`), vehicles only | Global | Replaced | Shared, correct |
| `EventHandlerState.lastPreBuild` with its surface (`shared-state.ts:15`) | **Global**, one value | Kept | Any player's cursor, surface or selection change clears it |
| `EventHandlerState.preMinedItemCalled`, `filteredStageMoves` | **Global**, one value, within one action | Kept | Another player's move pushes out the first |
| `pasteState.toBeFastReplaced`, `ongoingPaste` (`blueprint-paste.ts:38`) | **Global**, until the end of the tick | Kept; holds a position, not an entity | One at a time |
| `locomotivesPendingAutomatic` | Global set | Entry removed | Fine |
| `possiblyOpenedModdedEntity`, `lastWireAffectedEntity` (`shared-state.ts:37`) | Per player | Entity becomes invalid. The modded GUI finds it again by position; the wire one is ignored | Fine |
| `lastProjectSurface`, `lastNonProjectLocation`, and `lastStage` and `lastPosition` per project | Per player | Kept | Fine |
| Undo data: `undoEntries`, deletion tags | Per player | Kept: holds project entities, not world entities. Factorio's own items break ([finding 4](#4-an-undo-item-works-only-while-its-world-entity-is-the-same-one)) | Fine |
| `storage.currentTask` (`lib/task.tsx:67`) | **Global** | Rebuild tasks hold `Stage`s and check `valid`. A blueprint task holds unit numbers, so a rebuild while it runs would make them stale (inferred) | A new task cancels the other player's |

Two gaps, from reading only. `possiblyOpenedModdedEntity.surface` is used without a `valid` check
(`misc-events.ts:62,112`). `lastStage` and `moveTargetStage` are numbers, and nothing was found that shifts them when a stage
is inserted or deleted.

#### Testing Patterns

`test/project/Project.test.ts` (`getStageAtSurface`, stage changes), `test/ui/player-current-stage.test.ts`,
`test/ui/opened-entity.test.ts`, `test/project/event-handlers/*.test.ts`. No test with two players was found.

### 4. An undo item works only while its world entity is the same one

Extends findings 5 and 6 of the
[earlier undo research](../../archive/content-change-records/02-research-content-and-undo.md). All of it was seen in-game,
once per case, on two plain surfaces, with the editor and god controllers. Player actions were Lua stand-ins. `undo()`
was called from a script, so the prompt that a real Ctrl+Z can show was not covered.

| Script change to the entity | Undo of a build, rotate, settings paste, upgrade or wire | Redo of the same, or redo of a mine |
| --------------------------- | -------------------------------------------------------- | ----------------------------------- |
| Nothing | Works | Works |
| Updated in place | Works | Works |
| Teleported on the same surface, and back | Works | Works |
| **Destroyed, same entity made at the same place** | **Lost** | **Lost** |
| **Cloned to another surface, original destroyed**; also if cloned back | **Lost** | **Lost** |
| **Car teleported to another surface**; also if moved back | **Lost** | Not tested |
| Anything else teleported to another surface | Lua error; entity unchanged | — |

- **Lost** means: the action has no `target` or `surface_index`, `undo()` returns false, nothing changes, and the mod gets
  **no event**. The item is used up, and nothing goes on the other stack.
- In a project, building a chest in stage 2 and then rebuilding stage 2 makes that build impossible to undo. Rebuilding
  stage 1 or 3 instead does not.
- Undoing a settings paste after an update in place restores the settings from before the paste. Redo then brings back the
  script's value, not the pasted one.

A `removed-entity` action (undo of a mine, redo of a build) stores a copy, so it only needs its position:

| At the position | Undo of a mine |
| --------------- | -------------- |
| Free, also after the surface was cleared, or while the player views another surface | Works |
| The mod's preview entity | Works; the preview stays under the new entity |
| The same entity made by a script, in any direction; a fast-replaceable one; an unrelated one; any ghost | Fails: nothing built, item used up, but `on_undo_applied` **does** fire |
| Free, but the other end of its wire was made again | Works, without the wire |

In god mode, undoing a build only marks the entity, so its redo also survives an update in place.

**Events and surfaces.** Every event had the entity on the action's own surface, also when the player viewed another.
`on_undo_applied` has no entity; its actions have a `surface_index`. Settings and wires raise no other event. A clone raises
`on_entity_cloned` with the new surface.

#### Testing Patterns

`test/integration/undo-redo.test.ts` and `deletion-tags.test.ts`, with `test/undo-util.ts`. No test was found for undo after
`rebuildStage()`.

### 5. Rebuilding a stage costs about 30 µs per entity, a third of it for highlights in all stages

**One operation.** µs per entity: 7 repeats of 1,000 entities, after a warm-up. The slowest repeats were up to 4 times the
median.

| Entity | `create_entity` | Mod's `createEntity()` | Mod's `updateEntity()`, same value | Destroy | `clone()` | `clone_entities()`, one call |
| ------ | --------------: | ---------------------: | ---------------------------------: | ------: | --------: | ---------------------------: |
| Belt | 1.7 | 6.4 | 6.1 | 0.3 | 3.5 | 2.6 |
| Inserter, with a setting | 1.4 | 10.8 | 5.4 | 0.2 | 3.3 | 2.2 |
| Assembling machine, with a recipe | 6.6 | 22.0 | 9.8 | 0.2 | 10.6 | 7.8 |
| Beacon | 1.5 | 6.4 | 5.4 | 0.2 | 4.8 | 2.4 |
| Medium pole | 2.2 | 8.3 | 4.7 | 3.2 | 3.2 | 2.8 |
| Pipe, steel chest | 1.4 | 6.3 | 5.5 | 0.2-0.4 | 3.2 | 2.4 |
| Straight rail | 1.9 | 6.9 | 4.9 | 0.3 | 4.7 | 2.8 |
| Car | 1.8 | 10.9 | 0.5 | 0.2 | — | — |
| Preview | 2.0 | — | — | 0.2 | 2.7 | — |
| Highlight box | 1.9 | — | — | 0.2 | not possible | — |
| Sprite (render object) | 1.3 | — | — | 0.2 | — | — |

Teleporting a car to another surface takes 0.5 µs. Setting `disabled_by_script` takes 0.1 µs.

**What can move or be cloned**, tested for each buildable entity type (base game, Space Age, EditorExtensions):

| | Entities |
| --- | --- |
| Teleport to another surface | Only cars, tanks and spidertrons. All others raise an error, including trains, previews and ghosts |
| Teleport on the same surface | All but belts, undergrounds, splitters, loaders, rails, rail ramps and supports, highlight boxes |
| `clone()` to another surface | All but highlight boxes and the space platform hub |

A clone keeps its recipe, items and `disabled_by_script`. `clone()` drops wires; `clone_entities()` keeps wires between the
cloned entities.

**`rebuildStage()`**, ms, on the generated project of finding 6, 15 stages, rebuilding stage 8. 6 repeats per size.

| Project entities | 500 | 1,000 | 2,000 | 4,000 | 8,000 |
| ---------------- | --: | ----: | ----: | ----: | ----: |
| **Total** | **14** [14-18] | **28** [26-30] | **58** [53-62] | **122** [108-128] | **258** [228-271] |
| `resetStage()`, without tiles | 3 | 4 | 8 | 13 | 35 |
| Tiles | 1.5 | 3 | 6 | 16 | 32 |
| Entities and previews | 4 | 8 | 16 | 31 | 66 |
| Wires and pole bridges | 1 | 2 | 4 | 8 | 18 |
| Highlights | 5 | 10 | 20 | 40 | 84 |
| µs per entity, total | 29 | 28 | 29 | 30 | 32 |

Steps were timed in separate runs, so they do not add up exactly.

- From 500 to 8,000 entities, 16 times as many, the total grew 18 times. No step grew much faster than the number of
  entities. Continuing that line gives roughly 0.65 s for 20,000 entities; this was not measured.
- Highlights are the step that depends on the number of **stages**, as each entity's highlights are updated in all of them:
  for 2,000 entities, 3.5 ms with 1 stage, 10 with 5, 14 with 10 and 20 with 15. In total, 1 stage takes 45 ms and 15 take 58.
- The project has no underground belts, trains or item requests, so their cost is not included.

### 6. Real entities cause the idle tick time; entities × stages cause the size, load time and memory

**The project.** The generator repeats a block of 20 entities: 10 belts, 4 inserters, 3 assembling machines with a recipe, 1
beacon, 1 pipe, 1 medium pole with a copper and a circuit wire, and 14 concrete tiles. First stages are spread evenly.
In each block, one inserter is upgraded later, one machine changes recipe later, and one belt has a last stage. Nothing
has power or items.

#### Baseline: 4,000 entities, 15 stages

It is made in about 2 seconds, and its differences from 1 stage are well above the noise. Start it with
`{"n":4000,"stages":15,"content":"mixed","name":"base"}`.

| | 15 stages | Same content, 1 stage | 15 empty stages |
| --- | ---: | ---: | ---: |
| World entities: real / preview | 31,118 / 28,015 | 4,000 / 0 | 0 / 0 |
| Highlight boxes / render objects | 400 / 1,872 | 0 / 0 | 0 / 0 |
| Load time, ms | **282** [265-343] | 84 [82-90] | 105 [103-127] |
| Save size (zip), MB | **2.45** | 0.39 | 0.99 |
| `script.dat`, unpacked, MB | **2.20** | 1.08 | 0.05 |
| Process memory (peak RSS), MB | **587** [584-600] | 460 [454-464] | 475 [464-493] |
| Idle tick, ms | **0.576** [0.571-0.588] | 0.191 [0.191-0.201] | 0.190 [0.189-0.199] |

How each was measured, with Factorio's `--benchmark` and without `factorio-test` or a player:

- **Load**: from the start of one map load to the next, with 1 tick between; 9 loads. It includes unloading. It does not
  include starting Factorio (0.65 s headless), loading sprites, or other mods.
- **Memory**: highest of the whole process, 3 processes. An empty 1-stage project already takes 451 MB.
- **Tick**: mean of 1,000 ticks; 9 runs.

#### How the costs grow

| Entities × stages | World entities | Load, ms | Save, MB | Memory, MB | Tick, ms |
| ----------------- | -------------: | -------: | -------: | ---------: | -------: |
| 500 × 15 | 7k | 123 | 1.20 | 503 | 0.223 |
| 1,000 × 15 | 15k | 140 | 1.37 | 491 | 0.252 |
| 2,000 × 1 | 2k | 68 | 0.30 | 455 | 0.178 |
| 2,000 × 5 | 10k | 100 | 0.71 | 474 | 0.225 |
| 2,000 × 10 | 20k | 138 | 1.18 | 478 | 0.267 |
| 2,000 × 15 | 30k | 188 | 1.73 | 512 | 0.315 |
| 4,000 × 15 | 59k | 282 | 2.45 | 587 | 0.576 |
| 8,000 × 1 | 8k | 120 | 0.57 | 488 | 0.214 |
| 8,000 × 15 | 118k | 446 | 3.85 | 720 | 1.602 [1.45-1.83] |

- **Load and save size** grow in step with world entities, on top of a fixed cost per stage: about 4 ms and 57 KB for the 256
  chunks that each empty stage has.
- **Memory** does too, but below about 30k world entities the differences are close to the noise (±20 MB).
- **Tick time grows faster.** Above the 0.19 ms of 15 empty stages, going from 30k to 59k to 118k world entities adds 0.13,
  0.39 and 1.41 ms. The time per inserter rises almost 3 times from 2,000 to 8,000 entities, perhaps because entities no longer fit in the CPU cache
  (inferred). So this should not be scaled up in a straight line: 20k × 15 was not measured, and would cost more than 2.5
  times the 8,000 × 15 figure if the trend goes on.

#### Where the cost is

From 8,000 × 15, by removing one thing just before saving:

| Saved with | Load, ms | Save, MB | Memory, MB | Tick, ms |
| ---------- | -------: | -------: | ---------: | -------: |
| Everything | 446 | 3.85 | 720 | 1.60 |
| No highlights (800 boxes, 3,738 sprites) | 388 | 3.75 | 735 | 1.46 |
| No previews (56k) | 357 | 3.29 | 715 | 1.14 |
| No real entities (62k) | not measured | 1.88 | 578 | **0.196** |
| No `EntityStorage` data | 304 | 3.41 | 676 | 1.32 |
| No project in `storage` at all | 275 | 3.23 | 647 | 1.49 |
| No world entities, storage kept | 216 | 1.29 | 579 | 0.193 |
| 15 empty stages | 107 | 0.99 | 490 | 0.194 |

The parts do not add up exactly, and the tick times with real entities vary by 10 to 30% between runs.

- **Real entities** take nearly all of the tick time. At 8,000 × 15: inserters 0.93 ms, electric network 0.37 ms. Belts,
  machines, beacons and pipes do not show up.
- **Previews** cost little by themselves: with 28k previews and 2k real entities, a tick is 0.204 ms. Where there are many
  real entities, removing the previews made those faster.
- **Highlight boxes** take 0.02 ms per tick for 800. Render objects take no update time; drawing them was not measured.
- **The mod's storage** takes about 75 to 90 MB, and 110 to 170 ms of the load. `EntityStorage` is the largest part: 2.5 of the
  4.4 MB in `script.dat`. Per tick it costs about nothing; garbage collection is at most 0.013 ms.
- **The mod's event handlers**: there is one tick handler, in `lib/task.tsx:129`, and it returns at once without a task. All
  scripts together take 0.0006 ms per tick.

#### Disabling entities, and who is watching

| | Tick, ms |
| --- | --- |
| 4,000 × 15, all stages disabled | 0.315 instead of 0.576 |
| 8,000 × 15, all stages disabled | 0.485 instead of 1.602 |
| 2,000 × 15 with power on every stage | 0.258 instead of 0.315; also disabled: 0.201 |

`setAllEntitiesDisabled()` removes the inserters' time, but not that of the electric network. It works on one stage. In a
4,000 × 15 project, disabling only the viewed stage took it from 0.85 to 0.80 ms, about one stage's share.

Which surface the player views makes no difference to update time: 0.85 ms [0.84-0.88] on nauvis and 0.85 ms [0.84-0.87] in
stage 8. This is 4 runs of 600 ticks in the test environment, with the editor controller. Those times are higher than
the benchmark's, as the test mods were also loaded. Headless Factorio draws nothing, so this leaves out rendering.

#### Testing Patterns

No performance tests were found in the repository. The runner and generator above can be used again.

## Code References

Key files, not exhaustive.

- **World updates**: `project/world/WorldPresentation.ts`, `ProjectMutator.ts` (marks, transactions), `EntityStorage.ts`,
  `EntityHighlights.ts`, `WorldTiles.ts`, `wires.ts`, `pole-bridges.ts`, `underground-belts.ts`, `occupied-rails.ts`
- **Whole stages**: `project/stage-operations.ts`, `project/Project.ts`, `project/world/surfaces.ts`, `ProjectSurfaces.ts`
- **Events and stage lookup**: `project/event-handlers/` (`shared-state.ts`, `misc-events.ts`, `blueprint-paste.ts`),
  `ui/player-current-stage.ts`, `entity/registration.ts`
- **World entities**: `entity/save-load.ts`
- **Undo**: `project/undo/` (`mod-items.ts`, `deletion-tags.ts`, `reread-undone.ts`)
- **Blueprints and GUI**: `blueprints/blueprint-creation.ts`, `take-single-blueprint.ts`, `ui/opened-entity.tsx`

## Architecture Documentation

Content changes collect in a transaction, and one flush brings all affected stages up to date. `EntityStorage` links each
project entity and stage to its world object. The way back, from a world entity to the content, is by surface and
position; only vehicles are found by unit number. See ADRs 0002 and 0004.

## Open Questions

- **The user's 1-minute load and low UPS are not explained.** Map load and headless update time were far too small here.
  Not measured: starting the game with sprites and the user's mods, rendering, and projects with power, fluids, trains,
  robots, or items moving.
- Tick time above 8,000 × 15 is unknown, as it does not grow in a straight line.
- `resetStage()` does not leave out a space platform hub, and `destroy()` does remove a hub. What then happens to the
  platform was not tested.
- Whether a real Ctrl+Z behaves the same as `undo()` in the "lost" cases.
