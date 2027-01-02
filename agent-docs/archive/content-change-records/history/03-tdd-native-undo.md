---
type: design-tdd
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "62e2c7e071866cbd7b35fe0d2dd06ae3e1781cdb"
---

# Technical Design: Content Patches and Undo

> Superseded by `agent-docs/archive/content-change-records/03-tdd-content-patches.md`.

Status: draft, written before research. Until it is revised against the research document, read it
as a statement of goals, not as settled answers. Neither section is approved. Items marked
**(proposed)** were written in without being discussed. Phase order is left to the outline.

Terms in **bold** on first use are defined in `agent-docs/glossary.md`, or in
`agent-docs/work/content-change-records/glossary.md` when this draft coined them.

Background: `agent-docs/archive/project-flow-architecture/candidates.html` (this is candidate A; B, C,
D, E are the other candidates referred to below). Factorio undo findings and experiments already
done: `agent-docs/scratch/undo-system-revision.md`.

## System Design

### Every change to entities and wires is one plain-data patch through one writer

Undo and redo re-apply recorded patches, so no action writes its own inverse. Observers receive the
same patches.

Today:

```text
event handlers ──> ProjectActions ──> MutableProjectContent ──> ProjectEntity
                    │  (50 methods)     (29 mutators)             (mutated in place)
                    │                        └──> ContentObserver (8 callbacks) ──> WorldPresentation
                    ├──> WorldPresentation   (29 direct calls)
                    └──> undo-records.ts (5 hand-written inverses) ──> undo.ts (mined ghost, 100 entries per player)
```

Proposed:

```text
event handlers / UI
   │  nativeTransaction / modTransaction
   ▼
ProjectActions          gesture level: LuaEntity, player, notifications, result enums (role unchanged)
   ▼
content edits           model level: (content, intent) -> result; builds one patch and applies it
   ▼
ProjectContent          the guard: owns the content document and its indexes
   │   queries · apply · applyChecked · capture · batch · observer
   ├──> indexes (internal)      position index, wire adjacency
   └──> WorldPresentation       observer, one callback
   ▼
patch engine + content schema   pure, generic; knows nothing of the project

content history         owns transactions and Factorio's undo stack; calls capture and applyChecked
```

| Module              | Interface                                                                      | Hides                                                                                             | Tested through                                                                                              |
| ------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Patch engine        | `applyPatch`, `conflicts`, `invert`, `compose`, tag codec                      | tree walking, creating and pruning containers, no-op leaves, key and sentinel conversion for tags | property tests on generated data, no game                                                                   |
| Content schema      | one declaration of the document's shape                                        | where recursion stops                                                                             | configuration, not a seam                                                                                   |
| `ProjectContent`    | queries, `apply`, `applyChecked`, `capture`, `batch`, observer                 | storage, id allocation, indexes, validity checks, all-or-nothing per entity, notification         | its interface, no game world                                                                                |
| **Content edits**   | free functions                                                                 | staged-value logic: folding and trimming diffs, wire removal on delete                            | state before + intent -> state after, on a real `ProjectContent`                                            |
| **Content history** | `nativeTransaction`, `modTransaction`; handles the undo and redo events itself | claims, tags, **anchor**, **pending patch**, **echo**, **epoch**                                  | its logic through an internal undo-stack seam with an in-memory fake; end to end through real undo and redo |

The dividing rule between the two middle layers: `ProjectContent` decides whether a _state_ is
valid; content edits decide how to _reach_ a valid state. `ProjectContent` never alters what it was
asked to do. It applies or it skips.

### A patch mirrors the document and has leaves only at atomic values

A **content patch** has the shape of the **content document**. Containers stay containers; each
atomic value is replaced by a leaf `{old?, new?}`. An absent side means the key is absent (or, equivalently, is `nil`).

```text
raise firstStage of entity 7 from 2 to 5, folding its stage-3 diff into the first value:

{ entities: { [7]: {
    firstStage: { old: 2, new: 5 },
    firstValue: { recipe: { old: "gear", new: "pipe" } },
    stageDiffs: { [3]: { recipe: { old: "pipe" } } },         -- no `new`: the key is removed
} } }
```

- The schema gives each node a kind: `record` (known fields), `map` (arbitrary keys of one type, one
  child shape), `atomic`, or `ignored`. `ignored` marks data still on an older path and never
  appears in a patch; only `tiles` is ignored.
- Applying creates a missing container on the way down and removes a container it leaves empty. So
  `stageDiffs` and `stageDiffs[3]` appear and vanish without leaves of their own.
- **(proposed)** There is no whole-entity leaf. Adding an entity is a patch whose leaves all carry
  only `new`; deleting one, only `old`. This keeps `invert` and `compose` structural: composing "add
  entity" with "change one property" needs no special case.
