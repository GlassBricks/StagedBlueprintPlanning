---
type: design-tdd
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "f49ceb77de96168b99b800aeb4402dfe89a418a4"
---

# Technical Design: Content Rules, Undo Records, and One World Flush

Status: the decisions in System Design are agreed. Program Design is a draft: names and signatures marked
**(proposed)** have not been discussed.

This replaces the patch-based design. What was dropped, and when to look at it again, is in
[`ideas-if-everything-becomes-undoable.md`](ideas-if-everything-becomes-undoable.md).

Facts come from `02-research-content-and-undo.md`, cited as "finding N". Terms are in
`agent-docs/glossary.md` and `glossary.md` beside this file.

Three parts, built in this order. Each can ship alone, and part 3 can be postponed.

1. **Entity ids and deletion tags replace settings remnants.** A settings remnant is what the mod keeps today
   when an entity with stage diffs is deleted. In its place, a delete stores the entity's staged data in a tag
   on Factorio's own undo action.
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
| Undo items | How a record becomes a Factorio undo item and comes back | how to undo a record |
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
| Put back a deleted entity | **Yes**: something has taken its position | today nothing checks this |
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

Mod undo covers what it covers today: first-stage moves, last-stage changes and force delete. One action
produces at most one record.

```ts
type UndoRecord = FirstStageRecord | LastStageRecord | DeleteRecord
```

| Record | Holds | Copies |
| ------ | ----- | ------ |
| First-stage move | entity id, old and new stage, the **fold** | the old values of the first-value properties the fold overwrote |
| Last-stage change | entity id, old and new stage, the dropped diffs | none: the tables move from the entity to the record |
| Delete | the entity object, and its wires as `[own connector, other id, other connector]` | the wire list |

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
  if lastStage was still newLastStage: put the dropped diffs back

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
  edit them.
- A gesture over many entities is undone in reverse order. One refusal does not stop the rest.
- The **epoch** is a number on the content that stage insert, merge and discard advance. An undo item from an
  older epoch does nothing.
- **Messages:** if anything was refused, or the epoch is old, the player gets one message per undo: "Could not
  fully undo: the project has changed". Otherwise undo is silent, including when a fold is lost.

### The handler decides who owns the undo item

The record cannot say: a force delete and a mine return the same kind.

| Gesture | Owner | The handler calls | On undo |
| ------- | ----- | ----------------- | ------- |
| Mod tool, GUI stage change, force-delete tool or key | mod | `pushModItem(records)`: a hidden ghost, and a ring entry with the records | `onGestureUndone` |
| Build over a preview | both: Factorio has the build, the mod has the stage move | `pushModItem`, after the event, as today | both |
| Mine, deconstruct; undo of a build; redo of a mine | Factorio | `tagFactorioItem(record)`: a `bp100Deleted` tag on its `removed-entity` action | `onEntityRestored` |
| Everything else | Factorio | nothing | the echo runs through the normal handlers, as today |

Every build handler first checks for an echo that carries mod data:

```text
tryHandleEcho(luaEntity, tags, player):
  a mod item's ghost   -> actions.onGestureUndone(records, epoch, player)
  a bp100Deleted tag   -> actions.onEntityRestored(luaEntity, stage, restored)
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
    participant U as undo items
    F->>H: on_player_mined_entity
    H->>A: onEntityDeleted
    A-->>H: delete record
    H->>U: tagFactorioItem(project, player, record)
    Note over U: encode the tag, hold it in storage
    F->>F: push [removed-entity]
    F->>U: end of tick
    U->>F: find the action, set_undo_tag("bp100Deleted", tag)
    Note over F: later, the player presses undo
    F->>H: on_built_entity { entity, tags }
    H->>U: readEcho(entity, tags)
    H->>A: onEntityRestored(entity, stage, restored)
```

- A tag is written for every entity a Factorio-owned gesture deletes, with or without stage diffs. The entity
  comes back with its old id, so older undo records still find it. If that id is in use, it gets a new one.
- A mine at a later stage deletes nothing, so it returns no record and gets no tag.

The undo item does not exist yet when the mine handler runs (finding 4), so undo items attaches the tag in a
later event:

| Delete arrives through | Player known from | Attach during | To |
| ---------------------- | ----------------- | ------------- | -- |
| `on_player_mined_entity` | the event | end of tick | undo stack |
| Deconstruction planner in the editor: `script_raised_destroy`, no player | `on_player_deconstructed_area`, which follows it | that event | undo stack, top item |
| Undo of a build: `script_raised_destroy`, no player | `on_undo_applied` | that event | **redo** stack, top item |
| Redo of a mine: `script_raised_destroy`, no player | `on_redo_applied` | that event | undo stack, top item |
| Robot, space platform, another mod | nobody | never | staged data is lost |

