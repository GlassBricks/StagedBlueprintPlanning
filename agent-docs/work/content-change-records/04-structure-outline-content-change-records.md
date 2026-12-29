---
type: structure-outline
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "f69ec671ea79f4c34008ff7046f5f9a44ff6daaa"
---

# Implementation Outline: Content Rules, Undo Records, and One World Flush

## Desired End State

- Undoing a mine restores staged data, wires and id. Settings remnants are gone.
- Undoing a stage move restores the stage diffs it folded or dropped. GUI delete and "exclude from blueprints" can
  be undone.
- `ProjectContent` enforces the content rules and makes the undo records. The world is updated once per transaction.

## Implementation Overview

**Part 1: entity ids and deletion tags replace settings remnants**

- [x] Phase 1: Tests press undo for real ✅
- [x] Phase 2: Force-delete undo uses a record ✅
- [x] Phase 3: Undoing an upgrade works ✅
- [x] Phase 4: Undoing a mine restores staged data ✅
- [x] Phase 5: Settings remnants are gone ✅

**Part 2: content rules and undo records**

- [x] Phase 6: Content enforces its rules ✅
- [x] Phase 7: `content.undo` reverses stage moves ✅
- [x] Phase 8: Tools and GUI use records ✅
- [x] Phase 9: GUI delete and exclude from blueprints are undoable ✅

**Part 3: one world flush**

- [x] Phase 10: `ProjectTransactions` replaces `batch` ✅
- [x] Phase 11: Actions mark instead of write ✅
- [ ] Phase 12: Underground pairs refresh in `onFlush` — **stop for manual checks**

## Rules for Every Commit

Each lettered item under **Commits** is one commit.

| Commit                 | Must pass                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| Every one              | `bun run test`, `bun run lint`, `bun run format:check`                                     |
| Marked **[migration]** | also `bun run test:migration`; the migration is in the same commit as the `storage` change |
| Visible to players     | also an entry in `src/changelog.txt`                                                       |

- Migrations use `$CURRENT_VERSION` and follow `agent-docs/Migrations.md`. The first one of each part adds the
  last release before it to `olderVersions` in `scripts/test-migration.ts`: `2.16.1` for part 1.
- Some commits add code that nothing uses yet. The phase's result then arrives with its last commit.

---

# Part 1: Entity Ids and Deletion Tags

## Phase 1: Tests press undo for real ✅

No behaviour changes. This comes first so that the old undo path is tested through Factorio's stack before it
is replaced.

### Commits

- [x] **1a** Update typed-factorio to 4.10.0, which has `undo()` and `redo()`
- [x] **1b** Add the helper; `src/test/integration/` uses it
- [x] **1c** The other tests use it; remove `_simulateUndo` and `_lastUndoIndex`

### Change Outline

```ts
// src/test/undo-util.ts
/** Fails if nothing was undone. */
export function pressUndo(player: LuaPlayer): void
export function pressRedo(player: LuaPlayer): void
```

```diff
 test: act, _simulateUndo(player)
-  doUndoEntryAtIndex(player.index, _lastUndoIndex)
+  pressUndo -> player.undo_redo_stack.undo() -> on_built_entity -> onUndoReferenceBuilt
```

`undo.test.ts` and `migration.test.ts` pass a ring index. They need the right item on top of the stack instead.
In `undo.test.ts`, undoing twice replaces the explicit `index2`, `index1`.

### Validation

#### Automated Verification

- [x] `bun run test` passes on Factorio 2.1.28 or later
- [x] `bun run test:migration` passes
- [x] `git grep _simulateUndo src` finds nothing

## Phase 2: Force-delete undo uses a record ✅

The smallest use of a record from start to finish. Deletion tags need the same ids, epoch and `DeleteRecord`.

### Commits

- [x] **2a** Entity ids **[migration]**
- [x] **2b** Epoch **[migration]**
- [x] **2c** `deleteEntity` returns a `DeleteRecord`, and force-delete undo passes it to `content.undo` **[migration]**
- [x] **2d** One message when an undo is refused
- [x] **2e** A refused undo is silent after all: remove what 2d added