- An atomic value should be immutable: never mutated after it is stored, only replaced. Patches, live data and
  detached data share atomic values by reference.
- A _completed_ patch has `old` on every leaf as it was before the write, and no leaf whose `old`
  equals its `new`. `applyPatch` returns it. Equality is deep: a tag round trip loses identity.

### `ProjectContent` applies or skips, in one of two modes

**(proposed; replaces "a leaf with `old` carries a precondition")**

- `apply(patch)`: unconditional. `old` on input is ignored. Content edits use it.
- `applyChecked(patch)`: every leaf's `old` must equal the current value, and an absent `old` means
  the key must be absent. Undo and redo use it.

The mode cannot be read off the leaf: the inverse of a deletion is a leaf with only `new`, which
would lose its precondition "must be absent".

What one call does:

- An entity's part of the patch applies all or nothing. It is skipped when a precondition fails
  (checked mode), when the resulting entity would be invalid, or when the entity would be removed
  while a wire still refers to it. A patch is never widened to make it valid.
- Each wire is its own unit, skipped when its precondition fails or an endpoint would not exist.
- Order inside the call: wire removals, then entities, then wire additions. So "delete an entity and
  its wires" and "add entities and their wires" each work as one patch.
- Validity checks are private to `ProjectContent`: the entity record is complete,
  `firstStage <= lastStage`, no diff or stage property outside the stage range, wire endpoints
  exist. **(proposed)** Also: no two compatible entities overlap in stages at one position; this is
  what makes "restore skipped because the position is taken" fall out of `applyChecked`.
- The completed patch of what was written goes to the caller, to every open `capture`, and to the
  observer. Indexes (position, wire adjacency) are updated from it before the observer runs. They
  live in `storage` and are not rebuilt on load: `on_load` cannot write `storage`, and a rebuild
  must be identical on every multiplayer peer.

Notification timing is unchanged: a write notifies immediately; `batch` composes and notifies once.
`ProjectActions` has code that changes content and then touches the world at once, so deferring
notification is unsafe until candidate C. `WorldPresentation` derives added, deleted, lowest
affected stage, last-stage change and wire changes from the patch, treating a wire change as
touching both endpoints.

### Entities have ids, and wires are stored once

- Each entity has a project-scoped integer id, increasing and never reused. Restoring a deleted
  entity restores its id, so older patches still resolve. The restored entity is a new object.
- A deleted entity's object is left empty apart from its id; its former data is the `old` side of
  the patch. The observer also receives the removed objects, because `WorldPresentation` keys its
  storage by entity object (`src/project/EntityStorage.ts:16`).
- A **detached entity** is plain `EntityData`. It never carries wires.

Fields that leave the entity:

| Field               | Destination                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| `wireConnections`   | `ContentDocument.wires`, one entry per connection; per-entity adjacency is an index                     |
| `_next`             | the position index owns its collisions: a cell holds an entity, or an array when several share a centre |
| `isNewRollingStock` | event-handler state: the set of entity ids awaiting the follow-up event                                 |
| `isSettingsRemnant` | removed with settings remnants                                                                          |

Wires:

- **(proposed)** `wires` is a set of keys `"<idA>:<connectorA>:<idB>:<connectorB>"`, lower
  `(id, connector)` pair first. A wire's identity is its key, so adding or removing one is a
  one-leaf patch, and a string key passes through a tag unchanged.
- The adjacency index keeps today's shape, so readers change only from `entity.wireConnections` to
  `content.wiresOf(entity)`, with no allocation per call. Symmetry is structural.
- The mechanism that keeps one-way connections on a deleted entity for re-adding
  (`syncIngoingConnections`, `removeIngoingConnections`) is removed. The delete edit's patch carries
  the wire removals, and undo restores them.

### Undo belongs to Factorio, so a transaction claims an undo action

A mod cannot create undo items; it can only tag the actions of items Factorio creates. So one undo
item is one **gesture**, and a **transaction** is the scope of one event handler.

**(proposed; replaces the `UndoAttachment` argument)** Two kinds of transaction:

- `nativeTransaction(project, player, action, fn)`: for an event Factorio has already made an undo
  action for (build, mine, rotate, upgrade, settings paste, wire). `action` names it by type,
  surface and position.
- `modTransaction(project, player, fn)`: for a gesture with no undo action of its own (mod tools,
  GUI edits). History creates an undo item with an anchor.

Both wrap `content.capture(fn)` and store the captured patch in a tag named `bp100` on one undo
action. The whole payload lives in the tag: its lifetime is the undo item's, and the mod stores and
cleans up nothing per gesture.

A native transaction _claims_ its action: on the top undo item it takes the first action that
matches and has no `bp100` tag, and tags it, even when the captured patch is empty. So every action
the mod has handled is claimed.