- Matching uses action type, surface, position and entity name, not action indexes (finding 6).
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
| The world entity must be made again: mined at a later stage, a refused build over a preview, a train reset | `markDirty` with `rebuild` | at the flush: destroyed, then built |
| The world entity is gone and stays gone: it died, or its surface was cleared | `markMissing` | at the flush: shown as a preview |

Tiles and whole-stage operations (rebuild, disable, enable) keep their direct calls.

### `WorldPresentation` handles each touched entity once per flush

| Gathered for an entity | Reaction |
| ---------------------- | -------- |
| No longer in the content | destroy its world objects |
| Added | build stages 1 to last. A stage with an adopted `LuaEntity` is updated, not built |
| Last stage changed | create or destroy the stages in between |
| Changed from stage `s` | update from `s` |
| Wires changed | update its wires |
| Dirty | refresh that stage, unless a row above covers it. With `rebuild`, destroy first |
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
| Undo a stage move | "moved back to stage N", `>>` or `<<` | silent |
| Settings remnants in existing saves | kept | deleted by the migration |

## Program Design

%%todo: visually show new architecture%%

### File layout

```diff
 src/entity/
 ├── ProjectContent.ts           + ids, epoch, rules, undo(record), putBack
+├── undo-record.ts              UndoRecord types
+├── staged-data-cleanup.ts      cleanUpStagedData(entity)
 ├── ProjectEntity.ts            + id; stage moves hand back what they fold or drop
 └── StagedValue.ts              same
 src/project/
+├── ProjectTransactions.ts      ContentObserver; gathers, flushes          (part 3)
 ├── WorldPresentation.ts        implements WorldUpdater                     (part 3)
+├── undo/
+│   ├── undo-items.ts           pushModItem, tagFactorioItem, readEcho
+│   ├── undo-ring.ts            the ghost and ring from actions/undo.ts
+│   └── deletion-tags.ts        encode and attach bp100Deleted
 ├── event-handlers/
+│   └── echo.ts                 tryHandleEcho
 └── actions/
-    ├── undo.ts                 moves to undo/undo-ring.ts
-    └── undo-records.ts         handlers removed; result enums move to the modules that return them
```

`undo/` imports neither `ProjectActions` nor content methods. `ProjectActions` imports nothing from `undo/`.

### Undo records are plain data **(proposed)**

```ts
// src/entity/undo-record.ts
export interface FirstStageRecord {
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
export interface LastStageRecord {
  readonly kind: "last-stage"
  readonly entity: EntityId
  readonly oldLastStage: StageNumber | nil
  readonly newLastStage: StageNumber | nil
  readonly dropped?: { readonly stageDiffs?: StageDiffs; readonly stageProperties?: StagePropertiesData }
}
export interface DeleteRecord {
  readonly kind: "delete"
  readonly entity: ProjectEntity
  readonly wires: readonly SavedWire[]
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

### Content methods return the result and the record **(proposed)**

```ts
// src/entity/ProjectContent.ts, MutableProjectContent
setEntityFirstStage(entity: ProjectEntity, stage: StageNumber): LuaMultiReturn<[StageMoveResult, FirstStageRecord?]>
setEntityLastStage(entity: ProjectEntity, stage: StageNumber | nil): LuaMultiReturn<[StageMoveResult, LastStageRecord?]>
deleteEntity(entity: ProjectEntity): DeleteRecord | nil
/** Adds a deleted entity again, with the wires whose other end exists. False if its position is taken. */
putBackEntity(entity: ProjectEntity, wires: readonly SavedWire[]): boolean
/** False if refused. */
undo(record: UndoRecord): boolean
/** Paste. Cleans up the staged data. */
setEntityValue(entity: ProjectEntity, firstValue: Entity, stageDiffs: StageDiffs | nil): void
getEntityById(id: EntityId): ProjectEntity | nil // todo: why would this be needed on ContenTChanges?
getEpoch(): number
```

- `StageMoveResult` keeps its values, so `notifyIfMoveError` and its messages stay as they are.
- `checkCanSetFirstStage`, `checkCanSetLastStage` and the two overlap checks move here from
  `src/project/actions/ProjectActions.ts:549-586`.
- `putBackEntity` refuses when `findCompatibleWithExistingEntity(entity, entity.firstStage)` finds an entity
  whose first stage is not above `entity.lastStage`.
- `deleteEntity` saves the wires and clears them from both ends. `putBackEntity` adds them with
  `addWireConnection`, so the world wires update too, which re-adding does not do today (finding 3).
  `syncIngoingConnections` is then not needed.
- `addEntity` gives an entity the next id if it has none. `ProjectContent` keeps `byId` beside its `entities`
  set.

### Actions pass the record up

Actions that return `UndoAction | nil` today return `UndoRecord | nil`. `onEntityDeleted` returns
`DeleteRecord | nil`. The `userX` / `userXWithUndo` pairs become one method each.

```diff
 onSendToStageUsed(entity, fromStage, toStage, onlyIfMatchesFirstStage, byPlayer)
