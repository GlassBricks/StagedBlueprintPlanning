---
type: design-tdd
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "4c18635b4deb2d38c29cf97cc45d5741f1f46c27"
---

# Technical Design: Content Rules, Undo Records, and One World Flush

Status: System Design and Program Design are approved.

This replaces the patch-based design. What was dropped, and when to look at it again, is in
[`ideas-if-everything-becomes-undoable.md`](ideas-if-everything-becomes-undoable.md).

Facts come from `02-research-content-and-undo.md`, cited as "finding N". Terms are in
`agent-docs/glossary.md` and `glossary.md` beside this file.

Three parts, built in this order. Each can ship alone, and part 3 can be postponed.

1. **Entity ids and deletion tags replace settings remnants.** A settings remnant is what the mod keeps today
   when an entity with stage diffs is deleted. In its place, a delete stores the entity's staged data in a tag
   on Factorio's own undo action. This part also adds what tags need: delete records, `content.undo` for them,
   and the epoch.
2. **Content methods enforce the content rules, and the undoable ones return an undo record.** The
   hand-written undo handlers go away.
3. **The world is updated once per transaction.** Content changes and marks gather, and one flush applies
   them.

## System Design

### Undo travels in return values; world updates travel through the transaction

```text
event handlers, UI
  │    │   record = actions.onX(...)
  │    └──────────────► undo items            record -> Factorio undo item, and back       [new]
  ▼
ProjectActions                                gesture rules, notifications                 [changed]
  │                      │
  │ writes               │ adopt · markDirty · markMissing · transaction · flush
  ▼                      ▼
ProjectContent ──observer──► ProjectTransactions ──one onFlush──► WorldPresentation
  [changed]                    [new]                                [changed]
  today's methods + rules      gathers changes per entity
```

| Module | Its job | Does not know |
| ------ | ------- | ------------- |
| `ProjectContent` | Entities, wires, content rules, making and applying undo records | the world, players, Factorio's undo stack |
| `ProjectActions` | One action per event: finds the entity, applies gesture rules, notifies | ghosts, undo tags, undo items |
| `ProjectTransactions` | When the world is updated, and with what | content rules, undo |
| Undo items: `mod-items.ts`, `deletion-tags.ts` | How a record becomes a Factorio undo item and comes back | how to undo a record |
| `WorldPresentation` | World entities, wires and highlights | why something changed |

### Entity data is mutable, and only the content module writes to it

- All entity data is plain and changed in place.
- An entity can be written freely while it is being created. Once it is in the content, only `ProjectContent`
  writes to it.
- One file breaks this today: `src/import-export/from-blueprint-book.ts` updates existing entities
  directly (`:93`, `:106`, `:123`). It goes through the content instead.
- `isNewRollingStock` is event-handler state that happens to sit on the entity, and stays as it is.

### Content methods enforce the rules

| Write | Can it refuse? | What it does |
| ----- | -------------- | ------------ |
| Move the first or last stage | **Yes**: past the other end, overlaps another entity, or persistent entity | folds or drops the diffs outside the new range, as today |
| Put back a deleted entity | **Yes**: something has taken its position, including the same kind of entity facing another way, as when building | today nothing checks this |
| Add an entity by build, paste or import | No | staged data from a paste or import is cleaned up. Overlapping entities in an import are kept, as today |
| Paste staged data onto an existing entity | Only its stage moves, as today | the new values are cleaned up |
| Any other edit | No | keeps diffs minimal, as today |

**Cleanup** makes staged data valid without changing any value the player sees:

```text
diff at or below firstStage          fold it into the first value       -- getValueAtStage applies it today
diff above lastStage                 remove it
diff entry equal to the value below  remove it
stage property outside the range     remove it
```

### An undoable write returns an undo record

Mod undo covers what it covers today (first-stage moves, last-stage changes and force delete), plus the delete
button in the entity GUI and "exclude from blueprints" (tool and GUI). One action produces at most one record.

```ts
type UndoRecord = FirstStageRecord | LastStageRecord | DeleteRecord | ExcludeRecord
```

| Record | Holds | Copies |
| ------ | ----- | ------ |
| First-stage move | entity id, old and new stage, the **fold** | the old values of the first-value properties the fold overwrote |
| Last-stage change | entity id, old and new stage, the dropped diffs | none: the tables move from the entity to the record |
| Delete | the entity object, and its wires as `[own connector, other id, other connector]` | the wire list |
| Exclude from blueprints | entity id, stage, whether it was excluded | none |

Every record also holds the content's **epoch** when it was made.