Claims are what tell an echo apart from a new gesture. Build at P, mine at P, then undo: Factorio
rebuilds at P and re-raises `on_built_entity`, while the older "built at P" item is on top of the
stack. That action is already claimed, so the echo claims nothing.

A patch cannot go into a tag as it is. Factorio turns numeric keys of non-sequence tables into
strings (`node_modules/typed-factorio/runtime/generated/concepts.d.ts:13209`), and the nil sentinel
in stage diffs is compared by identity. The tag codec uses the schema to turn map keys back into
numbers and swaps the sentinel for `{__nil: true}`, as the export format already does
(`src/import-export/entity.ts:63`). Stored data keeps today's sentinel.

A transaction with no player, and any write outside a transaction, is observed but put on no undo
stack. Robots, scripts, migrations, and undo and redo themselves need no marking: they are simply
not captured for a player.

### On undo, the echo is rolled back and the tagged patch decides

Factorio first reverts the world and re-raises build and destroy events, then fires
`on_undo_applied`.

```mermaid
sequenceDiagram
    participant F as Factorio
    participant E as event handlers
    participant H as content history
    participant C as ProjectContent
    participant W as WorldPresentation
    F->>F: revert the world for the undo item
    F->>E: re-raised build/destroy events (echo)
    E->>H: nativeTransaction(...)
    H->>C: capture(fn)
    Note over H: nothing to claim, so the patch joins the pending patch
    F->>H: on_undo_applied(player, actions with tags)
    H->>C: batch: applyChecked(invert(pending)), then applyChecked(invert(each tagged patch)), newest first
    C->>W: one composed notification
    H->>F: set_redo_tag on each action (tags do not carry over)
```

The two applies run in one `batch`. Where the echo already did what the tagged patch says, the
composed patch is empty and `WorldPresentation` does nothing. Where they differ, for example the
echo added a fresh entity and the tagged patch restores the original with its stage diffs,
`WorldPresentation` removes one and builds the other.

Pending patch rules **(proposed)**:

1. Kept in `storage` per player and project, as `{epoch, patch}`.
2. A native transaction that captured a change and found nothing to claim composes its patch into
   the pending patch.
3. `on_undo_applied` and `on_redo_applied` take that player's pending patch and apply its inverse,
   checked, before the tagged patches.
4. A transaction of that player that claims or anchors drops the pending patch without rolling it
   back. The changes stay, without undo.
5. It is also dropped when its epoch is stale, its project is deleted, or its player is removed.

Known gaps:

- A native change with nothing to claim, followed directly by that player's undo, is rolled back
  together with the echo. Rule 4 ends this exposure at the next ordinary gesture.
- Echo events without a player are not captured, so not rolled back. Factorio raises
  `script_raised_destroy` when undo removes an entity, and the handler has no player
  (`src/project/event-handlers/entity-events.ts:26`). Where such an echo deletes an entity that the
  tagged patch then changes, the checked apply skips that entity.

Redo mirrors undo, with two differences. The tagged patches are applied forward, oldest first. And
the echo may have claimed actions on the undo item the redo has just pushed: any `bp100` tag found
there is taken off and rolled back like the pending patch. Afterwards every action of that item is
tagged, with its payload or a bare claim.

Each payload names a format version, its project and that project's epoch. Stage insert, merge and
discard renumber stages and advance the epoch. A payload whose version, project or epoch no longer
matches is skipped, and the player is notified once for that undo or redo. Within a current payload,
skipped entities and wires are skipped silently.

No handler needs to know whether it is running inside an undo.

### What changes for the player

- Undo and redo cover mod tools (stage move, send/bring to stage, force delete, last-stage change),
  other mod entity edits (reset/move property, exclude from blueprints, GUI force delete, cleanup,
  edits made in an entity's GUI) and native edits (build, mine, rotate, upgrade, settings paste,
  wires, blueprint paste).
- Redo works.
- Settings remnants are gone. Deleting an entity deletes it; its staged data comes back through the
  deleting player's undo. This goes in the changelog.
- Because recorded patches are re-applied and edits are never re-run, operations that lose data
  today (folding or dropping stage diffs on a stage move) are exactly reversible.

### Factorio behaviour still to establish

Undo is assumed to be triggerable from tests, so these can be settled by automated tests before the
part that depends on each is built.