-  if (this.userSendEntityToStage(projectEntity, fromStage, toStage, byPlayer))
-    return undoSendToStage.createAction(byPlayer, { actions: this, entity: projectEntity, oldStage: fromStage })
+  return this.userSendEntityToStage(projectEntity, fromStage, toStage, byPlayer)
```

```ts
onGestureUndone(records: readonly UndoRecord[], epoch: number, byPlayer: PlayerIndex): void
onEntityRestored(entity: LuaEntity, stage: StageNumber, restored: RestoredEntity): boolean

export interface RestoredEntity {
  readonly id: EntityId
  readonly epoch: number
  readonly info: StageInfoExport // always with firstValue
  readonly wires: readonly SavedWire[]
}
```

```text
onGestureUndone(records, epoch, player):
  if not valid: return
  if epoch != content.getEpoch(): notify; return
  transaction:
    for record in records, last to first: refused ||= not content.undo(record)
  if refused: notify once

onEntityRestored(luaEntity, stage, restored):
  if restored.epoch != content.getEpoch() or restored.info.firstStage != stage: return false
  entity = new entity from luaEntity and restored.info, cleaned up; its id if unused
  transaction:
    if not content.putBackEntity(entity, restored.wires): return false
    adopt(entity, stage, luaEntity);  flush();  saveWireConnections(...)     -- as addNewEntity
  return true
```

Before part 3 there is no transaction. Both then use today's order: `replaceWorldOrPreviewEntity`, then add.
The overlap check has to run before the `LuaEntity` is adopted.

### Handlers collect records and hand them to undo items

```ts
// src/project/undo/undo-items.ts (proposed)
/** Does nothing if there are no records. */
export function pushModItem(
  project: Project,
  player: PlayerIndex,
  records: readonly UndoRecord[],
  afterEvent?: boolean,
): void
export function tagFactorioItem(project: Project, player: PlayerIndex | nil, record: DeleteRecord | nil): void
export function readEcho(entity: LuaEntity, tags: Tags | nil): Echo | nil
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

- `collectRecords` replaces the same loop in four handlers of `selection-tools.ts`. From part 3 the handler
  also opens a transaction around it.
- The filtered stage-move tool spans events. It keeps collecting in `EventHandlerState`, as
  `accumulatedUndoActions` does today.
- The three callers of `onEntityDeleted` (`build-events.ts:163`, `blueprint-paste.ts:53`, `shared-state.ts:77`)
  pass its result to `tagFactorioItem`.
- `toBeFastReplaced` gains the player index, because clearing it can turn into a delete.

The ring entry changes shape:

```diff
-interface UndoEntry { handlerName: string; data: unknown }
+interface UndoEntry { project: ProjectId; epoch: number; records: readonly UndoRecord[] }
```

### Tags are attached by matching the undo action

```ts
// src/project/undo/deletion-tags.ts
interface DeletedEntityTag extends RestoredEntity {
  readonly version: 1
  readonly project: ProjectId
}
// in storage, owned by undo items
untaggedDeletions?: {
  surface: SurfaceIndex
  position: Position
  name: string
  player: PlayerIndex | nil
  tag: DeletedEntityTag
}[]
```

```text
tagFactorioItem(project, player, record):
  if record == nil: return
  tag = { version, project, epoch, id, info: the entity in export form, wires: record.wires }
  append { surface of its first stage, position, firstValue.name, player, tag } to untaggedDeletions
  if it was empty: schedule endOfTick

attach(player, stack, deletions, depth):
  wanted = deletions keyed by "surface:x:y:name"
  for each of the top `depth` items, newest first:
    for each removed-entity action that is valid and has no bp100Deleted tag:
      if its key is in wanted: set the tag; remove the key
    stop when wanted is empty

on_player_deconstructed_area: attach(player, undo, all, depth 1)
on_undo_applied:              attach(player, redo, all, depth 1)
on_redo_applied:              attach(player, undo, all, depth 1)
endOfTick:                    for each player with deletions: attach(player, undo, theirs, depth 5)
                              clear untaggedDeletions
```

- The export form is what `serializeEntity` in `src/import-export/entity.ts` writes, and it is already
  tag-safe.