```text
raise first stage 2 -> 5, recipe "gear" from stage 2 and "pipe" from stage 3

entity   firstStage 5, firstValue.recipe "pipe", no diffs
record   { kind: "first-stage", entity: 7, oldStage: 2, newStage: 5,
           fold: { firstValue: { recipe: "gear" }, stageDiffs: { [3]: { recipe: "pipe" } } } }
```

Only tools and GUI stage changes keep the record. Paste also moves stages; its action ignores the record,
because Factorio owns that undo item.

### Undo moves the stage back, and restores a fold only if nobody edited it

```text
undo first-stage move:
  entity is gone                                  -> refuse
  moving to oldStage breaks a rule                -> refuse
  move to oldStage
  if firstStage was still newStage, and no folded property was edited in the first value:
    put the whole fold back

undo last-stage change:                           -- same refusals
  set lastStage to oldLastStage
  if lastStage was still newLastStage: put the dropped diffs back, then clean up

undo exclude from blueprints:
  entity is gone, or not in that stage            -> refuse
  set it back to wasExcluded

undo delete:
  position taken                                  -> refuse
  put the entity back with its id, then each wire whose other end exists
```

| After raising 2 → 5, then undo | Result |
| ------------------------------ | ------ |
| Nothing edited | exact |
| `recipe` edited at stage 5 | back to stage 2; the edit applies from stage 2; the fold is lost |
| Only `bar` edited at stage 5 | back to stage 2; `recipe` restored; the new `bar` applies from stage 2, as when moving by hand |
| First stage moved again by a paste | back to stage 2, as today; the fold is lost |

- The fold is restored whole or not at all.
- An entity already at the stage undo wants is not a refusal.
- Dropped `lastStage` diffs need no edit check: the stages they belong to did not exist, so nothing could
  edit them. They do need cleanup: an edit in a lower stage may have made one redundant.
- A gesture over many entities is undone in reverse order. One refusal does not stop the rest.
- The **epoch** is a number on the content that stage insert, merge and discard advance. The content refuses a
  record from an older epoch.
- **Messages:** if anything was refused, or the epoch is old, the player gets one message per undo: "Could not
  fully undo: the project has changed". Otherwise undo is silent, including when a fold is lost.

### The handler decides who owns the undo item

The record cannot say: a force delete and a mine return the same kind.

| Gesture | Owner | The handler calls | On undo |
| ------- | ----- | ----------------- | ------- |
| Mod tool, GUI stage change or delete, force-delete tool or key | mod | `pushModItem(records)`: a hidden ghost, and a ring entry with the records | `onGestureUndone` |
| Build over a preview | both: Factorio has the build, the mod has the stage move | `pushModItem`, after the event, as today | both |
| Mine, deconstruct; undo of a build; redo of a mine | Factorio | `tagDeletion(record)`: a `bp100Deleted` tag on its `removed-entity` action | `onEntityRestored` |
| Everything else | Factorio | nothing | the echo runs through the normal handlers, as today |

Every build handler first checks for an echo that carries mod data:

```text
tryHandleEcho(luaEntity, tags, player):
  a mod item's ghost   -> actions.onGestureUndone(records, player)
  a bp100Deleted tag   -> actions.onEntityRestored(luaEntity, stage, record)
  otherwise            -> false: an ordinary build
```

### A deleted entity's staged data travels in Factorio's undo tag

`removed-entity` is the one action whose tags Factorio passes to `on_built_entity` when it is undone
(finding 6).

```mermaid
sequenceDiagram
    participant F as Factorio
    participant H as event handlers
    participant A as ProjectActions
    participant U as deletion-tags
    F->>H: on_player_mined_entity
    H->>A: onEntityDeleted
    A-->>H: delete record
    H->>U: tagDeletion(project, player, record)
    Note over U: encode the tag, hold it in storage
    F->>F: push [removed-entity]
    F->>U: end of tick
    U->>F: find the action, set_undo_tag("bp100Deleted", tag)
    Note over F: later, the player presses undo
    F->>H: on_built_entity { entity, tags }
    H->>U: readDeletionTag(entity, tags)
    H->>A: onEntityRestored(entity, stage, record)
```

- A tag is written for every entity a Factorio-owned gesture deletes, with or without stage diffs. The entity
  comes back with its old id, so older undo records still find it. If that id is in use, it gets a new one.
- Vehicles and trains are the exception and get no tag. The undo action has the position where the vehicle was
  mined, but the content has the position where it was built (finding 15). Undoing the mine works as it does
  today.
- A mine at a later stage deletes nothing, so it returns no record and gets no tag.