| #   | To establish                                                                                                                                                                                                                                                                                                                                                                                      | Used by               | If it does not hold                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------- |
| 1   | The echo table: for each action type, in editor and in normal mode, which events fire during undo and during redo, in what order, with or without a player, and whether the undone item is already off the stack and the redo's new item already on it. Known: undoing a build raises `script_raised_destroy` then `on_undo_applied`; redoing it raises `on_built_entity` then `on_redo_applied`. | claims, pending patch | that event kind keeps today's behaviour: the echo drives the mod                              |
| 2   | For each native event (mine, rotate, upgrade, settings paste, wire, editor instant build), its undo action is on the top item when the event fires and matches by type, surface and position. Known for blueprint paste.                                                                                                                                                                          | claims                | the handler uses `modTransaction`, or that event stays without undo                           |
| 3   | `actions[i]` in `on_undo_applied` is action `i` of the top redo item, and likewise for redo.                                                                                                                                                                                                                                                                                                      | carrying tags across  | one composed payload on action 1 and bare claims on the rest                                  |
| 4   | An anchor exists that leaves no visible trace and no stray stack entries on undo and redo. Known: `destroy({player, undo_index: 0})` creates a `removed-entity` action that can be tagged.                                                                                                                                                                                                        | `modTransaction`      | tag a world operation the change causes                                                       |
| 5   | Finding an action on the top item is cheap enough per event for items with thousands of actions (area deconstruction, paste). `get_undo_item` returns the whole item.                                                                                                                                                                                                                             | claims                | cache the top item's unclaimed actions in `storage`, or run such a gesture as one transaction |
| 6   | Tag size and write cost are acceptable for a large gesture.                                                                                                                                                                                                                                                                                                                                       | payload in tags       | payload in `storage` keyed by an id in the tag, cleaned up by scanning stacks                 |
| 7   | Building and applying a patch per edit is fast enough on a large selection.                                                                                                                                                                                                                                                                                                                       | the layering          | measure before optimising                                                                     |

## Program Design

### File layout

```diff
 src/lib/
+└── patch/
+    ├── schema.ts            Schema, Leaf, PatchOf, schema constructors
+    ├── patch.ts             applyPatch, conflicts, invert, compose
+    └── tag-codec.ts         encodePatch, decodePatch
 src/entity/
+├── content-schema.ts        contentSchema, ContentDocument, EntityData, ContentPatch, EntityId, WireKey
 ├── ProjectContent.ts        the guard
 ├── ProjectEntity.ts         entity data + id + query methods; mutators removed
 ├── StagedValue.ts           query half only
+├── edits/
+│   ├── staged-value.ts      pure: (EntityData, intent) -> EntityPatch | nil
+│   ├── entity-edits.ts
+│   └── wire-edits.ts
 ├── map2d.ts                 position index without `_next`
 └── wire-connection.ts       index entry type only
 src/project/
+├── history/
+│   ├── ContentHistory.ts    transactions, undo, redo
+│   └── undo-stack.ts        internal seam over LuaUndoRedoStack
 └── actions/
-    ├── undo.ts
-    └── undo-records.ts      result enums move to ProjectActions.ts
```

Paths and names are proposals.

### The patch type is derived from the schema value

The engine needs the schema at run time, to know where leaves are and which map keys are numbers.
Deriving the patch type from the same value keeps the two from drifting. The type parameters of
`atomic` and of the map constructors exist only in the type. A sketch of these types was checked
against the project's TypeScript.

```ts
// src/lib/patch/schema.ts
export interface Leaf<T> {
  readonly old?: T
  readonly new?: T
}

export interface AtomicSchema<T> {
  readonly kind: "atomic"
  readonly codec?: TagCodec<T>
}
export interface IgnoredSchema {
  readonly kind: "ignored"
}
export interface MapSchema<K extends string | number, V extends Schema> {
  readonly kind: "map"
  readonly numericKeys: boolean
  readonly value: V
  readonly _key?: K // type only; never set
}
export interface RecordSchema<F extends Fields> {
  readonly kind: "record"
  readonly fields: F
}
export type Schema = AtomicSchema<any> | IgnoredSchema | MapSchema<any, any> | RecordSchema<any>
type Fields = { readonly [field: string]: Schema }
type IgnoredKeys<F extends Fields> = { [K in keyof F]: F[K] extends IgnoredSchema ? K : never }[keyof F]

export function atomic<T>(codec?: TagCodec<T>): AtomicSchema<T>
export function ignored(): IgnoredSchema
export function numberMap<K extends number = number>(): <V extends Schema>(value: V) => MapSchema<K, V>
export function stringMap<K extends string = string>(): <V extends Schema>(value: V) => MapSchema<K, V>
export function record<F extends Fields>(fields: F): RecordSchema<F>

export type PatchOf<S extends Schema> =
  S extends AtomicSchema<infer T>
    ? Leaf<T>
    : S extends MapSchema<infer K, infer V>
      ? { [P in K]?: PatchOf<V> }
      : S extends RecordSchema<infer F>
        ? { [P in Exclude<keyof F, IgnoredKeys<F>>]?: PatchOf<F[P]> }
        : never
```