### Change Outline

TDD: [records](03-tdd-content-patches.md#undo-records-are-plain-data),
[`content.undo`](03-tdd-content-patches.md#contentundo-is-the-only-way-to-reverse-a-change). Only the delete kind
exists for now.

```diff
 src/entity/ProjectEntity.ts
+  export type EntityId = number & { _entityId: never }       // branded, as ProjectId
+  id
 src/entity/undo-record.ts                                    // new: BaseRecord, DeleteRecord, SavedWire
 src/entity/ProjectContent.ts
+  byId, nextEntityId, epoch
   addEntity(entity)                      + next id if it has none, or if its id is in use
   insertStage, mergeStage, discardStage  + epoch += 1
-  deleteEntity(entity): void
+  deleteEntity(entity): DeleteRecord | nil                   // moves the wires out of both ends
+  undo(record: DeleteRecord): boolean
 src/project/actions/
-  readdDeletedEntity(entity)
   undoDeleteEntity data: { actions, entity } -> { actions, record }
```

2c removes `syncIngoingConnections`: undo adds each wire with `addWireConnection`, which also updates the world.

A refused undo is silent. `content.undo` still returns false for it, because `onEntityRestored` (phase 4) needs to know.

| Commit | Migration                                                                                                                                      |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 2a     | Give every entity an id; set `byId` and `nextEntityId`                                                                                         |
| 2b     | Set `epoch`                                                                                                                                    |
| 2c     | Clear every player's `undoEntries`. **Keep `nextUndoEntryIndex`**: if it restarted at 1, a ghost from before the update could run a new record |

**Tests**

- `src/test/entity/ProjectContent.test.ts`: ids; undo restores the entity and its wires; a wire whose other end is
  gone; position taken in the same or another direction; old epoch.
- `connections.test.ts:83-107`: "adding back a deleted entity" goes through `content.undo`.
- `undo-redo.test.ts`: force-delete two wired entities, undo, check the world wires; a group restores what it
  can.
- `migration.test.ts:115` now checks the opposite: undoing an item from before the update does nothing and raises
  no error. The rest of that test needs an entity from another source.

### Validation

#### Automated Verification

- [x] `bun run test`
- [x] `bun run test:migration`

## Phase 3: Undoing an upgrade works ✅

Today settings remnants keep an entity's stage diffs when an upgrade is undone. This replacement must exist
before phase 4 stops making them.

### Commits

- [x] **3a** A held delete goes through by the end of the tick, and matching compares the stage
- [x] **3b** `script_raised_destroy` holds its delete

### Change Outline

TDD: [the held delete](03-tdd-content-patches.md#a-script-destroy-waits-for-a-matching-build-as-a-mine-does).

```diff
 src/project/event-handlers/
   blueprint-paste.ts   setToBeFastReplaced        + schedule a DelayedEvent: clearToBeFastReplaced   3a
   build-events.ts      isFastReplaceable          + same stage                                       3a
   entity-events.ts     script_raised_destroy      luaEntityDeleted -> setToBeFastReplaced            3b
+                       on_undo_applied, on_redo_applied: clearToBeFastReplaced                       3b
   shared-state.ts      luaEntityCreated           + tryFastReplace first                             3b
```

**Tests:** the "Held deletes" row of the [TDD test table](03-tdd-content-patches.md#tests). Two existing tests expect
a script destroy to act at once; they must wait a tick.

### Validation

#### Automated Verification

- [x] `bun run test`

## Phase 4: Undoing a mine restores staged data ✅

The largest phase. Settings remnants protect entities with stage diffs until **4d**, so 4a to 4c lose nothing, and
4d can be reverted alone.

### Commits

- [x] **4a** Encode and decode `DeletedEntityTag` (unused)
- [x] **4b** Tag deletions, by every route (written, not read)
- [x] **4c** Read the tag: id and wires come back
- [x] **4d** Stop making settings remnants: staged data comes back too
- [x] **4e** Ignore a tag at another position; test hand mining and robots outside the editor

### Change Outline

TDD: [how the tag travels](03-tdd-content-patches.md#a-deleted-entitys-staged-data-travels-in-factorios-undo-tag),
[how it is attached](03-tdd-content-patches.md#tags-are-attached-by-matching-the-undo-action).

```diff
 src/project/
+├── undo/deletion-tags.ts     encode, readDeletionTag                              4a
+│                             tagDeletion, attachDeletionTags, untaggedDeletions   4b
 ├── event-handlers/
+│   ├── echo.ts               tryHandleEcho                                        4c
 │   ├── build-events.ts       ToBeFastReplacedEntity + player                      4b
 │   └── entity-events.ts      robot, platform and revive events call tryHandleEcho 4c
 └── actions/ProjectActions.ts
      onEntityDeleted(...): DeleteRecord | nil                                     4b
+     onEntityRestored(...): boolean                                               4c
-     shouldMakeSettingsRemnant, deleteEntityOrCreateSettingsRemnant               4d
```

```text
4b   mine -> onEntityDeleted -> with stage diffs:    remnant, no record, no tag
                             -> without:             record -> tagDeletion
4d   mine -> onEntityDeleted -> record -> tagDeletion
```

- In `on_undo_applied`, `on_redo_applied` and at the end of the tick, the held delete from phase 3 goes through
  **before** tags are attached.
- `maybeDeleteProjectEntity` is also reached from `on_object_destroyed` (`shared-state.ts:165`). Its record is ignored:
  only vehicles arrive that way, and vehicles get no tag.
- `tryHandleEcho` also takes over the check for `bp100_undo-reference`. It keeps calling `onUndoReferenceBuilt`
  until phase 8.

**Temporary, until phase 11:** there is no transaction, and adding an entity builds its world entities at once. So
`onEntityRestored` must adopt first:

```text
replaceWorldOrPreviewEntity(entity, stage, luaEntity)
if not content.undo(record): forget the association; return false
saveWireConnections(...)
```

**Tests:** the rows "Encoding a tag", "Attaching tags", "`tryHandleEcho`", "Restoring from a tag" and "Full cycle" of
the [TDD test table](03-tdd-content-patches.md#tests). In 4d, delete the tests for making remnants. Tests for reviving
one set it up with `content.makeEntitySettingsRemnant` until 5b.

### Validation

#### Automated Verification

- [x] `bun run test`

#### Manual Verification

In the editor, on an entity with stage diffs and a wire to another entity. Check staged data and wires after each
undo.

- [x] Deconstruction planner over an area: undo, redo, undo
- [x] Vanilla cut (Ctrl+X): undo, redo, undo

Now automated in `src/test/integration/deletion-tags.test.ts`:

- [x] Mine by hand, then a normal build elsewhere, then undo twice
- [x] Outside the editor: undo a mine leaves a ghost; reviving it restores staged data (by hand, and with robots)

## Phase 5: Settings remnants are gone ✅

Nothing makes remnants after 4d. Saves may still hold some, so they are migrated before the code goes.

### Commits

- [x] **5a** Delete remnants from existing saves **[migration]**
- [x] **5b** Delete the remnant code

### Change Outline

- **5a:** for each remnant, `content.deleteEntity`, which also destroys its previews and highlights. Read the flag
  through an interface for the old shape, so the migration outlives 5b. Add a `remnant` part to
  `src/test/migration/fixture.ts`: build, change a setting at stage 2, then `player.mine_entity`. A `destroy` from the
  fixture would be ignored, because the mod skips its own events.
- **5b:**

```diff
-src/entity/ProjectContent.ts        makeEntitySettingsRemnant, reviveEntity, 2 observer callbacks
-src/entity/ProjectEntity.ts         isSettingsRemnant
-src/project/WorldPresentation.ts    makeSettingsRemnant, reviveSettingsRemnant, 2 checks
-src/project/EntityHighlights.ts     2 methods, 1 highlight config
-src/project/actions/ProjectActions.ts   tryRevive..., userRevived..., deleteSettingsRemnants parameter, guards
-src/import-export/entity.ts         export filter
-src/ui/opened-entity.tsx            moveToThisStage branch
```

The changelog says that building over a mined entity no longer restores its settings, that undo does, and that
remnants in existing saves are deleted.

### Validation

#### Automated Verification

- [x] `bun run test:migration` covers a save with a remnant
- [x] `bun run check`
- [x] `git grep -i remnant src` finds only `rail-remnants`, the migration, its tests and the changelog

---

# Part 2: Content Rules and Undo Records

## Phase 6: Content enforces its rules ✅

Undoing a stage move relies on the content refusing bad moves and cleaning up staged data.

### Commits

- [x] **6a** Stage checks move into `ProjectContent`
- [x] **6b** `cleanUpStagedData`, used by `addEntity` **[migration]**
- [x] **6c** `setStagedData` replaces the two paste writes
- [x] **6d** Book import writes through the content

### Change Outline

TDD: [rules](03-tdd-content-patches.md#content-methods-enforce-the-rules).

```diff
 src/entity/ProjectContent.ts
-  setEntityFirstStage(entity, stage): void
+  setEntityFirstStage(entity, stage): StageMoveResult        // same for setEntityLastStage         6a
-  setEntityValue(...), replaceEntityStageProperties(...)
+  setStagedData(entity, firstValue, stageDiffs, stageProperties): void                              6c
+src/entity/staged-data-cleanup.ts    cleanUpStagedData(entity)                                      6b
 src/project/actions/ProjectActions.ts
-  checkCanSetFirstStage, checkCanSetLastStage, 2 overlap checks, trySetFirstStage, trySetLastStage  6a
 src/import-export/from-blueprint-book.ts
-  entity._asMut().setLastStage | setUnstagedValue | adjustValueAtStage                              6d
+  content.setEntityLastStage   | setEntityUnstagedValue | adjustEntityValue
```

- 6a moves `StageMoveResult` out of `undo-records.ts`, to `ProjectContent.ts`.
- 6b compares the nil placeholder by identity before `deepCompare`, which treats it as equal to any empty table.
- 6b's migration cleans up every entity's staged data.
- A paste checks and moves both stages before it writes values, as today. Its result does not change.

**Tests:** `src/test/entity/`, on a content with no surfaces: each refusal, one test per cleanup rule, a real empty
table next to the nil placeholder. `from-blueprint-book.test.ts` stays as it is.

### Validation

#### Automated Verification

- [x] `bun run test`
- [x] `bun run test:migration`

## Phase 7: `content.undo` reverses stage moves ✅

Tested on a content alone. Callers ignore the new records until phase 8.

### Commits

- [x] **7a** `FirstStageRecord` and its fold
- [x] **7b** `LastStageRecord` and its dropped diffs

### Change Outline

TDD: [undo rules](03-tdd-content-patches.md#undo-moves-the-stage-back-and-restores-a-fold-only-if-nobody-edited-it),
[records](03-tdd-content-patches.md#undo-records-are-plain-data).

```diff
 src/entity/StagedValue.ts
-  protected moveFirstStageUp(stage): void
+  protected moveFirstStageUp(stage): Fold | nil              // ProjectEntity adds stage properties
-  protected moveLastStageDown(stage): void
+  protected moveLastStageDown(stage): LastStageRecord["dropped"]
 src/entity/ProjectContent.ts
-  setEntityFirstStage(entity, stage): StageMoveResult
+  setEntityFirstStage(entity, stage): LuaMultiReturn<[StageMoveResult, FirstStageRecord?]>
   undo(record)                                               + "first-stage", "last-stage"
```

`undo` uses `batch` to send one notification, until phase 10.

**Tests:** one test per row of the "After raising 2 → 5, then undo" table, dropped diffs, a dropped diff that an edit made
redundant, each refusal, old epoch.

### Validation

#### Automated Verification

- [x] `bun run test`

## Phase 8: Tools and GUI use records ✅

The hand-written undo handlers go away, and undoing a stage move restores its diffs in the game.

### Commits

- [x] **8a** Actions return records; one handler replaces the five **[migration]**
- [x] **8b** `undo.ts` becomes `undo/mod-items.ts`; `UndoHandler` is removed

### Change Outline

TDD: [actions](03-tdd-content-patches.md#actions-pass-the-record-up),
[handlers](03-tdd-content-patches.md#handlers-collect-records-and-hand-them-on).

```diff
 8a
 actions.onX(...): UndoAction | nil                    -> UndoRecord | nil
-undoDeleteEntity, undoManualStageMove, undoSendToStage, undoBringToStage, lastStageChangeUndo
-findCompatibleEntityForUndo, the userX / userXWithUndo pairs
+UndoHandler("records")  { actions, records } -> actions.onGestureUndone(records)
+collectRecords          replaces four loops in selection-tools.ts

 8b
-src/project/actions/undo.ts, undo-records.ts          EntityUpdateResult, WireUpdateResult -> ProjectActions.ts
+src/project/undo/mod-items.ts                         pushModItem, takeModItem
 UndoEntry { handlerName, data }                       -> { project: ProjectId, records }
 echo.ts                                               calls takeModItem, then onGestureUndone
```

- `onGestureUndone` ignores what `content.undo` returns: a refused undo is silent.
- The messages for undoing a stage move go away, with the locale key `entity-moved-back-to-stage`.
- 8a's migration clears `undoEntries`, keeping `nextUndoEntryIndex`. 8b changes the entry shape again and shares
  that migration, so **don't release between 8a and 8b**.
- `TestUndo` in `_test-setup.ts` becomes stub actions that return records. The `/test-undo` command in `test-init.ts`
  goes away.

**Tests:** `undo-redo.test.ts` cases also check restored stage diffs, plus an old epoch.
`src/test/project/undo/mod-items.test.ts` replaces `src/test/project/undo.test.ts`.

### Validation

#### Automated Verification

- [x] `bun run test`
- [x] `bun run test:migration`

## Phase 9: GUI delete and exclude from blueprints are undoable ✅

Small additions on top of phase 8. This ends part 2.

### Commits

- [x] **9a** Delete button in the entity GUI
- [x] **9b** `ExcludeRecord`: the tool and the GUI

### Change Outline

```diff
 src/ui/opened-entity.tsx
-  deleteEntity()                  this.actions.forceDeleteEntity(entity)
+  deleteEntity()                  pushModItem(project, player, [record])                                   9a
-  cancelExcludeFromBlueprints()   content.setEntityExcludedFromBlueprints(...)
+  cancelExcludeFromBlueprints()   pushModItem(project, player, [record])                                   9b
 src/entity/ProjectContent.ts
-  setEntityExcludedFromBlueprints(...): boolean
+  setEntityExcludedFromBlueprints(...): ExcludeRecord | nil                                                9b
 src/project/event-handlers/selection-tools.ts
   exclude tool, both modes        + pushModItem(collectRecords(...))                                       9b
```

**Tests:** `content.undo` for the exclude kind, including an entity no longer in that stage; both GUI buttons and both
tool modes through `pressUndo`.

### Validation

#### Automated Verification

- [x] `bun run check`

---

# Part 3: One World Flush

## Phase 10: `ProjectTransactions` replaces `batch` ✅

Content changes, now including adds and deletes, reach the world in one flush. Actions still write to the world
directly.

### Commits

- [x] **10a** `ProjectTransactions`, tested with a recording `WorldUpdater` (unused)
- [x] **10b** `WorldPresentation.onFlush`; connect it; remove `batch` **[migration]**

### Change Outline

TDD: [`ProjectTransactions`](03-tdd-content-patches.md#projecttransactions-extends-todays-batched-notification),
[reactions](03-tdd-content-patches.md#worldpresentation-handles-each-touched-entity-once-per-flush).

```diff
-ProjectContent ──ContentObserver──► WorldPresentation            batch lives in ProjectContent
+ProjectContent ──ContentObserver──► ProjectTransactions ──onFlush──► WorldPresentation
```

- 10a has `transaction`, `flush` and gathering. Marks come in phase 11, each with its use.
- 10b implements the reactions for deleted, added, last stage, changed and wires.
- 10b connects the objects in `ProjectImpl`'s constructor and `src/test/project/Project-mock.ts`.
- The five `batch` callers and `content.undo` change over: actions open a transaction, and `onGestureUndone` opens one
  around all its records. `content.undo` outside a transaction may notify more than once.
- **Migration:** create each project's `ProjectTransactions`, make it the content's observer, give it to
  `ProjectActions`, and remove `batchDepth`. Register it before 5a's migration, whose `deleteEntity` notifies the
  stored observer.

**Tests:** `MutableProjectContent-mutations.test.ts:391-525` moves to `src/test/project/ProjectTransactions.test.ts`,
with nesting, `flush` inside a transaction, a write raised during a flush, and an error inside `fn`. `onFlush`: one test
per reaction.

### Validation

#### Automated Verification

- [x] `bun run test`
- [x] `bun run test:migration`

## Phase 11: Actions mark instead of write ✅

Each commit replaces one kind of direct world write, so a regression points at one kind.

### Commits

- [x] **11a** `adopt`, with `flush()` where an entity is added
- [x] **11b** `markDirty`
- [x] **11c** `markForRebuild` and `markMissing`
- [x] **11d** Selection tools open one transaction per selection

### Change Outline

TDD: [every call site and what it becomes](03-tdd-content-patches.md#each-direct-world-write-in-projectactions-becomes-a-mark-or-nothing).

```diff
 addNewEntity, onEntityRestored
-  replaceWorldOrPreviewEntity(entity, stage, luaEntity)
-  content.addEntity(entity)
-  saveWireConnections(...)
+  transaction:
+    content.addEntity(entity)                  -- onEntityRestored: if not content.undo(record), return false
+    adopt(entity, stage, luaEntity)
+    flush()                                    -- saveWireConnections reads the later stages' world entities
+    saveWireConnections(...)
```

- 11a removes the temporary order in `onEntityRestored` from phase 4, with `WorldPresenter.forgetWorldEntity`.
- 11b: a dirty underground belt whose world type is wrong is flipped first, as `resetUnderground` does today. The
  pair and neighbour refreshes stay direct until phase 12.
- 11c: a stage has one mark, and rebuild > missing > dirty.
- 11d: `collectRecords` runs inside the transaction. The filtered stage-move tool spans events, so it opens one
  per event.

**Tests:** an adopted `LuaEntity` is updated in place; a missing one is not rebuilt; mark strength; force-deleting a
selection flushes once. The existing integration tests cover the rest.

### Validation

#### Automated Verification

- [x] `bun run test`

## Phase 12: Underground pairs refresh in `onFlush`

The last direct entity writes go away.

### Commits

- [ ] **12a** `onFlush` refreshes an underground belt's pair and world neighbour; remove unused `WorldPresenter`
      methods

### Change Outline

```diff
 src/project/actions/underground-belt-actions.ts
-  updatePair, refreshEntity on the pair or neighbour       (UG:58, 132, 134, 155, 181)
-  getWorldEntity after a write                             (UG:150, 153)
 src/project/WorldPresentation.ts
   onFlush: for each touched underground
+    refresh its pair in the content
+    refresh its world neighbour, if that is another entity
 WorldPresenter
-  replaceWorldOrPreviewEntity, refreshEntity, refreshAllEntities, rebuildEntity, rebuildAllEntitiesTogether,
-  deleteEntityAtStage, resetUnderground                    where only WorldPresentation still uses them
```

Rotating reads the world neighbour between two writes, so its `flush()` stays.

**Tests:** `src/test/integration/underground-belt.test.ts` passes unchanged. `onFlush`: a pair, and a world neighbour that
is not the pair.

### Validation

#### Automated Verification

- [ ] `bun run check`
- [ ] No action writes to world entities directly, except tiles and whole-stage operations

#### Manual Verification

In a real project, watch the world after each action.

- [ ] Drag belts and undergrounds; rotate and upgrade underground pairs, at the first stage and later ones
- [ ] Use each selection tool on a large area, then undo
- [ ] Paste a blueprint over existing entities; build over a preview; mine at a later stage
- [ ] Place, move and reset a train

## Open Questions

None.