The undo item does not exist yet when the mine handler runs (finding 4), so `deletion-tags.ts` attaches the tag
in a later event:

| Delete arrives through | Player known from | Attach during | To |
| ---------------------- | ----------------- | ------------- | -- |
| `on_player_mined_entity` | the event | end of tick | undo stack |
| Deconstruction planner or vanilla cut in the editor: `script_raised_destroy`, no player | whichever connected player has a matching action | end of tick | undo stack |
| Undo of a build: `script_raised_destroy`, no player | `on_undo_applied` | that event | **redo** stack, top item |
| Redo of a mine: `script_raised_destroy`, no player | `on_redo_applied` | that event | undo stack, top item |
| Robot, space platform, another mod | whichever connected player has a matching action | end of tick | usually no action matches, and staged data is lost |

- Matching uses action type, surface, position, direction and entity name, not action indexes (finding 6). Two
  crossing rails differ only in direction (finding 15).
- Undoing an upgrade by building over writes no tag, because it deletes nothing: see
  [the held delete](#a-script-destroy-waits-for-a-matching-build-as-a-mine-does).
- `onEntityRestored` returns false when the tag's epoch is old, the position is taken, or the stage is not the
  entity's first. The build is then an ordinary build, with no message.
- Outside the editor, undoing a delete leaves a tagged ghost, ignored until something revives it.
  `on_robot_built_entity`, `on_space_platform_built_entity` and `script_raised_revive` carry `tags` too, so
  they call `tryHandleEcho` as well.
- `bp100Deleted` is separate from the paste tag `bp100`.

### A transaction gathers changes, and the world is flushed when it ends

A **transaction** groups writes that reach the world together. It returns nothing and rolls nothing back.

| Rule | Why |
| ---- | --- |
| A transaction inside another joins it; only the outermost end flushes | A tool handler can open one for the whole selection, and an action opens one where a sequence must reach the world together |
| A write or mark outside any transaction flushes at once | No caller can leave the world behind the content |
| A write raised during a flush starts a new transaction | `WorldPresentation` destroys entities while it updates, which can raise events into the handlers |
| A transaction never spans events | The player sees the world between events, and nothing is pending when the game saves |

`ProjectTransactions` is the content's observer. It extends today's `batch`, which defers changes but not
adds, deletes or direct world calls (finding 2).

`flush()` inside a transaction is temporary, for the two places that read the world between two writes:
adding an entity, which reads the wires Factorio connected by itself, and rotating an underground belt, which
reads its world neighbour.

### `ProjectActions` tells the world only what the event knew

If `WorldPresentation` can work it out from the content change, `ProjectActions` says nothing.

| What the event knew | Call | Takes effect |
| ------------------- | ---- | ------------ |
| This `LuaEntity` is the world entity of (entity, stage) | `adopt` | now, and it is marked dirty if the association changed |
| The world may not match the content: a refused rotate, move or upgrade, stripped item requests, the fix tool | `markDirty` | at the flush: the stage is refreshed |
| The world entity must be made again: mined at a later stage, a refused build over a preview, a train reset | `markForRebuild` | at the flush: destroyed, then built |
| The world entity is gone and stays gone: it died, or its surface was cleared | `markMissing` | at the flush: shown as a preview |

A refresh can't replace `markForRebuild`. In the handler of a mine at a later stage the old `LuaEntity` still
exists, so a refresh would update it just before Factorio removes it. And a refresh never moves a vehicle
(finding 15).

Tiles and whole-stage operations (rebuild, disable, enable) keep their direct calls.

### `WorldPresentation` handles each touched entity once per flush

| Gathered for an entity | Reaction |
| ---------------------- | -------- |
| No longer in the content | destroy its world objects |
| Added | build stages 1 to last. A stage with an adopted `LuaEntity` is updated, not built |
| Last stage changed | create or destroy the stages in between |
| Changed from stage `s` | update from `s` |
| Wires changed | update its wires |
| Dirty | refresh that stage, unless a row above covers it |
| For rebuild | destroy that stage's world entity, then refresh |
| Missing | show a preview; do not rebuild |
| It is an underground belt | refresh its pair. If its world neighbour is not its pair in the content, refresh that neighbour too |

### What the player can notice

| Case | Today | New |
| ---- | ----- | --- |
| Mine an entity, then build it again by hand | staged data comes back | **it does not; only undo restores it** |
| Undo a stage move that folded or dropped diffs | diffs lost | diffs restored |
| Undo a force delete when the position is taken | two entities in one place | refused, with a message |
| Undo a mod gesture after a stage was inserted or deleted | runs with old stage numbers | refused, with a message |
| Undo a stage move of an entity mined and built again by hand | finds a similar entity | refused (new id). After undoing the mine, it works |
| Undo an upgrade by building over, on an entity with stage diffs | nothing seems to happen | the upgrade is undone, stage diffs kept |
| Undo a stage move | "moved back to stage N", `>>` or `<<` | silent |
| Delete button in the entity GUI; exclude from blueprints | no undo | undoable |
| Settings remnants in existing saves | kept | deleted by the migration |

## Program Design

### Records go up from the content and come back down through one method

```text
event handlers, GUI
  tryHandleEcho ─────────► actions.onGestureUndone(records) | onEntityRestored(luaEntity, stage, record)
  records = actions.onX() ─► pushModItem(records)               undo/mod-items.ts      ghost + ring
  record = onEntityDeleted() ► tagDeletion(record)              undo/deletion-tags.ts  bp100Deleted
ProjectActions
  content.setEntityFirstStage, setEntityLastStage,
          setEntityExcludedFromBlueprints, deleteEntity         return a record
  content.undo(record)                                          false if refused
  transactions.adopt, markDirty, markForRebuild, markMissing    (part 3)
ProjectContent ──observer──► ProjectTransactions ──onFlush──► WorldPresentation
```

### File layout

```diff
 src/entity/
 ├── ProjectContent.ts           + ids, epoch, rules, undo(record)
+├── undo-record.ts              UndoRecord types
+├── staged-data-cleanup.ts      cleanUpStagedData(entity)
 ├── ProjectEntity.ts            + id; stage moves hand back what they fold or drop
 └── StagedValue.ts              same
 src/project/
+├── ProjectTransactions.ts      ContentObserver; gathers, flushes          (part 3)
 ├── WorldPresentation.ts        implements WorldUpdater                     (part 3)
+├── undo/
+│   ├── mod-items.ts            pushModItem, takeModItem: the ghost and ring from actions/undo.ts
+│   └── deletion-tags.ts        tagDeletion, attachDeletionTags, readDeletionTag
 ├── event-handlers/
+│   └── echo.ts                 tryHandleEcho
 └── actions/
-    ├── undo.ts                 moves to undo/mod-items.ts
-    └── undo-records.ts         handlers removed; result enums move to the modules that return them
```

`undo/` imports neither `ProjectActions` nor content methods. `ProjectActions` imports nothing from `undo/`. The
two files in `undo/` share nothing; `tryHandleEcho` asks each in turn.

### Undo records are plain data

```ts
// src/entity/undo-record.ts
interface BaseRecord {
  /** Stamped by the content, and checked by `undo`. */
  readonly epoch: number
}
export interface FirstStageRecord extends BaseRecord {
  readonly kind: "first-stage"
  readonly entity: EntityId
  readonly oldStage: StageNumber
  readonly newStage: StageNumber
  readonly fold?: Fold
}
export interface Fold {
  /** Old values of the first-value properties the fold overwrote. */
  readonly firstValue: StageDiff<Entity>
  /** The diffs taken out of the entity. */
  readonly stageDiffs: StageDiffs
  readonly stageProperties?: StagePropertiesData
}
export interface LastStageRecord extends BaseRecord {
  readonly kind: "last-stage"
  readonly entity: EntityId
  readonly oldLastStage: StageNumber | nil
  readonly newLastStage: StageNumber | nil
  readonly dropped?: { readonly stageDiffs?: StageDiffs; readonly stageProperties?: StagePropertiesData }
}
export interface DeleteRecord extends BaseRecord {
  readonly kind: "delete"
  readonly entity: ProjectEntity
  readonly wires: readonly SavedWire[]
}
export interface ExcludeRecord extends BaseRecord {
  readonly kind: "exclude"
  readonly entity: EntityId
  readonly stage: StageNumber
  readonly wasExcluded: boolean
}
export type SavedWire = readonly [
  thisConnector: defines.wire_connector_id,
  otherId: EntityId,
  otherConnector: defines.wire_connector_id,
]
```

"Was a folded property edited?" needs no extra data. The value the fold left is the last entry for that
property in `fold.stageDiffs`:

```text
foldStillApplies(entity, fold):
  for each property in fold.firstValue:
    left = the value of property in the highest stage of fold.stageDiffs that has it
    if entity.firstValue[property] != left: return false      -- deepCompare; the nil placeholder means absent
  return true
```

`deepCompare` treats the nil placeholder `{}` as equal to any empty table (finding 14), so this check and the
cleanup must compare the placeholder by identity first.

### `content.undo` is the only way to reverse a change

```ts
// src/entity/ProjectContent.ts, MutableProjectContent
setEntityFirstStage(entity: ProjectEntity, stage: StageNumber): LuaMultiReturn<[StageMoveResult, FirstStageRecord?]>
setEntityLastStage(entity: ProjectEntity, stage: StageNumber | nil): LuaMultiReturn<[StageMoveResult, LastStageRecord?]>
/** Nil if nothing changed. */
setEntityExcludedFromBlueprints(entity: ProjectEntity, stage: StageNumber, excluded: boolean): ExcludeRecord | nil
deleteEntity(entity: ProjectEntity): DeleteRecord | nil
/** False if refused. */
undo(record: UndoRecord): boolean
/** Paste. Cleans up the staged data. */
setStagedData(
  entity: ProjectEntity,
  firstValue: Entity,
  stageDiffs: StageDiffs | nil,
  stageProperties: StagePropertiesData | nil,
): void
```

- Ids and the epoch stay behind this interface. Only `undo` looks up an id or compares an epoch.
- `setStagedData` replaces `setEntityValue` and `replaceEntityStageProperties`. As two calls, cleanup would run
  before the new stage properties arrive.
- `StageMoveResult` keeps its values, so `notifyIfMoveError` and its messages stay as they are.
- `checkCanSetFirstStage`, `checkCanSetLastStage` and the two overlap checks move here from
  `src/project/actions/ProjectActions.ts:545-582`.
- `deleteEntity` saves the wires and clears them from both ends. Undoing it adds them with `addWireConnection`,
  so the world wires update too, which re-adding does not do today (finding 3). `syncIngoingConnections` is then
  not needed.
- `addEntity` cleans up staged data. It gives the entity the next id if it has none, or if its id is in use.
  `ProjectContent` keeps `byId` beside its `entities` set.

```text
undo delete refuses if some entity at the position
  is compatible with it                       -- in any direction, unless allowOverlapDifferentDirection has its type
  and its stage range overlaps the entity's
```

### Actions pass the record up

Actions that return `UndoAction | nil` today return `UndoRecord | nil`. `onEntityDeleted` returns
`DeleteRecord | nil`. The `userX` / `userXWithUndo` pairs become one method each.

The buttons in `src/ui/opened-entity.tsx` call `pushModItem` themselves: move to this stage, remove last stage,
delete, and cancel exclude from blueprints.

```diff
 onSendToStageUsed(entity, fromStage, toStage, onlyIfMatchesFirstStage, byPlayer)
-  if (this.userSendEntityToStage(projectEntity, fromStage, toStage, byPlayer))
-    return undoSendToStage.createAction(byPlayer, { actions: this, entity: projectEntity, oldStage: fromStage })
+  return this.userSendEntityToStage(projectEntity, fromStage, toStage, byPlayer)
```

```ts
onGestureUndone(records: readonly UndoRecord[], byPlayer: PlayerIndex): void
/** False if the build should be handled as an ordinary one. */
onEntityRestored(luaEntity: LuaEntity, stage: StageNumber, record: DeleteRecord): boolean
```

```text
onGestureUndone(records, player):
  if not valid: return
  transaction:
    for record in records, last to first: refused ||= not content.undo(record)
  if refused: notify once

onEntityRestored(luaEntity, stage, record):
  entity = record.entity                       -- decoded from the tag, not yet in the content
  if entity.firstStage != stage: return false
  fixNewUndergroundBelt(...)                   -- as addNewEntity
  transaction:
    if not content.undo(record): return false
    adopt(entity, stage, luaEntity);  flush();  saveWireConnections(...)     -- as addNewEntity
  return true
```

Before part 3 there is no transaction, and adding an entity builds its world entities at once. Until then
`onEntityRestored` adopts the `LuaEntity` first, and forgets the association if `undo` refuses.

### Handlers collect records and hand them on

```ts
// src/project/undo/mod-items.ts
/** Does nothing if there are no records. */
export function pushModItem(
  project: Project,
  player: PlayerIndex,
  records: readonly UndoRecord[],
  afterEvent?: boolean,
): void
/** Destroys the ghost and removes its entry from the ring. */
export function takeModItem(player: PlayerIndex, ghost: LuaEntity): UndoEntry | nil

// src/project/undo/deletion-tags.ts
export function tagDeletion(project: Project, player: PlayerIndex | nil, record: DeleteRecord | nil): void
export function attachDeletionTags(player: PlayerIndex, stack: "undo" | "redo"): void
/** Makes the entity from the tag, at the LuaEntity's position and direction. */
export function readDeletionTag(
  luaEntity: LuaEntity,
  tags: Tags | nil,
): { project: ProjectId; record: DeleteRecord } | nil
```

```diff
 // src/project/event-handlers/selection-tools.ts
-  const undoActions: UndoAction[] = []
-  for (const entity of event.entities) {
-    const undoAction = actions.onEntityForceDeleteUsed(entity, stageNumber, event.player_index)
-    if (undoAction) undoActions.push(undoAction)
-  }
-  registerGroupUndoAction(undoActions)
+  pushModItem(
+    stage.project,
+    event.player_index,
+    collectRecords(event.entities, (e) => actions.onEntityForceDeleteUsed(e, stageNumber, event.player_index)),
+  )
```

- `collectRecords` replaces the same loop in four handlers of `selection-tools.ts`, and the exclude tool uses it
  too. From part 3 the handler
  also opens a transaction around it.
- The filtered stage-move tool spans events. It keeps collecting in `EventHandlerState`, as
  `accumulatedUndoActions` does today.
- The three callers of `onEntityDeleted` (`build-events.ts:163`, `blueprint-paste.ts:53`, `shared-state.ts:90`)
  pass its result to `tagDeletion`.
- `toBeFastReplaced` gains the player index, because clearing it can turn into a delete.

The ring entry changes shape:

```diff
-interface UndoEntry { handlerName: string; data: unknown }
+interface UndoEntry { project: ProjectId; records: readonly UndoRecord[] }
```

### Tags are attached by matching the undo action

```ts
// src/project/undo/deletion-tags.ts
interface DeletedEntityTag {
  readonly version: 1
  readonly project: ProjectId
  readonly epoch: number
  readonly id: EntityId
  readonly info: StageInfoExport // always with firstValue
  readonly wires: readonly SavedWire[]
}
// in storage
untaggedDeletions?: {
  surface: SurfaceIndex
  position: Position
  direction: defines.direction
  name: string
  player: PlayerIndex | nil
  tag: DeletedEntityTag
}[]
```

```text
tagDeletion(project, player, record):
  if record == nil or record.entity is movable: return
  tag = { version, project, epoch, id, info: the entity in export form, wires: record.wires }
  append { surface of its first stage, position, direction, firstValue.name, player, tag } to untaggedDeletions
  if it was empty: schedule endOfTick

attach(player, stack, deletions, depth):
  wanted = deletions keyed by "surface:x:y:direction:name"
  -- an action has no direction when it is north
  for each of the top `depth` items, newest first:
    for each removed-entity action that is valid and has no bp100Deleted tag:
      if its key is in wanted: set the tag; remove the key
    stop when wanted is empty

on_undo_applied:  attach(player, redo, all, depth 1)
on_redo_applied:  attach(player, undo, all, depth 1)
endOfTick:        for each connected player: attach(player, undo, theirs and those with no player, depth 5)
                  clear untaggedDeletions
```

- The export form is what `serializeEntity` in `src/import-export/entity.ts` writes, and it is already
  tag-safe.
- `untaggedDeletions` is in `storage`, so a save before the delayed event loses nothing.
- Planner and cut are both handled at the end of the tick, because cut never raises
  `on_player_deconstructed_area`. Their deletions have no player, so matching finds whose stack has the action.
- The depth of 5 covers other items pushed before the delayed event runs, which can be in the next tick.
- When two wired entities are deleted together, the first one deleted holds their wire. Undo restores that one
  last, when the other end exists again.

### A script destroy waits for a matching build, as a mine does

Undoing an upgrade destroys the new entity and builds the old one. Settings remnants keep the stage diffs today.
Instead, `script_raised_destroy` holds its delete with `setToBeFastReplaced`, which only `on_player_mined_entity`
uses today. A matching build is then an ordinary update of the same entity (finding 15).

```text
undo of "fast-inserter over inserter"
  script_raised_destroy(fast-inserter)   setToBeFastReplaced
  on_built_entity(inserter)              tryFastReplace matches: onEntityPossiblyUpdated
  on_undo_applied                        nothing left to delete
```

| The held delete goes through on | |
| ------------------------------- | - |
| the next held delete, `on_pre_build`, or a build that does not match | as today |
| `on_undo_applied`, `on_redo_applied` | new; before tags are attached |
| end of tick | new; before tags are attached |

- `luaEntityCreated` calls `tryFastReplace` too. Otherwise another mod's upgrade by script would match the entity
  still waiting to be deleted, and the late delete would remove it.
- `isFastReplaceable` also compares the stage, because one undo can span stages.
- An entity that another mod destroys by script leaves the project at the end of that tick or during the next one, not at
  once. The held delete is in `storage`.

### `ProjectTransactions` extends today's batched notification

```ts
// src/project/ProjectTransactions.ts
export class ProjectTransactions implements ContentObserver {
  constructor(world: WorldUpdater)
  transaction(fn: () => void): void
  flush(): void
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): void
  /** Without a stage: every stage. */
  markDirty(entity: ProjectEntity, stage?: StageNumber): void
  markForRebuild(entity: ProjectEntity, stage: StageNumber): void
  markMissing(entity: ProjectEntity, stage: StageNumber): void
}
export interface PendingUpdate {
  added?: true
  minChangedStage?: StageNumber
  lastStageChanged?: true
  oldLastStage?: StageNumber
  wiresChanged?: true
  marks?: LuaMap<StageNumber, "dirty" | "missing" | "rebuild">
}
export interface WorldUpdater {
  /** Records the association now. Returns whether it changed. */
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): boolean
  onFlush(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): void
  onStageDiscarded(...): void // passed straight through
}
```

```text
flush():
  taken = pending;  pending = empty        -- first: the flush can raise events that write
  if taken is not empty: world.onFlush(taken)
```

- A stage has one mark. A stronger one replaces a weaker one: rebuild > missing > dirty.
- `markDirty` without a stage sets `minChangedStage` to 1.
- A deleted entity stays in `pending`, and `onFlush` checks `content.hasEntity`. This also covers an entity
  added and deleted in one transaction, or deleted and put back.
- The transaction depth is restored if `fn` raises, as `batch` does today.
- `onFlush` destroys first, then updates entities, then wires, then highlights, as
  `rebuildAllEntitiesTogether` does for a train today.
- `worldUpdatesBlocked` makes `onFlush` skip what the observer callbacks skip today.
- `batch` and its bookkeeping leave `ProjectContent`; its five callers use `transaction`.

### Each direct world write in `ProjectActions` becomes a mark, or nothing

PA is `src/project/actions/ProjectActions.ts`, and UG is `src/project/actions/underground-belt-actions.ts`.

| Today | Sites | Becomes |
| ----- | ----- | ------- |
| `replaceWorldOrPreviewEntity` | PA:90, 150, 259, 284, 808 | `adopt` |
| `refreshEntity`, `refreshAllEntities`, `resetUnderground`, `forceFlipUnderground`, where the content did not change | PA:95, 355, 375, 491, 498, 657, 844; UG:41, 45, 50, 86, 129-130 | `markDirty` |
| `rebuildEntity`, `rebuildAllEntitiesTogether` | PA:105, 175, 664, 666, 809 | `markForRebuild` |
| `refreshEntity` on an underground's pair or world neighbour | PA:431; UG:58, 132, 134, 155, 181 | nothing: `onFlush` does it |
| `deleteEntityAtStage` | PA:513, 822 | `markMissing` |
| `updateTiles`, `rebuildStage` | `tile-actions.ts`, PA:974 | unchanged |

- PA:844 goes away with settings remnants in part 1.
- A paste whose stage move is refused adopts at PA:259 and never refreshes today. `adopt` fixes that when the
  association changed. When it did not, the action calls `markDirty`.
- The reads after a write at PA:153 and PA:421 need the `flush()` described in System Design. Those at UG:150
  and 153 move into `onFlush`.

### Migrations

See `agent-docs/Migrations.md`.

| Part | Change |
| ---- | ------ |
| 1 | Delete settings remnants and their world objects. Give every entity an id; set `byId`, `nextEntityId` and `epoch`. Clear `undoEntries`, which may hold remnants |
| 2 | Clean up every entity's staged data. Clear `undoEntries`, whose shape changes. Old ghosts find no entry and are ignored, as today |
| 3 | Create each project's `ProjectTransactions`, make it the content's observer, give it to `ProjectActions`. Remove `batchDepth` |

### Tests

| What can be wrong | Test |
| ----------------- | ---- |
| Stage moves, refusals, cleanup | on a content, no surfaces: content before, call, content after and the result |
| `content.undo` | do, then undo, restores the content; one test per row of the undo table, plus dropped diffs, a dropped diff made redundant by an edit, exclude from blueprints, wires, a missing other end, a position taken by the same kind of entity in the same or another direction, an old epoch |
| Encoding a tag | encode a delete record, decode it, get the same entity and wires |
| Attaching tags | one test per row of the attach table: act, then read the tag from the stack. Also two crossing rails, and a vehicle, which gets none. The planner row uses `surface.deconstruct_area{player}` |
| `tryHandleEcho` | with a stub `ProjectActions`: each echo reaches its action; a tag for another project is an ordinary build |
| Restoring from a tag | mine, `undo()`; check staged data, id and wires. For each ordinary-build case, overwrite the tag with `set_undo_tag` before `undo()` |
| Held deletes | upgrade, rotated belt and underground pair: undo, redo, undo keeps the entity and its stage diffs; undo of a plain build deletes; a script destroy with no build deletes by the next tick; a script destroy and upgrade in one tick updates. Two existing tests that expect a script destroy to act at once must wait |
| Full cycle | mine, undo, redo, undo; and build, undo, redo. Staged data and id survive each time |
| Mod undo end to end | today's `undo-redo.test.ts` cases through `undo()`, plus an old epoch and the single message |
| `ProjectTransactions` | with a recording `WorldUpdater`: nesting, a write outside a transaction, `flush` inside one, a write raised during a flush |
| `onFlush` | each row of the reaction table; an adopted `LuaEntity` is updated in place; a missing one is not rebuilt |
| Planner drags, vanilla cut | by hand before release; no script stand-in (finding 9) |

Tests press undo for real with `player.undo_redo_stack.undo()` and `redo()`, new in Factorio 2.1.28 (finding 9).

- A test helper declares both methods until typed-factorio has them, and asserts what they return. A false
  return means nothing was applied, which a test would otherwise miss.
- `_simulateUndo` goes away. It skips the ghost, the ring lookup from `on_built_entity` and the player's stack. Its
  callers in `src/test/` move to the helper as the first step of part 1, before any behaviour changes, so they
  check the old undo path too. `migration.test.ts` and `undo.test.ts` pass an explicit ring index, so they need
  the right item on top of the stack instead.
- Only the tests need 2.1.28. The mod never calls `undo()`, so `base >= 2.1.0` stays.

## Patterns to Follow

- **Folding and trimming stay where they are**: `moveFirstStageUp` and `moveLastStageDown`
  (`src/entity/StagedValue.ts:85, 109`), `trimDiffs` (`src/entity/ProjectEntity.ts:503`).
- **Encoding staged data**: `serializeEntity`, `toExportStageDiffs`, `parseStageProperties`
  (`src/import-export/entity.ts`).
- **Work after the current event**: `DelayedEvent` (`src/lib/delayed-event.ts`), as in
  `RevertPasteItemTagsEvent` (`src/project/event-handlers/blueprint-paste.ts`).
- **State across events**: `EventHandlerState` (`src/project/event-handlers/shared-state.ts:12`) and its test
  check `_assertInValidState`.
- **Gathering per entity**: `BatchedNotification` and `flushBatch` (`src/entity/ProjectContent.ts:156, 247`).
- **Wiring a project's objects**: the `ProjectImpl` constructor in `src/project/Project.ts`, and the 2.14.0
  migration in `src/project/index.ts`.
- **Branded ids**: `ProjectId` in `src/project/Project.ts`.
- **Registered class names stay**: `"AssemblyEntity"` and `"EntityMap"`.

## Scope

In scope: everything above. Update `src/changelog.txt` for the removal of settings remnants, including those
in existing saves, and for the undo changes.

Out of scope:

- Undo of property reset and move-down: it needs a general way to keep old values, and a rule for later edits.
- Redo of mod gestures: cheap in the content, but on Factorio's side it needs a ghost trick that was not tried
  with `bp100_undo-reference` (finding 10).
- Undo data for Factorio-owned gestures beyond deleted entities.
- Wire storage: both ends keep their wires, as today.
- `_asMut()`, the mutating half of `StagedValue`, `_next`.
- Tiles, stage insert, merge and discard, and whole-stage world operations.
- Removing `flush()`.

## Facts Established First

On 2.1.28 in the editor, with `02-undo-experiments.test.ts.txt` unless noted:

- The end-of-tick handler finds the `removed-entity` action after `on_player_mined_entity`, also when an unrelated
  entity fast-replaces the old one.
- Mine, undo, redo, undo: each undo passes the tag to `on_built_entity`. The redo's new undo item has no tag, so
  `on_redo_applied` must attach it again, as the attach table says. Build, undo, redo works the same way through
  `on_undo_applied`.
- The action has the surface of the entity's first stage, its position and its name.
- With the deconstruction planner and with vanilla cut, the item is not on the stack in the first
  `script_raised_destroy`, but is at the end of the tick. The planner raises `on_player_deconstructed_area` in
  between, with the item on the stack; cut does not raise it. Tested by hand.