```ts
// src/lib/patch/patch.ts
/** Writes into `data`; returns the completed patch. */
export function applyPatch<S extends Schema>(schema: S, data: object, patch: PatchOf<S>): PatchOf<S>
/** True when some leaf's `old` differs from `data`. `data` may be nil: every `old` must then be absent. */
export function conflicts<S extends Schema>(schema: S, data: object | nil, patch: PatchOf<S>): boolean
/** Swaps `old` and `new`. */
export function invert<S extends Schema>(schema: S, completed: PatchOf<S>): PatchOf<S>
/** `first` then `second`: keeps `first`'s `old`, takes `second`'s `new`, drops leaves that end up no-ops. */
export function compose<S extends Schema>(schema: S, first: PatchOf<S>, second: PatchOf<S>): PatchOf<S>
export function isEmptyPatch(patch: object): boolean

// src/lib/patch/tag-codec.ts
export interface TagCodec<T> {
  encode(this: void, value: T): AnyBasic
  decode(this: void, value: AnyBasic): T
}
export function encodePatch<S extends Schema>(schema: S, patch: PatchOf<S>): AnyBasic
export function decodePatch<S extends Schema>(schema: S, tag: AnyBasic): PatchOf<S>
```

### The content schema is one declaration; the data types stay hand-written

The data interfaces are generic in the entity type, which a schema value cannot express, and most of
them exist today.

```ts
// src/entity/content-schema.ts
export type EntityId = number & { _entityIdBrand: never }
export type WireKey = string & { _wireKeyBrand: never }

export const entitySchema = record({
  firstStage: atomic<StageNumber>(),
  lastStage: atomic<StageNumber>(),
  position: atomic<Position>(),
  direction: atomic<defines.direction>(),
  firstValue: stringMap()(atomic<unknown>()),
  stageDiffs: numberMap<StageNumber>()(stringMap()(atomic<unknown>(nilSentinelCodec))),
  stageProperties: record({
    unstagedValue: numberMap<StageNumber>()(atomic<UnstagedEntityProps>()),
    excludedFromBlueprints: numberMap<StageNumber>()(atomic<true>()),
  }),
})
export const contentSchema = record({
  entities: numberMap<EntityId>()(entitySchema),
  wires: stringMap<WireKey>()(atomic<true>()),
  tiles: ignored(),
})
export type EntityPatch = PatchOf<typeof entitySchema>
export type ContentPatch = PatchOf<typeof contentSchema>

export interface EntityData<T extends Entity = Entity> {
  readonly firstStage: StageNumber
  readonly lastStage?: StageNumber
  readonly position: Position
  readonly direction: defines.direction
  readonly firstValue: T
  readonly stageDiffs?: StageDiffs<T> // PRRecord<StageNumber, StageDiff<T>>
  readonly stageProperties?: StagePropertiesData
}
export interface ContentDocument {
  readonly entities: ReadonlyLuaMap<EntityId, EntityData>
  readonly wires: ReadonlyLuaSet<WireKey>
  readonly tiles: ReadonlyMap2D<ProjectTile>
}

export function wireKey(
  a: EntityId,
  aConnector: defines.wire_connector_id,
  b: EntityId,
  bConnector: defines.wire_connector_id,
): WireKey
export function parseWireKey(
  key: WireKey,
): LuaMultiReturn<[EntityId, defines.wire_connector_id, EntityId, defines.wire_connector_id]>
```

Adding an undoable field is one line in `entitySchema` and one in `EntityData`. A field the schema
does not name cannot be patched.

### `ProjectEntity` is the entity's data, an id, and query methods

```ts
// src/entity/ProjectEntity.ts
export interface ProjectEntity<out T extends Entity = Entity> extends EntityData<T> {
  readonly id: EntityId
  // query methods, unchanged: isInStage, getValueAtStage, getPropAtStage, iterateValues, hasStageDiff,
  // getProperty, isUndergroundBelt, isMovable, getPreviewDirection, ...
}

@RegisterClass("AssemblyEntity")
class ProjectEntityImpl<T extends Entity = Entity> implements ProjectEntity<T> {
  constructor(readonly id: EntityId) {}
  // own fields are exactly EntityData, written only by the patch engine
}
```

- It is not a wrapper: the object stored at `entities[id]` is the data table, with the class's
  metatable.
- `ProjectContent` creates it empty and the engine fills it from the patch. Containers are created
  by the engine and atomic values are shared by reference, so nothing is copied and no caller's
  table is adopted.
- `InternalProjectEntity`, `_asMut()` and the mutating half of `StagedValue` are removed. Their
  logic moves to `edits/staged-value.ts` as functions that return patches.

### `ProjectContent`