- `untaggedDeletions` is in `storage`, so a save before the delayed event loses nothing.
- The depth of 5 covers other items pushed before the delayed event runs, which can be in the next tick.
- When two wired entities are deleted together, the first one deleted holds their wire. Undo restores that one
  last, when the other end exists again.

### `ProjectTransactions` extends today's batched notification

```ts
// src/project/ProjectTransactions.ts (proposed)
export class ProjectTransactions implements ContentObserver {
  constructor(world: WorldUpdater)
  transaction(fn: () => void): void
  flush(): void
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): void
  markDirty(entity: ProjectEntity, stage?: StageNumber, rebuild?: boolean): void
  markMissing(entity: ProjectEntity, stage: StageNumber): void
}
export interface PendingUpdate {
  added?: true
  minChangedStage?: StageNumber
  lastStageChanged?: true
  oldLastStage?: StageNumber
  wiresChanged?: true
  marks?: WorldMark[] // { stage?, kind: "dirty" | "rebuild" | "missing" }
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
| `replaceWorldOrPreviewEntity` | PA:90, 154, 263, 288, 812 | `adopt` |
| `refreshEntity`, `refreshAllEntities`, `resetUnderground`, where the content did not change | PA:95, 359, 379, 495, 502, 661, 848; UG:41, 45, 86, 129-130 | `markDirty` |
| `rebuildEntity`, `rebuildAllEntitiesTogether` | PA:105, 179, 668, 670, 813 | `markDirty` with `rebuild` |
| `refreshEntity` on an underground's pair or world neighbour | PA:435; UG:58, 132, 134, 155, 181 | nothing: `onFlush` does it |
| `deleteEntityAtStage` | PA:517, 826 | `markMissing` |
| `updateTiles`, `rebuildStage` | `tile-actions.ts`, PA:978 | unchanged |

- PA:848 goes away with settings remnants in part 1.
- A paste whose stage move is refused adopts at PA:263 and never refreshes today. `adopt` fixes that when the
  association changed. When it did not, the action calls `markDirty`.
- The reads after a write at PA:162 and PA:425 need the `flush()` described in System Design. Those at UG:150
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
| Stage moves, refusals, cleanup, `putBackEntity` | on a content, no surfaces: content before, call, content after and the result |
| `content.undo` | do, then undo, restores the content; one test per row of the undo table, plus dropped diffs, wires, a missing other end, a taken position |
| Encoding a tag | encode a delete record, decode it, get the same entity and wires |
| Attaching tags | one test per row of the attach table: act, then read the tag from the stack. The planner row uses `surface.deconstruct_area{player}`, then raises `on_player_deconstructed_area` |
| `tryHandleEcho` | with a stub `ProjectActions`: each echo reaches its action; a tag for another project is an ordinary build |
| Restoring from a tag | mine, `undo()`; check staged data, id and wires. For each ordinary-build case, overwrite the tag with `set_undo_tag` before `undo()` |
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

- Undo for anything mod undo does not cover today: property reset and move-down, exclude from blueprints, the
  delete button in the entity GUI. Also redo of mod gestures. %%todo: reconsider. what can be cheaply added? %%
- Undo data for Factorio-owned gestures beyond deleted entities.
- Wire storage: both ends keep their wires, as today.
- `_asMut()`, the mutating half of `StagedValue`, `_next`.
- Tiles, stage insert, merge and discard, and whole-stage world operations.
- Removing `flush()`.

## Facts to Establish First

Established on 2.1.28 with `02-undo-experiments.test.ts.txt`, in the editor:

- The end-of-tick handler finds the `removed-entity` action after `on_player_mined_entity`, also when an unrelated
  entity fast-replaces the old one.
- Mine, undo, redo, undo: each undo passes the tag to `on_built_entity`. The redo's new undo item has no tag, so
  `on_redo_applied` must attach it again, as the attach table says. Build, undo, redo works the same way through
  `on_undo_applied`.
- The action has the surface of the entity's first stage, its position and its name.

Still open. Part 1 depends on fact 1, part 3 on fact 2.

| # | To establish | How | If it does not hold |
| - | ------------ | --- | ------------------- |
| 1 | With the deconstruction planner, and with vanilla cut, the item is on the stack in `on_player_deconstructed_area`. `deconstruct_area{player}` pushes it after the per-entity events, but does not raise the area event | by hand | attach at end of tick, trying the players who acted |
| 2 | A refresh after adopting a vehicle or train does not undo a move the player made | test | `adopt` does not mark movable types dirty |

## Open Question

Does `markDirty` need the `rebuild` flag, or is a refresh enough at each of its five sites? This can be
settled in part 3.