```ts
// src/entity/ProjectContent.ts
export interface ApplyResult {
  readonly applied: ContentPatch // completed; empty when nothing changed
  readonly skipped?: ContentPatch // the entities and wires not applied, as given
}
export interface ContentObserver {
  onContentChanged(patch: ContentPatch, removed: ReadonlyLuaMap<EntityId, ProjectEntity> | nil): void
  onStageDiscarded(/* unchanged */): void
}

export interface ProjectContent {
  getEntityById(id: EntityId): ProjectEntity | nil
  hasEntity(entity: ProjectEntity): boolean
  allEntities(): ReadonlyLuaMap<EntityId, ProjectEntity> // was ReadonlyLuaSet<ProjectEntity>
  countNumEntities(): number
  wiresOf(entity: ProjectEntity): WireConnections | nil // the type entity.wireConnections has today
  getEpoch(): number
  // unchanged: findCompatible*, findEntityExact, computeBoundingBox, tiles
}
export interface MutableProjectContent extends ProjectContent {
  newEntityId(): EntityId
  apply(patch: ContentPatch): ApplyResult
  applyChecked(patch: ContentPatch): ApplyResult
  /** Runs fn; returns the composition of every completed patch applied meanwhile. Captures nest. */
  capture(fn: () => void): ContentPatch
  /** Runs fn; the observer gets one composed patch at the end. */
  batch(fn: () => void): void
  setObserver(observer: ContentObserver | nil): void
  // unchanged and outside the patch path: setTile, deleteTile, insertStage, mergeStage, discardStage
}
```

`allEntities()` and `wiresOf()` return the stored tables, typed read-only, so loops compile to
`pairs` with no iterator object. The 20 `allEntities()` call sites change from `for (const entity of`
to `for (const [, entity] of`.

```text
write(patch, checked):
  wire leaves that remove      -> applyWire
  each entities[id]            -> applyEntity
  wire leaves that add         -> applyWire
  update the position index and wire adjacency from the completed patch
  give the completed patch to every open capture
  notify the observer, or compose into the open batch

applyEntity(id, entityPatch, checked):
  entity = entities[id]
  if checked and conflicts(entitySchema, entity, entityPatch): skip
  target = entity ?? new ProjectEntityImpl(id)
  completed = applyPatch(entitySchema, target, entityPatch)
  if target has no data left:                       -- deleted
    if a wire still refers to id: revert, skip
    remove from entities; add to `removed`
  else if target is not valid: revert, skip
  else if entity == nil: entities[id] = target      -- added

revert = applyPatch(entitySchema, target, invert(entitySchema, completed))
```

Stage insert, merge and discard keep their behaviour and `onStageDiscarded`. They write with the
engine directly, using the builders in `edits/staged-value.ts`, are never captured, and advance the
epoch.

### Content edits are free functions over `MutableProjectContent`

One per current mutator, with its current return type.

```ts
// src/entity/edits/entity-edits.ts                                        replaces MutableProjectContent.
addEntity<T extends Entity>(content, data: EntityData<T>): ProjectEntity<T>         // addEntity
deleteEntity(content, entity): void                                                 // deleteEntity; includes its wires
setPosition(content, entity, position): boolean                                     // changeEntityPosition
setDirection(content, entity, direction): void                                      // setEntityDirection
setFirstStage(content, entity, stage): void                                         // setEntityFirstStage
setLastStage(content, entity, stage: StageNumber | nil): void                       // setEntityLastStage
adjustValueAtStage(content, entity, stage, value): boolean                          // adjustEntityValue
setPropAtStage(content, entity, stage, prop, value): boolean                        // setEntityProp
applyUpgradeAtStage(content, entity, stage, upgrade: NameAndQuality): boolean       // applyEntityUpgrade
resetValue(content, entity, stage): boolean                                         // resetEntityValue
resetProp(content, entity, stage, prop): boolean                                    // resetEntityProp
moveValueDown(content, entity, stage): StageNumber | nil                            // moveEntityValueDown
movePropDown(content, entity, stage, prop): StageNumber | nil                       // moveEntityPropDown
setValue(content, entity, firstValue, stageDiffs: StageDiffs | nil): void           // setEntityValue
setUnstagedValue(content, entity, stage, value | nil): boolean                      // setEntityUnstagedValue
clearUnstagedValues(content, entity): void                                          // clearEntityUnstagedValues
setExcludedFromBlueprints(content, entity, stage, excluded): boolean                // setEntityExcludedFromBlueprints
setStageProperties(content, entity, props: StagePropertiesData | nil): void         // replaceEntityStageProperties
setUndergroundType(content, entity, type: "input" | "output"): void                 // setTypeProperty
setInserterPositions(content, entity, pickup, drop): void                           // setInserterPositions
// removed with settings remnants: makeEntitySettingsRemnant, reviveEntity

// src/entity/edits/wire-edits.ts
addWire(content, a, aConnector, b, bConnector): boolean                             // addWireConnection
removeWire(content, a, aConnector, b, bConnector): boolean                          // removeWireConnection
```

Each edit is a pure builder plus one `apply`:

```ts
export function setFirstStage(content: MutableProjectContent, entity: ProjectEntity, stage: StageNumber): void {
  applyToEntity(content, entity, firstStagePatch(entity, stage))
}
// edits/staged-value.ts: reads only, no content
export function firstStagePatch(entity: EntityData, stage: StageNumber): EntityPatch | nil
```

`applyToEntity` wraps the patch as `{ entities: { [entity.id]: patch } }`, calls `content.apply`,
asserts nothing was skipped, and reports whether anything changed. The builders take `EntityData`,
so they also serve detached entities and the stage operations.

Edits know nothing of players, `LuaEntity` or notifications; that stays in `ProjectActions`.

### Content history

```ts
// src/project/history/ContentHistory.ts
export interface NativeAction {
  readonly type: UndoRedoAction["type"]
  readonly surface_index: SurfaceIndex
  readonly position: MapPosition // for wire actions, either end
}
export function nativeTransaction<T>(project: Project, player: PlayerIndex | nil, action: NativeAction, fn: () => T): T
export function modTransaction<T>(project: Project, player: PlayerIndex | nil, fn: () => T): T
// registers on_undo_applied and on_redo_applied itself

interface TagPayload {
  v: number
  project: ProjectId
  epoch: number
  patch?: AnyBasic
} // tag "bp100"
declare global {
  interface PlayerData {
    pendingPatches?: LuaMap<ProjectId, { epoch: number; patch: ContentPatch }>
  }
}

// src/project/history/undo-stack.ts: one player's stack; a fake replaces it in tests
export interface UndoStack {
  topUndoActions(): readonly UndoRedoAction[] | nil
  setUndoTag(action: number, payload: TagPayload): void
  removeUndoTag(action: number): void
  setRedoTag(action: number, payload: TagPayload): void
  pushAnchor(): void
}
```

```text
nativeTransaction(project, player, action, fn):
  if player == nil or a transaction is open: return fn()
  patch = project.content.capture(fn)                  -- if fn throws, still do the rest, then rethrow
  index = first action of stack.topUndoActions() that matches `action` and has no bp100 tag
  if index: stack.setUndoTag(index, payload(project, patch)); drop pending
  else if patch is not empty: pending = compose(pending, patch)

modTransaction(project, player, fn):
  if player == nil or a transaction is open: return fn()
  patch = project.content.capture(fn)
  if patch is empty: return
  stack.pushAnchor(); stack.setUndoTag(1, payload(project, patch)); drop pending

on_undo_applied(player, actions):
  content.batch:
    applyChecked(invert(take pending))
    for payload on actions, last to first, if current: applyChecked(invert(decode(payload.patch)))
  for i, payload: stack.setRedoTag(i, payload)

on_redo_applied(player, actions):
  echoed = bp100 payloads on stack.topUndoActions(); remove those tags
  content.batch:
    applyChecked(invert(take pending))
    for payload in echoed, last to first: applyChecked(invert(decode(payload.patch)))
    for payload on actions, first to last, if current: applyChecked(decode(payload.patch))
  for i in actions: stack.setUndoTag(i, payload on actions[i] ?? bare claim)
```

Call sites change like this:

```diff
 // src/project/event-handlers/build-events.ts:211
-  const undoAction = stage.actions.onEntityCreated(entity, stage.stageNumber, playerIndex)
-  if (undoAction) registerUndoActionLater(undoAction)
+  nativeTransaction(stage.project, playerIndex, builtAction(entity), () =>
+    stage.actions.onEntityCreated(entity, stage.stageNumber, playerIndex),
+  )

 // src/project/event-handlers/selection-tools.ts:162
-  const undoActions: UndoAction[] = []
-  for (const entity of event.entities) {
-    const undoAction = actions.onEntityForceDeleteUsed(entity, stageNumber, event.player_index)
-    if (undoAction) undoActions.push(undoAction)
-  }
-  registerGroupUndoAction(undoActions)
+  modTransaction(stage.project, event.player_index, () => {
+    for (const entity of event.entities) actions.onEntityForceDeleteUsed(entity, stageNumber, event.player_index)
+  })
```

### Removed

- `undo-records.ts`; in `undo.ts` the per-player `undoEntries` ring, `UndoHandler`, the
  `DelayedEvent` registration; `accumulatedUndoActions`; the `userX` / `userXWithUndo` method pairs;
  `findCompatibleEntityForUndo`. The `UndoReference` prototype stays only if the anchor uses it.
- `MutableProjectContent`'s entity and wire mutators, `InternalProjectEntity`, `_asMut()`, the
  mutating half of `StagedValue`.
- Settings remnants, everywhere: `isSettingsRemnant`, `makeEntitySettingsRemnant`, `reviveEntity`,
  `onEntityBecameSettingsRemnant`, `onEntityRevived`.
- `_assertCorrect` in `ProjectContent.ts`: wire symmetry no longer needs checking.

### Migrations

See `agent-docs/Migrations.md`.

- Assign ids to all entities; store `entities` keyed by id; set `nextEntityId`.
- Build `wires` and the adjacency index from each entity's `wireConnections`, then drop that field.
- Rewrite each project's position index from `_next` chains; clear `_next` and `isNewRollingStock`.
- Delete settings remnants.
- Drop per-player `undoEntries` and `nextUndoEntryIndex`.
- Set each content's `epoch` to 0.

Undo items made before the migration carry no claims. An echo may attach to one of them once; the
tagged patch then finds its position taken and is skipped.

### Tests

A check of the form "apply, undo, compare" per edit only re-tests the engine: with one writer and a
pure engine, reversibility holds by construction. Test what can actually be wrong:

| What can be wrong                                                     | Test                                                                                                                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine functions and tag codec                                        | property tests on generated data: `applyPatch` of `invert` restores the data; `compose` equals applying in turn; decode of encode is the identity                 |
| Edit logic: derived effects, edge cases                               | per edit: state before + intent -> state after. Assert on the resulting state, not on the patch's shape. A skip fails the test, so validity is checked implicitly |
| `ProjectContent`: indexes, adjacency, notification, skipping          | once per kind of change (add, delete, move, wire), in both modes; each skip rule                                                                                  |
| History logic: claims, pending patch, redo carry-over, stale payloads | through the undo-stack seam with the in-memory fake                                                                                                               |
| Factorio-facing behaviour: tags, anchor, echo, redo                   | integration tests through real undo and redo, one per gesture kind                                                                                                |

Cases in `src/test/entity/MutableProjectContent-mutations.test.ts` and
`src/test/entity/ProjectEntity.test.ts` mostly become edit tests.
`src/test/integration/undo-redo.test.ts` and `src/test/project/undo.test.ts` are replaced.

## Patterns to Follow

- **Registered classes keep their names.** `@RegisterClass("AssemblyEntity")`
  (`src/entity/ProjectEntity.ts:185`) and `@RegisterClass("EntityMap")`
  (`src/entity/ProjectContent.ts:163`) stay, so Factorio restores metatables before migrations run.
- **Migrations**: `Migrations.to($CURRENT_VERSION, ...)`, project data in `src/project/index.ts`,
  the old shape described by a local interface and cast (`agent-docs/Migrations.md`).
- **Per-player storage** extends the global `PlayerData` interface and initialises with
  `onPlayerInitSince` (`src/project/actions/undo.ts:18`).
- **Tag-safe encoding already exists for export**: `toExportStageDiffs` and `fromExportStageDiffs`
  swap the nil sentinel for `{__nil: true}` and call `tonumber` on stage keys
  (`src/import-export/entity.ts:63`). The tag codec does the same, driven by the schema.
- **Branded ids**: `ProjectId` (`src/project/Project.ts:20`).
- **Iteration types**: `ReadonlyLuaSet`, `ReadonlyLuaMap`, or `LuaIterable<LuaMultiReturn<...>>` as
  in `iterateValues` (`src/entity/StagedValue.ts:34`). They compile to native loops; JS `Iterable`
  does not.
- **Event handlers** register through `ProtectedEvents`, and state that spans events lives in
  `EventHandlerState` (`src/project/event-handlers/shared-state.ts:12`). The replacement for
  `isNewRollingStock` goes there.
- **Tests**: factorio-test with tstl-expect; the test player is in editor mode
  (`agent-docs/Testing.md`).

## Scope

In scope: everything above.

Out of scope:

- Stage insert/merge/discard, project and stage settings. They are not undoable and are not part of
  the content document.
- Tiles. They keep their current path. Candidate E moves them onto this mechanism and redesigns the
  path that writes the world's collision result back into the model.
- The direct calls from `ProjectActions` into `WorldPresentation`, and keying world entities by id.
  Candidate C.
- Entity queries as free functions over plain data, settings as data, export as a copy of the
  document. Candidate B. The export format does not change here.

Later goals, recorded so the design does not block them:

- Stable stage ids in place of stage indices, which removes the epoch.
- Observers receive a whole transaction's patch at scope end.
- Tiles in the content document.
- Indexes as ordinary observers, or a layer of their own, if `ProjectContent` grows too large.
