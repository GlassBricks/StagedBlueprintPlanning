---
type: design-tdd
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "7db88903efe141b4f02a3fccbe746b55cc6b6e3a"
---

# Technical Design: Content Patches

Status: draft. Neither System Design nor Program Design is approved. Items marked **(proposed)** have not
been discussed. Program Design does not yet say how `apply` and `revert` work inside; see Open Questions.

System Design says what each module offers and how it behaves. Signatures, files and today's call sites are
in Program Design.

Facts come from `02-research-content-and-undo.md`, cited as "finding N". Terms are in
`agent-docs/glossary.md` and, for terms this design coins, `glossary.md` beside this file.

What changes, in three parts:

1. **Entities get ids, and settings remnants are removed.** A settings remnant is what the mod keeps today
   when an entity with stage diffs is deleted. In its place, a normal delete stores the entity's staged data
   in a tag on Factorio's own undo action.
2. **Every change to entities and wires is one patch, applied inside a transaction.** `apply` makes the
   result valid and returns the patch it actually wrote. The world is updated once, when the transaction
   ends.
3. **The mod's own undo entries store a transaction's applied patch.** Undo reverts it, and merges where the
   content has changed since. Event handlers pass each patch to one undo items module, and `ProjectActions`
   holds no undo mechanics.

## System Design

### Every write goes through a transaction, and the world is flushed when it ends

Tags show the change from today.

```text
Factorio events, GUI
  │
  ▼
event handlers, UI                                                                            [changed]
  │   │                     a gesture is the handler's transaction, or several across events
  │   │                     patch = project.transaction(fn)
  │   │
  │   └──► undo items       applied patch -> Factorio undo item;  echo -> the data back       [new]
  │                         mod items: a hidden ghost and a ring of patches
  │                         Factorio's items: a tag on each deleted entity's action
  │                         calls nothing below it
  │
══╪══ seam: ProjectActions ══ one action per event, the two undo actions included ═══════════════════════
  ▼
ProjectActions                                                                                [changed]
  │                         onX: finds the ProjectEntity for a LuaEntity; gesture rules; an intent patch
  │                         apply(intent, player): writes, marks the world, notifies refusals [internal]
  │
══╪══ seam: ProjectWriter ══ ContentWriter + adopt · markDirty · markMissing · transaction · flush ══════
  ▼
ProjectTransactions                                                                           [new]
  │   │                     no rules: forwards each write, records what the transaction applied and marked
  │   │
  │ ══╪══ seam: ContentWriter ══ apply · revert · newEntityId ═══════════════════════════════════════════
  │   ▼
  │  DocumentWriter         today: MutableProjectContent                                      [changed]
  │   ├─ content rules      derive, refuse, merge                                             [new, pure]
  │   ├─ patch engine       writes, inverts and composes patches over a schema                [new, pure]
  │   └─ ProjectContent     the document: entities, wires, indexes, epoch; anyone reads it    [changed]
  │
══╪══ seam: WorldUpdater ══ adopt · onFlush(applied, deleted, marks) ════════════════════════════════════
  ▼
WorldPresentation                                                                             [changed]
                            updates entities and wires in the world once per flush
                            outside this flow, as today: lookups, tiles, whole-stage rebuilds
```

`project.transaction(fn)` is the one call event handlers make on `ProjectTransactions`.

| Seam | Kind | Who crosses it | Behind it |
| ---- | ---- | -------------- | --------- |
| `project.transaction(fn)` | external, new | event handlers, UI | which writes are one transaction. Returns their applied patch |
| Undo items | external, new | event handlers, UI | how a patch becomes a Factorio undo item and comes back: the ghost and ring, the tags, the attach timing |
| `ProjectActions` | external, exists today | event handlers, UI; a stub in handler tests | gesture rules, intents, notifications |
| `ContentWriter` | external, two implementations | `ProjectActions`, paste, import; the migration and tests hold a `DocumentWriter` | `DocumentWriter`: rules, engine, document. `ProjectTransactions`: forwards and records |
| `ProjectWriter` | external, new; extends `ContentWriter` | `ProjectActions` only | the transaction: what was applied and marked, and when the world is flushed |
| `WorldUpdater` | external; replaces `ContentObserver` | `ProjectTransactions` | `WorldPresentation`; a recording fake in tests |
| Content rules | internal to `DocumentWriter` | `apply`, `revert`, the migration, the rules' own tests | pure functions over content and a patch |
| Document store | internal to `DocumentWriter` | `apply`, `revert` | the data and its indexes; knows no rule. Read through `ProjectContent` |

Four rules hold across these seams:

- **Every write is in a transaction and passes the content rules.** Only `DocumentWriter` writes to the
  document. In a running project every `ContentWriter` handed out is the project's `ProjectTransactions`,
  which `Project` wires. Only the migration and tests hold a bare `DocumentWriter`.
- **Event handlers never write, and `ProjectActions` never sees a transaction's patch.** Handlers hold
  `project.transaction` and `ProjectActions`, not a writer. `ProjectActions` can group writes in a
  transaction, which returns nothing to it.
- **`WorldPresentation` updates entities and wires only in `onFlush`.** `adopt` is the exception: it acts
  now. Tiles and whole-stage rebuilds stay outside this flow.
- **No undo mechanics cross the `ProjectActions` seam:** no ghost, ring, tag or undo item. The two undo
  actions take plain data. Undo items calls neither `ProjectActions` nor a writer.

### What each seam offers

All names new in this design are **(proposed)**.

```text
project.transaction(fn) -> applied patch           runs fn; returns what was applied inside this call, composed

undo items                                         applied patch in, Factorio undo item out, and back
  pushModItem(project, player, patch)              a mod item now: a ring entry and a pushed ghost. Nothing if
                                                   the patch is empty
  addModItemPart(project, player, patch)           one event's patch of a gesture that spans events
  pushModItemParts(player)                         a mod item from the parts, composed
  tagFactorioItem(project, player | nil, patch)    a tag for each entity the patch deletes, attached to
                                                   Factorio's own item once that item exists
  readEcho(luaEntity, tags)                        nil, or the data an echo carries: a mod item's patch, or a
                                                   deleted entity's tag

ProjectActions                                     one action per event, as today; none returns an undo record
  onEntityCreated(luaEntity, stage, player | nil)  returns whether it replaced a preview
  onGestureUndone(patch, epoch, player)            reverts a mod item's patch; notifies what was refused or
                                                   merged, or that the epoch is stale
  onEntityRestored(luaEntity, stage, restored)     adds an entity with a given id, staged data and wires, and
                                                   adopts luaEntity. False when stage is not the entity's first
                                                   stage, the epoch is stale or the add is refused: an ordinary
                                                   build follows

ContentWriter
  apply(intent patch) -> result                    writes the intent through the content rules
  revert(applied patch) -> result                  writes the inverse; merges where the content has changed
  newEntityId()

ProjectWriter                                      ContentWriter, plus what only ProjectActions says
  adopt(entity, stage, luaEntity)                  luaEntity is the world entity of (entity, stage). Acts now
  markDirty(entity, stage?, rebuild?)              the world at (entity, stage) may not match the content
  markMissing(entity, stage)                       the world entity at (entity, stage) is gone and stays gone
  transaction(fn)                                  groups writes; returns nothing
  flush()                                          flushes now, inside a transaction. Temporary

WorldUpdater
  adopt(entity, stage, luaEntity)                  records the association; returns whether it changed
  onFlush(applied, deleted, marks)                 everything since the last flush, in one call
```

Two kinds of patch cross the `ContentWriter` seam:

| | Who makes it | Holds |
| - | ------------ | ----- |
| **Intent patch** | The caller | What the caller wants changed. `old` is ignored. Need not be valid on its own |
| **Applied patch** | `apply` and `revert` | What was written: the true `old` on each leaf, no leaf that changes nothing, and every change the rules derived |

`apply` and `revert` return a result:

| Field | Holds |
| ----- | ----- |
| `applied` | The applied patch |
| `refused` | For each entity refused, the reason: `past-last-stage`, `before-first-stage`, `overlap`, `persistent` or `missing` |
| `deleted` | The entities the patch removed. Each object keeps its data |
| `merged` | From `revert` only: the entities it merged |

### Each piece of knowledge has one home

| Kind | What it is | Lives in |
| ---- | ---------- | -------- |
| **Content rule** | Anything that must hold whoever writes. Depends only on the content | `DocumentWriter`'s content rules |
| **Gesture rule** | Depends on where or how the player acted: rotating at a later stage, mining at a later stage, an underground belt's pair | `ProjectActions` |
| **Staged-value encoding** | Which leaf holds a stage's value: `firstValue` or `stageDiffs[stage]`, and the nil placeholder | a staged-value builder |
| **What only the event knew about the world** | Which `LuaEntity` is an entity's world entity, that the world moved away from the content, or that a world entity is gone | `ProjectActions` says it through `ProjectWriter`; `WorldPresentation` acts on it |
| **Which writes are one gesture** | Where a transaction starts and ends, and who owns the gesture's undo item | the event handler |
| **Undo mechanics** | What an undo item can carry, when it can be written, and how its echo is read | undo items |

A staged-value builder is a pure function from `(entity, stage, property, value)` to an intent patch. It
reads the entity and enforces nothing. A caller uses a builder to write an intent patch, then calls `apply`
itself. What replaces today's mutators:

| Today's mutator | The caller now writes |
| --------------- | --------------------- |
| Add, delete, set first or last stage, position, direction, wires, stage properties | A patch literal. Folding, trimming and wire removal are content rules |
| Set a property, value or upgrade at a stage; reset; move down | A patch from a staged-value builder. Minimal diffs are a content rule |

### Entities have ids, and wires are stored once

- An entity's id is an integer, unique in its project, increasing and never reused.
- Wires are one set for the project. Each wire is one key that names both ends, lower `(id, connector)`
  pair first. The two ends cannot disagree.
- The **epoch** is a number on the project's content. Stage insert, merge and discard advance it. Undo
  entries and deletion tags record it, and one from an older epoch is not applied.

### A patch mirrors the document, with a leaf at each changed value

- Containers hold containers; an atomic value is replaced by `{old?, new?}`. A missing side means the key is
  absent.
- Writing a patch creates missing containers and removes containers it leaves empty.
- Atomic values are never mutated, only replaced. Patches and live data share them by reference.
- Patches stay in `storage` and never enter a tag, so they need no encoding: the nil placeholder keeps its
  identity.

### `apply` makes the result valid: it derives, refuses, or raises an error

| Content rule | What `apply` does |
| ------------ | ----------------- |
| A wire has both ends | **Derive.** Deleting an entity removes its wires. A wire added with a missing end is dropped |
| Stage diffs and stage properties lie inside the stage range | **Derive.** A diff at or below `firstStage` folds into the first value. Anything above `lastStage`, and a stage property below `firstStage`, is dropped |
| Stage diffs are minimal | **Derive.** A diff entry equal to the value before it is removed, and so is an empty container |
| A movable entity (rolling stock, vehicle) has one stage | **Derive.** `lastStage` follows `firstStage` |
| `firstStage <= lastStage` | **Refuse**: `past-last-stage` or `before-first-stage` |
| No two compatible entities overlap in stages at one position | **Refuse**: `overlap` **(proposed; open question 1)** |
| A persistent entity (`space-platform-hub`) starts at stage 1 and has no last stage | **Refuse**: `persistent` |
| Required fields are present; anything else | **Error**: the caller has a bug |

```text
intent    { entities: { [7]: { firstStage: {new: 5} } } }
applied   { entities: { [7]: { firstStage: {old: 2, new: 5},
                               firstValue: { recipe: {old: "gear", new: "pipe"} },      -- derived
                               stageDiffs: { [3]: { recipe: {old: "pipe"} } } } } }     -- derived

intent    delete entity 7
applied   { entities: { [7]: every leaf with `old` only },
            wires:    { "7:1:9:1": {old: true} } }                                      -- derived
```

- A caller never lists derived changes such as wire removals or folded diffs.
- An entity's part of a patch is refused whole. Each wire is its own unit.
- Derived changes are in the applied patch, so its inverse is exact. On an entity nobody touched since, the
  rules find nothing more to do.
- Paste and import can hand over diffs outside the stage range or not minimal (finding 1, rules 3 and 4).
  The rules clean them on the way in. The migration runs the same rules over existing data.

### A transaction composes what was applied, and the world is flushed when it ends

A **transaction** is a group of writes to one project that reach the world together. It is not atomic: a
refused entity does not stop the rest, and nothing is rolled back if `fn` raises. There is one kind, used
by event handlers, by `ProjectActions` and by undo.

```text
project.transaction(() => {        -- opened by an event handler
  writer.apply(a)
  writer.transaction(() => {       -- opened by ProjectActions; joins the outer one, flushes nothing
    writer.apply(b)
    writer.markDirty(entity, 3)
    writer.apply(c)
  })
})                                 -- returns a, b, c composed; the world is flushed here, once:
                                   --   onFlush(that patch, the entities it deleted, [entity dirty at 3])
```

| Rule | Why |
| ---- | --- |
| A transaction opened inside another joins it, and only the outermost end flushes | An event handler opens the transaction for a gesture. `ProjectActions` opens one where a sequence must reach the world together, so an action called from the UI or a test behaves the same |
| A write or mark outside any transaction is its own transaction | No caller can leave the world behind the content |
| A write raised during a flush starts a new transaction | `WorldPresentation` destroys entities while it updates, which can raise events into the handlers |
| A transaction never spans events | Factorio and the player see the world between events. So a transaction holds nothing when the game saves |

- A **flush** brings the world up to date with everything applied and marked since the last flush.
  `ProjectTransactions` holds the marks without reading them.
- A gesture is one transaction, or several when it spans events.
- Inside a transaction the world is as of the last flush. `getWorldEntity` returns an adopted `LuaEntity` at
  once, but that entity's state may not match the content yet.
- **`flush()` inside a transaction is temporary.** It is for code that reads the world between two writes.
  Two cases remain: adding an entity, which reads the wires Factorio connected by itself, and rotating an
  underground belt, which reads its world neighbour. The aim is that a content update depends on nothing in
  the world beyond the entity or data passed in, and `flush()` is then removed.

### `ProjectActions` decides, applies through one function, and adds the gesture's own feedback

```text
onSendToStageUsed(luaEntity, fromStage, toStage, player):
  entity = the project entity for luaEntity               -- lookup and gesture rules, as today
  result = apply({ entities: { [entity.id]: { firstStage: { new: toStage } } } }, player, fromStage)
  if result moved it down: show "<<"                      -- this gesture's own feedback

apply(intent, player, stage) -> result:                   -- internal; revert(patch, player) is the same
  result = writer.apply(intent)
  for each entity refused: notify the player by reason
  for each entity whose intent was not applied in full: writer.markDirty(entity, stage)
  return result
```

Every write `ProjectActions` makes goes through `apply` or `revert`. What each side owns:

| Feedback | Decided by | From |
| -------- | ---------- | ---- |
| A content rule refused the write: past the last stage, before the first stage, overlap | `apply` | the refusal reason |
| A gesture rule rejects the action: rotate at a later stage, build in a different direction, an upgrade that would change an underground's pair | the action, before any write | the event stage, or a second entity |
| The write succeeded: `>>`, `<<`, "moved from stage X", "already at first stage", or nothing | the action, after `apply` | the result and the gesture. The same `firstStage` change gets different feedback per gesture |

- Today's checks before a stage move become refusals. "Updated" is a non-empty applied patch; "no change"
  is an empty one.
- **An intent that was not applied in full marks the entity dirty (proposed).** The world shows what the
  player did, and the content did not take all of it: a refusal, a wire dropped for a missing end, or a
  paste that changed nothing.
- No action builds or returns an undo record, and none sees a transaction's patch.
- `ProjectActions` keeps: finding the project entity for a `LuaEntity`, gesture rules, intents that span
  entities (an underground pair), what to tell the world, and notifications.

### `ProjectActions` tells the world what only the event knew: `adopt` acts now, marks wait for the flush

```text
could WorldPresentation work it out in onFlush, from the applied patch and the content?
  yes -> ProjectActions says nothing
  no  -> ProjectActions says it through ProjectWriter
```

| What the event knew | Call | Takes effect |
| ------------------- | ---- | ------------ |
| This `LuaEntity` is the world entity of (entity, stage) | `adopt` | now. `WorldPresentation` records the association and destroys a different entity it replaces, such as the preview. The entity is also marked dirty |
| The world at (entity, stage) may not match the content: a refused rotate, move or upgrade, stripped item requests, the fix tool | `markDirty` | at the next flush: the stage is refreshed |
| The world entity must be made again: mined at a later stage, a refused build over a preview, a train reset | `markDirty` with `rebuild` | at the next flush: the world entity is destroyed, then built |
| The world entity at (entity, stage) is gone and stays gone: it died, or its surface was cleared | `markMissing` | at the next flush: the loss is shown as a preview. A dirty mark would rebuild it |

- **A newly adopted `LuaEntity` is always marked dirty.** Nothing has compared it with the content.
- **`ProjectActions` refreshes nothing after its own writes.** `onFlush` works that out from the patch,
  including an underground belt's pair.
- **`markMissing` replaces today's direct `deleteEntityAtStage`,** so the loss now shows at the flush.
- **Tiles are out of scope** and keep their direct calls. They are meant to go through a transaction the
  same way later.
- **Whole-stage operations** (rebuild a stage, rebuild all stages, disable or enable a stage's entities)
  belong to `WorldPresentation` alone and stay outside this flow.

### `WorldPresentation` updates once per flush, from the patch and the marks

| In the flush | Reaction |
| ------------ | -------- |
| Entity added | build it in stages 1 to last. A stage with an adopted `LuaEntity` is updated, not built |
| Entity deleted | destroy its world objects |
| `lastStage` leaf | create or destroy the stages in between |
| Any other entity leaf | update from the lowest stage affected |
| Wire leaf | update wires of both ends |
| Dirty mark | refresh that stage, or every stage, unless a row above already covers it. With `rebuild`, destroy the world entity first |
| Missing mark | show a preview at that stage; do not rebuild |
| An underground was updated | refresh its pair. If its world neighbour is not its pair in the content, refresh that neighbour too |

- **A deleted entity keeps its data.** `onFlush` reads a deleted entity's stages to remove its world
  objects.
- **Add, then adopt, in one transaction.** `apply` creates the `ProjectEntity`, and `adopt` then binds the
  player's `LuaEntity` to it. Outside a transaction the add would flush first and build a duplicate.
- **A write that changes nothing flushes nothing,** unless the entity was marked.

### A handler passes each transaction's patch to undo items by who owns the undo item

A gesture is not a module. It is the handler's transaction, and the handler decides what happens to the
applied patch. The handler says who owns the gesture's undo item, because the patch cannot: a force delete
and a mine apply the same patch.

A patch becomes a Factorio undo item in one of these ways:

| Carrier | Patch complete | Item written | Call |
| ------- | -------------- | ------------ | ---- |
| Mod item: a ghost and a ring entry holding the whole patch | this event | now | `pushModItem` |
| Mod item | this event | after the event | `pushModItem`, `afterEvent` |
| Mod item | after several events | at the last one | `addModItemPart`, then `pushModItemParts` |
| Factorio's item: a tag per deleted entity | this event | when the item exists | `tagFactorioItem` |
| None | | | the patch is dropped |

Every event takes one of five paths:

```text
event -> handler
  tryHandleEcho(entity, tags, player)                      -- first, in every build handler
    echo = readEcho(entity, tags)
    a mod item's ghost  -> actions.onGestureUndone(patch, epoch, player)        undo of a mod-owned gesture
    a bp100Deleted tag  -> actions.onEntityRestored(entity, stage, restored)    undo of a delete
                           the applied patch is dropped
  otherwise: patch = project.transaction(() => actions.onX(...))
    mod-owned        pushModItem(patch)         -> a ring entry and a pushed ghost item
    Factorio-owned   tagFactorioItem(patch)     -> a tag per deleted entity, attached later
    not declared     no transaction opened      -> dropped; Factorio's item undoes it by echo
```

- **`tryHandleEcho` is on the handler side.** Undo items only reads the echo; the handler dispatches it to
  an action, so both replays go through `ProjectActions` and its notifications.
- **Each of the first four paths is one transaction.** An event that declares nothing has only the
  transactions `ProjectActions` opens.
- **An undo or redo is never declared.** Factorio raises one echo event per action in the undo item, and
  each is handled in its own transaction. An echo that carries no mod data takes the lower paths, like a
  live event: the echo of an undone build is a delete, so its handler calls `tagFactorioItem`.
- **`tagFactorioItem` is called per event, not per gesture.** The deconstruction planner over ten entities
  is one gesture and one undo item, with ten calls. Factorio's item groups them. Only handlers that can
  delete an entity call it.
- **A gesture has one undo item**, with two exceptions: a mod-owned gesture with an empty patch has none,
  and a build over a preview has two.

| | Mod-owned gesture | Factorio-owned gesture |
| - | ----------------- | ---------------------- |
| Which | mod tool or GUI stage change, force delete | mine, deconstruct; undo of a build; redo of a mine |
| Undo item | the mod pushes a hidden ghost, as today | Factorio's own; a ghost would add a second item |
| What is stored | the whole applied patch, in the 100-entry `undoEntries` ring per player in `storage` | one `bp100Deleted` tag per deleted entity, on its `removed-entity` action. The echo undoes the rest |
| Player | known | may be `nil`; found from a later event |
| Echo on undo | the ghost is built | the entity is built, carrying the tag |
| The action then | `onGestureUndone`: reverts the patch | `onEntityRestored`: applies an add patch |

- Both replays end in the content rules, so a wire with a missing end and a taken position are handled once.
- Everything else Factorio undoes (rotate, upgrade, settings paste, wires) behaves as today: the **echo**
  runs through the normal event handlers.
- A build over a preview is both kinds. Factorio owns the build's item, and the change to the entity that
  was already there needs a mod-owned one. The handler calls `pushModItem` only when `onEntityCreated`
  reports that it replaced a preview.

What the player can notice:

| Case | Today | New |
| ---- | ----- | --- |
| Mine an entity, then build it again by hand | staged data comes back | **it does not; only undo restores it** (agreed) |
| Undo a mod gesture after a stage was inserted or deleted | runs with stale stage numbers | nothing applied **(proposed)** |
| Existing settings remnants | kept until revived or cleaned up | deleted by the migration **(proposed)** |

**(proposed)** The player gets one notification per undo if anything was refused or merged. Messages
specific to a gesture, such as "moved back to stage", are dropped.

### `revert` merges where the content has changed

`revert(applied)` applies the inverse. In the inverse, each leaf carries two values: the one the gesture
left, which `revert` expects to find, and the one undo wants.

```text
revert, per entity:
  the gesture added it                      -> delete it, even if edited since
  it is gone, and the patch only changes it -> refuse: missing
  every expected value matches              -> write the inverse through the rules           -- the common case
  otherwise merge:
    left   = cur with each leaf set to what the gesture left there
    wanted = cur with each leaf set to what undo wants there        -- both passed through the derive rules
    stage bounds, position, direction, stage properties:
        leaf by leaf: wanted's value if cur still equals left; else cur's
    staged value: for each stage s in the merged range, each property:
        wanted(s) if s is outside cur's range or cur(s) equals left(s); else cur(s)
    write the merged entity through the rules; report it as merged

revert, per wire: add or remove it if that still applies; the rules drop a wire with a missing end
```

- The merge compares **stage values**, the resolved value at each stage, never single diff leaves. Applying
  only the diff leaves that match would move a later edit to the wrong stage.
- `revert` writes through the rules, so an inverse that is no longer valid as written is made valid, not
  skipped.

| Case | Result |
| ---- | ------ |
| Undo straight after the gesture | exact |
| Undo a stage move that folded or dropped diffs | diffs restored |
| Lower first stage 5 → 2, edit at stage 3, undo | first stage back to 5; the edit folds into the first value, as a move by hand does |
| Raise first stage 2 → 5 (folds the stage-3 diff), edit that property at stage 5, undo | stages 2 to 4 get their old values; stage 5 on keeps the edit |
| Undo a force delete; a wire's other end is gone | that wire dropped |
| Undo a force delete; the position is taken | refused: `overlap` |
| Undo a stage move of an entity mined and built again by hand | refused: `missing` (new id). After undoing the mine, it works |
| Undo after a stage was inserted or deleted | `revert` is not called: `onGestureUndone` finds the entry's epoch stale |

### A deleted entity's staged data travels in Factorio's undo tag

Today a settings remnant keeps a deleted entity's stage diffs and cross-stage wires so that undo can bring
them back. A tag holds both instead. `removed-entity` is the one action whose tags Factorio passes to
`on_built_entity` when it is undone (finding 6).

```mermaid
sequenceDiagram
    participant F as Factorio
    participant H as event handlers
    participant A as ProjectActions
    participant U as undo items
    F->>H: on_player_mined_entity
    H->>A: project.transaction: onEntityDeleted
    H->>U: tagFactorioItem(project, player, patch)
    Note over U: encode a tag per entity the patch deletes, hold it in storage
    F->>F: push [removed-entity]
    F->>U: end of tick
    U->>F: find the action, set_undo_tag("bp100Deleted", tag)
    Note over F: later, the player presses undo
    F->>H: on_built_entity { entity, tags }
    H->>U: readEcho(entity, tags)
    U-->>H: the tag's data
    H->>A: onEntityRestored(entity, stage, restored)
```

- **The tag is encoded from the applied patch.** A delete's applied patch holds every leaf of the entity
  and each wire it removed, so `ProjectActions` builds no tag. A mine at a later stage deletes nothing and
  so yields no tag.
- **A tag is encoded for every entity a Factorio-owned gesture deletes**, with or without stage diffs. A
  restored entity comes back with its old id, so older undo entries still find it. If the tag's id is
  already in use, the entity gets a new id.

The undo item does not exist yet when the mine handler runs (finding 4), so attaching is a separate step.
Undo items registers the later events itself:

| Delete arrives through | Player known from | Attach during | To |
| ---------------------- | ----------------- | ------------- | -- |
| `on_player_mined_entity` | the event | end of tick | undo stack |
| Deconstruction planner in the editor: `script_raised_destroy`, no player | `on_player_deconstructed_area`, which follows it | that event | undo stack, top item |
| Undo of a build: `script_raised_destroy`, no player | `on_undo_applied` | that event | **redo** stack, top item |
| Redo of a mine: `script_raised_destroy`, no player | `on_redo_applied` | that event | undo stack, top item |
| Robot, space platform, another mod | nobody | never | staged data is lost |

- **Matching** uses action type, surface, position and entity name, not action indexes (finding 6). All
  three come from the patch: the surface of the entity's first stage, its position, and its first value's
  name **(proposed; fact 5)**.
- **The last row is accepted (proposed).**
- **Restore.** `tryHandleEcho` returns false if the tag is not for the project at the entity's surface, or
  if `onEntityRestored` returns false: the epoch is stale or the add is refused (`overlap`). The build is
  then treated as an ordinary build.
- `bp100Deleted` is separate from the paste tag `bp100`.
- Outside the editor, undoing a delete leaves a tagged ghost, which is ignored until something revives it.
  `on_robot_built_entity`, `on_space_platform_built_entity` and `script_raised_revive` carry `tags` too, so
  those handlers call `tryHandleEcho` as well.

## Program Design

### File layout

```diff
 src/lib/
+└── patch/
+    ├── schema.ts               Schema, Leaf, PatchOf, schema constructors
+    └── patch.ts                applyPatch, conflicts, invert, compose
 src/entity/
+├── content-schema.ts           contentSchema, EntityData, ContentPatch, EntityId, WireKey
+├── content-rules.ts            pure: derive, refuse, merge
+├── staged-value-patches.ts     pure builders: property, value, upgrade, reset, move down
+├── ContentWriter.ts            the interface: apply, revert, newEntityId, and their results
+├── DocumentWriter.ts           implements ContentWriter: calls the rules, writes the document
 ├── ProjectContent.ts           the document and its queries; mutators, observer and batch removed
 ├── ProjectEntity.ts            data + id + query methods; mutators removed
 └── StagedValue.ts              query half only
 src/project/
+├── ProjectTransactions.ts      implements ProjectWriter: forwards writes, records, flushes
 ├── Project.ts                  transaction(fn); wires the writers and the world
 ├── WorldPresentation.ts        implements WorldUpdater
+├── undo/
+│   ├── undo-items.ts           the interface: patch in, undo item out; readEcho
+│   ├── undo-ring.ts            same ghost and ring as actions/undo.ts; patch entries
+│   └── deletion-tags.ts        encode, attach and read bp100Deleted
 ├── event-handlers/
+│   └── gestures.ts             gesture, factorioGesture, tryHandleEcho: a transaction plus one undo-items call
 └── actions/
-    ├── undo.ts                 moves to undo/undo-ring.ts
-    └── undo-records.ts         EntityUpdateResult and WireUpdateResult move to ProjectActions.ts
```

Imports run one way. Event handlers and the UI import `gestures.ts`, `undo-items.ts` and `Project`.
`undo/` reads a project's id, epoch and stage surfaces, and imports neither `ProjectActions` nor a writer.
`ProjectActions` imports nothing from `undo/`. `ProjectTransactions` imports the `ContentWriter` and
`WorldUpdater` types, and nothing else from the world.

### Signatures at each seam (proposed)

```ts
// ── src/entity/ProjectContent.ts ────────────────────────────────────────── the document, read-only
export interface ProjectContent {
  getEntityById(id: EntityId): ProjectEntity | nil
  allEntities(): ReadonlyLuaMap<EntityId, ProjectEntity> // today: ReadonlyLuaSet<ProjectEntity>
  wiresOf(entity: ProjectEntity): WireConnections | nil
  getEpoch(): number
  // unchanged: hasEntity, findCompatible*, findEntityExact, countNumEntities, computeBoundingBox, tiles
}

// ── src/entity/ContentWriter.ts ───────────────────────────── implemented twice; knows no transaction
export interface ContentWriter {
  newEntityId(): EntityId
  apply(intent: ContentPatch): ApplyResult
  /** Applies the inverse of an applied patch; merges where the content has changed since. */
  revert(applied: ContentPatch): RevertResult
}
export interface ApplyResult {
  readonly applied: ContentPatch
  readonly refused?: ReadonlyLuaMap<EntityId, Refusal>
  /** The entities `applied` removed. Each object keeps its data. */
  readonly deleted?: ReadonlyLuaMap<EntityId, ProjectEntity>
}
export interface RevertResult extends ApplyResult {
  readonly merged?: ReadonlyLuaSet<EntityId>
}
export type Refusal = "past-last-stage" | "before-first-stage" | "overlap" | "persistent" | "missing"

// ── src/entity/DocumentWriter.ts ───────────────── rules and engine; no transaction, no listener, no world
export class DocumentWriter implements ContentWriter {
  readonly content: ProjectContent
  // unchanged, outside the patch path: setTile, deleteTile, insertStage, mergeStage, discardStage
}

// ── src/project/ProjectTransactions.ts ───────────────────────────────────────── one per project
export interface ProjectWriter extends ContentWriter {
  /** Makes `luaEntity` the world entity of (entity, stage), now, and marks it dirty if that changed. */
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): void
  /** The world at (entity, stage) may not match the content. No stage: every stage.
   *  `rebuild`: destroy its world entity and make it again. Handled at the next flush. */
  markDirty(entity: ProjectEntity, stage?: StageNumber, rebuild?: boolean): void
  /** The world entity at (entity, stage) is gone. The next flush shows a preview and does not rebuild. */
  markMissing(entity: ProjectEntity, stage: StageNumber): void
  /** Groups writes: the world is flushed when the outermost transaction ends. */
  transaction(fn: () => void): void
  /** Flushes now, inside a transaction. Temporary: for code that reads the world between two writes. */
  flush(): void
}
export class ProjectTransactions implements ProjectWriter {
  /** As `ProjectWriter.transaction`; also returns the composition of the patches applied inside this call. */
  transaction(fn: () => void): ContentPatch
}
export interface WorldMark {
  readonly entity: ProjectEntity
  readonly stage?: StageNumber
  readonly kind: "dirty" | "rebuild" | "missing"
}
export interface WorldUpdater {
  /** Records the association, now. Returns whether it changed. Does not compare with the content. */
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): boolean
  onFlush(
    applied: ContentPatch,
    deleted: ReadonlyLuaMap<EntityId, ProjectEntity> | nil,
    marks: readonly WorldMark[],
  ): void
}

// ── src/project/Project.ts ──────────────────────────────────── all that event handlers see of writing
transaction(fn: () => void): ContentPatch

// ── src/project/undo/undo-items.ts ────────────────────────────── patch in, undo item out, and back
export function pushModItem(
  project: Project,
  player: PlayerIndex,
  patch: ContentPatch,
  afterEvent?: boolean,
): void
export function addModItemPart(project: Project, player: PlayerIndex, patch: ContentPatch): void
export function pushModItemParts(player: PlayerIndex): void
export function tagFactorioItem(project: Project, player: PlayerIndex | nil, patch: ContentPatch): void
export function readEcho(entity: LuaEntity, tags: Tags | nil): Echo | nil
export type Echo =
  | {
      readonly kind: "undone"
      readonly project: ProjectId
      readonly epoch: number
      readonly patch: ContentPatch
    }
  | { readonly kind: "restored"; readonly project: ProjectId; readonly restored: RestoredEntity }

// ── src/project/event-handlers/gestures.ts ─────────────────────────────────────────── handler side
export function gesture(project: Project, player: PlayerIndex, fn: () => void): void
export function factorioGesture(project: Project, player: PlayerIndex | nil, fn: () => void): void
export function tryHandleEcho(entity: LuaEntity, tags: Tags | nil, player: PlayerIndex | nil): boolean

// ── ProjectActions ──────────────────────────────────────────────── no undo mechanics in its interface
export interface RestoredEntity {
  readonly id: EntityId
  readonly epoch: number
  readonly info: StageInfoExport // always with firstValue; already tag-safe
  readonly wires?: readonly RestoredWire[]
}
export type RestoredWire = readonly [
  thisConnector: defines.wire_connector_id,
  otherId: EntityId,
  otherConnector: defines.wire_connector_id,
]
onEntityDeleted(entity: LuaEntityInfo, stage: StageNumber): void // as today
/** Returns whether it replaced a preview. Today: UndoAction | nil. */
onEntityCreated(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): boolean
onGestureUndone(patch: ContentPatch, epoch: number, byPlayer: PlayerIndex): void
onEntityRestored(entity: LuaEntity, stage: StageNumber, restored: RestoredEntity): boolean
```

Two modules have no signatures yet:

```text
── src/entity/content-rules.ts ───────────────── pure; internal; only DocumentWriter and its tests call it
derive and refuse     (content, intent patch) -> the patch to write, and what was refused
merge                 for revert: the entity as it is now + the inverse patch -> the merged entity

── src/entity/staged-value-patches.ts ───────── pure; beside the seam; reads, enforces nothing
one builder each for: set a property, set a value, apply an upgrade, reset, move down
                      (entity, stage, prop, value) -> intent patch
```

### `ProjectContent` stores each entity object as the data itself

- The object at `entities[id]` is the entity's data with `ProjectEntityImpl`'s metatable. No wrapper, no
  copy.
- The position and wire indexes are updated from the applied patch before `apply` returns.
  `content.wiresOf(entity)` returns today's `WireConnections` type from the wire index.
- `DocumentWriter` holds the `ProjectContent` and is the only code that writes to its tables. How it
  reaches them is open: one class behind two interfaces, or a store interface only `DocumentWriter` imports.
- Stage insert, merge and discard keep their code path and are never part of a transaction. `discardStage`
  returns what it deleted and updated, and `Project.deleteStage` passes that to `WorldPresentation`
  **(proposed)**. Today it travels through `ContentObserver.onStageDiscarded`.

### The patch type is derived from the schema value

The engine needs the schema at run time to know where leaves are. The patch type is derived from the same
value. The type parameters of `atomic`, `numberMap` and `stringMap` exist only in the type.

```ts
// src/lib/patch/schema.ts
export interface Leaf<T> {
  readonly old?: T
  readonly new?: T
}

export interface AtomicSchema<T> {
  readonly kind: "atomic"
  readonly equals?: (a: T, b: T) => boolean // default: deepCompare
}
export interface MapSchema<K extends string | number, V extends Schema> {
  readonly kind: "map"
  readonly value: V
  readonly _key?: K // type only; never set
}
export interface RecordSchema<F extends Fields> {
  readonly kind: "record"
  readonly fields: F
}
export type Schema = AtomicSchema<any> | MapSchema<any, any> | RecordSchema<any>
type Fields = { readonly [field: string]: Schema }

export function atomic<T>(equals?: (a: T, b: T) => boolean): AtomicSchema<T>
export function numberMap<K extends number = number>(): <V extends Schema>(value: V) => MapSchema<K, V>
export function stringMap<K extends string = string>(): <V extends Schema>(value: V) => MapSchema<K, V>
export function record<F extends Fields>(fields: F): RecordSchema<F>

export type PatchOf<S extends Schema> =
  S extends AtomicSchema<infer T>
    ? Leaf<T>
    : S extends MapSchema<infer K, infer V>
      ? { [P in K]?: PatchOf<V> }
      : S extends RecordSchema<infer F>
        ? { [P in keyof F]?: PatchOf<F[P]> }
        : never
```

`EntityData` stays hand-written, because it is generic in the entity type and a schema value cannot express
that.

```ts
// src/entity/content-schema.ts
export type EntityId = number & { _entityIdBrand: never }
export type WireKey = string & { _wireKeyBrand: never } // "<idA>:<connectorA>:<idB>:<connectorB>"
export interface EntityData<T extends Entity = Entity> {
  readonly firstStage: StageNumber
  readonly lastStage?: StageNumber
  readonly position: Position
  readonly direction: defines.direction
  readonly firstValue: T
  readonly stageDiffs?: StageDiffs<T>
  readonly stageProperties?: StagePropertiesData
}

export const entitySchema = record({
  firstStage: atomic<StageNumber>(),
  lastStage: atomic<StageNumber>(),
  position: atomic<Position>(),
  direction: atomic<defines.direction>(),
  firstValue: stringMap()(atomic<unknown>()),
  stageDiffs: numberMap<StageNumber>()(stringMap()(atomic<unknown>(diffValueEquals))),
  stageProperties: record({
    unstagedValue: numberMap<StageNumber>()(atomic<UnstagedEntityProps>()),
    excludedFromBlueprints: numberMap<StageNumber>()(atomic<true>()),
  }),
})
export const contentSchema = record({
  entities: numberMap<EntityId>()(entitySchema),
  wires: stringMap<WireKey>()(atomic<true>()),
})
export type EntityPatch = PatchOf<typeof entitySchema>
export type ContentPatch = PatchOf<typeof contentSchema>
```

Stage diffs need their own equality function, `diffValueEquals`, because `deepCompare` treats the nil
placeholder `{}` as equal to any empty table (finding 14).

The engine is four pure functions that know nothing of the project:

```ts
// src/lib/patch/patch.ts
/** Writes into `data`; returns the patch as written: true `old` on each leaf, no no-op leaf. */
export function applyPatch<S extends Schema>(schema: S, data: object, patch: PatchOf<S>): PatchOf<S>
/** True when some leaf's `old` differs from `data`. With nil `data`, every `old` must be absent. */
export function conflicts<S extends Schema>(schema: S, data: object | nil, patch: PatchOf<S>): boolean
export function invert<S extends Schema>(schema: S, applied: PatchOf<S>): PatchOf<S>
/** `first` then `second`; drops leaves that end up changing nothing. */
export function compose<S extends Schema>(schema: S, first: PatchOf<S>, second: PatchOf<S>): PatchOf<S>
```

### `ProjectTransactions` keeps one patch per open transaction and one set of pending work

```ts
// src/project/ProjectTransactions.ts
class ProjectTransactions implements ProjectWriter {
  constructor(writer: ContentWriter, world: WorldUpdater)
  /** One composed patch per open `transaction` call, innermost last. */
  private open: ContentPatch[]
  /** Since the last flush. */
  private pending: { applied: ContentPatch; deleted?: LuaMap<EntityId, ProjectEntity>; marks: WorldMark[] }
}
```

```text
apply(intent):                                   -- revert is the same
  if open is empty: run this call inside transaction(); return its result
  result = writer.apply(intent)
  compose result.applied into the innermost open patch and into pending.applied
  add result.deleted to pending.deleted
  return result

transaction(fn):
  push an empty patch on open;  fn();  mine = pop it
  if open is not empty: compose mine into the patch below it;  return mine
  flush();  return mine

adopt(entity, stage, luaEntity):
  if world.adopt(entity, stage, luaEntity): markDirty(entity, stage)

markDirty(entity, stage, rebuild), markMissing(entity, stage):
  if open is empty: run this call inside transaction()
  append to pending.marks

flush():                                         -- at the outermost end, or called inside a transaction
  taken = pending;  pending = empty              -- first: the flush can raise events that write
  if taken is not empty: world.onFlush(taken.applied, taken.deleted, taken.marks)
```

- `ProjectTransactions` holds no rule except one line: an adoption that changed something is marked dirty.
  It never reads a mark.
- `pending.deleted` keeps an entity that was added and deleted since the last flush, so a `LuaEntity` it
  adopted is still destroyed.
- `open` is restored if `fn` raises, as today's `batch` does. Writes already applied stay.
- `Project.ts` creates the `DocumentWriter` and the `ProjectTransactions`, where `ProjectActions` and
  `WorldPresentation` are wired today (`src/project/Project.ts:120`). It hands the `ProjectTransactions` to
  `ProjectActions` as a `ProjectWriter`, and to paste and import as a `ContentWriter`. `Project.transaction`
  forwards to it. `open` and `pending` are empty whenever the game can save.

### Each direct world write in `ProjectActions` becomes a call on `ProjectWriter`, or nothing

PA is `src/project/actions/ProjectActions.ts`, and UG is `src/project/actions/underground-belt-actions.ts`.

| Today | Sites | Becomes |
| ----- | ----- | ------- |
| `replaceWorldOrPreviewEntity` | PA:90, 154, 263, 288, 812 | `adopt` |
| `refreshEntity`, `refreshAllEntities`, `resetUnderground`, where the world moved and the content did not: a refused rotate, move or upgrade, stripped item requests, the fix tool, a vehicle reset, a new chunk | PA:95, 359, 379, 495, 502, 661, 848; UG:41, 45, 86, 129-130 | `markDirty`, most of them inside the internal `apply` |
| `rebuildEntity`, `rebuildAllEntitiesTogether`: mined at a later stage, a refused build over a preview, train reset, the platform hub | PA:105, 179, 668, 670, 813 | `markDirty` with `rebuild` |
| `refreshEntity` on an underground's pair after a write | UG:58, 132, 134, 181 | nothing: `onFlush` refreshes the pair of each underground the patch changed |
| `refreshEntity` when an underground's world neighbour is not its pair in the content | PA:435, UG:155 | nothing: `onFlush` checks each underground it updated |
| `deleteEntityAtStage`: the entity died, or the surface was cleared | PA:517, 826 | `markMissing` |
| `updateTiles` | `tile-actions.ts` | unchanged, direct; out of scope |
| `rebuildStage` | PA:978 | unchanged, direct; a whole-stage operation |

- `adopt` changes one case: today a paste onto an entity whose stage move is refused adopts at PA:263 and
  never refreshes, so the world entity keeps its pasted state.
- A paste onto a later stage that changes nothing relies on the observer notification today. The internal
  `apply` marks it dirty, because its intent was not applied in full.

Four reads of the world follow a write today (finding 2, and `build-events.ts:45`):

| Read | Today it needs | Becomes |
| ---- | -------------- | ------- |
| PA:162, `saveWireConnections` after an add | the world entity at the last stage, with the wires Factorio connected by itself | a `flush()` between the add and the read |
| PA:425, an underground's world neighbour after a rotate, which the action may then add to the project | the updated world entity | a `flush()` between the rotate and the read, until the underground cases stop reading the world |
| UG:150 and 153, an underground's world neighbour after an update, only to refresh it | the updated world entity | part of `onFlush` |
| `build-events.ts:45`, `getWorldEntity` when the pasted entity was replaced | the replacement | the handler's transaction covers both actions, so the pasted entity is still valid for the second |

### The internal `apply` gathers refusal feedback and dirty marks

```text
ProjectActions.apply(intent, player, stage) -> ApplyResult:      -- revert(patch, player) is the same
  result = writer.apply(intent)
  for each (id, reason) in result.refused: notify the player at that entity, by reason
  for each entity in intent whose leaves are not all in result.applied: writer.markDirty(entity, stage)
  return result
```

| Reason | Message today | Shown today at |
| ------ | ------------- | -------------- |
| `past-last-stage` | "Cannot move entity past last stage" | PA:265, 867, 882, 919 |
| `before-first-stage` | "Cannot deconstruct entity at first stage" | PA:265, 930 |
| `overlap` | "This move will intersect an identical entity in another stage" | PA:265, 867, 882, 919, 930 |
| `persistent` | none | |
| `missing` | new: only `revert` refuses with it | |

The six `notifyIfMoveError` call sites become this one table. Open question 6 covers the two reasons whose
message does not fit every gesture.

Feedback that stays in the action, because the result alone does not decide it:

| Feedback | Site | Needs |
| -------- | ---- | ----- |
| `>>` on bring to stage | PA:870 | the gesture |
| `<<` on send to stage | PA:885 | the stage the player acted from, which can differ from the old `firstStage` |
| "moved from stage X" on a manual move and on a build over a preview | PA:109, 906 | the gesture |
| "already at first stage", on a manual move only | PA:917 | the gesture; other gestures stay silent on an empty patch |
| "cannot rotate" | PA:360; UG:51, 87 | the event stage, and for an underground its pair's first stage. Decided before any write |
| "cannot build in a different direction" | PA:129 | the event's `LuaEntity` and the entity already there. Decided before any write |
| "upgrading this will change the underground pair" | UG:118, 136 | the pair before and after. Decided before any write, where today the upgrade is applied and then taken back |

### `WorldPresentation.onFlush` destroys first, then updates

- **Order (proposed).** Destroy everything deleted or marked `rebuild`, then update entities, then wires,
  then highlights. `rebuildAllEntitiesTogether` does this for a train today.
- **Undergrounds.** A dirty refresh also flips an underground back when its type does not match, as
  `resetUnderground` does today.
- **A deleted entity keeps its data.** `WorldPresentation.deleteUndergroundBelt` reads the entity's stages
  after the delete. `DocumentWriter` removes the object from its tables and leaves the object's fields
  intact.
- **`worldUpdatesBlocked`** makes `onFlush` skip its updates, as it makes the observer callbacks skip theirs
  today. `ResyncWithWorldTask` sets it and calls `rebuildStage` afterwards.

### Adding an entity flushes once inside its transaction

```text
ProjectActions.addNewEntity(luaEntity, stage, ...):
  writer.transaction:
    id = writer.newEntityId()
    result = apply(add patch for id, read from luaEntity)
    if refused: return nil
    entity = content.getEntityById(id)
    writer.adopt(entity, stage, luaEntity)
    writer.flush()                                    -- builds the world entities of the other stages
    saveWireConnections(entity, stage, last stage)    -- reads the world; applies wire leaves
  return entity
```

The wires Factorio connects by itself at the last stage exist only once the world entity is built there
(`src/entity/wires.ts:94`). `onEntityRestored` does the same. The underground rotate at PA:425 is the only
other `flush()` inside a transaction.

### A Factorio-owned gesture turns its deletes into tags and attaches them later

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
tagFactorioItem(project, player, patch):
  for each entity the patch deletes:
    tag = { version, project, epoch, id,
            info:  its `old` leaves in export form,
            wires: the wire keys the patch removed that name it }
    append { surface of its first stage, position, firstValue.name, player, tag } to untaggedDeletions
  if untaggedDeletions was empty and is not now: schedule endOfTick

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

- `untaggedDeletions` is in `storage`, so a save between the delete and the delayed event loses nothing.
- The depth of 5 covers other items pushed before the delayed event runs, which can be in the next tick.
- `toBeFastReplaced` gains the player index, because `clearToBeFastReplaced` can turn it into a delete and
  must pass the player to `factorioGesture`.
- When two wired entities are deleted together, the first one deleted holds their wire, and undo restores
  that one last.

The four call sites of `onEntityDeleted` change the same way (`build-events.ts`, `blueprint-paste.ts`,
`shared-state.ts`):

```diff
-  stage.actions.onEntityDeleted(entity, stage.stageNumber)
+  factorioGesture(stage.project, player, () => stage.actions.onEntityDeleted(entity, stage.stageNumber))
```

### The handler-side helpers are a transaction plus one undo-items call

```text
-- src/project/event-handlers/gestures.ts
gesture(project, player, fn):          pushModItem(project, player, project.transaction(fn))
factorioGesture(project, player, fn):  tagFactorioItem(project, player, project.transaction(fn))

tryHandleEcho(entity, tags, player):
  echo = readEcho(entity, tags)
  if echo == nil: return false
  if echo.kind == "undone":
    project = getProjectById(echo.project)
    if project != nil: project.actions.onGestureUndone(echo.patch, echo.epoch, player)
    return true
  stage = the stage at entity's surface
  if stage == nil or stage.project.id != echo.project: return false
  return stage.actions.onEntityRestored(entity, stage.stageNumber, echo.restored)
```

```text
-- src/project/undo/undo-items.ts
readEcho(entity, tags):
  if entity is the undo-reference ghost:              -- ghost and ring lookup as today
    entry = take the ring entry at the ghost's index;  destroy the ghost
    return { kind: "undone", project, epoch, patch } from entry
  tag = tags.bp100Deleted
  if tag == nil or tag.version is not current: return nil
  return { kind: "restored", project: tag.project, restored: tag }
```

```text
ProjectActions.onGestureUndone(patch, epoch, player):
  if epoch != content.getEpoch(): notify that nothing was applied; return
  result = revert(patch, player)                      -- the internal one: notifies refusals
  if anything was merged: notify

ProjectActions.onEntityRestored(luaEntity, stage, restored):
  if restored.epoch != content.getEpoch() or restored.info.firstStage != stage: return false
  writer.transaction:
    result = writer.apply(add patch: dataFrom(luaEntity, restored.info), restored.id if unused, restored.wires)
    if refused: return false
    writer.adopt(the new entity, stage, luaEntity)
    writer.flush();  saveWireConnections(...)          -- as addNewEntity does
  return true
```

`ProjectActions` checks the epoch in both actions **(proposed)**. The epoch belongs to the content, and a
stale mod item needs a notification, which is `ProjectActions`' to give. `onEntityRestored` calls
`writer.apply` directly, so a refused restore shows no message and becomes an ordinary build.

```diff
 // build-events.ts, on_built_entity
   const { entity } = e
   if (!entity.valid) return
-  const innerName = getInnerName(entity)
-  if (innerName == Prototypes.UndoReference) {
-    return onUndoReferenceBuilt(e.player_index, entity)
-  }
+  if (tryHandleEcho(entity, e.tags, e.player_index)) return
```

`on_robot_built_entity`, `on_space_platform_built_entity` and `script_raised_revive` make the same call
before `luaEntityCreated`.

### A mod-owned gesture is declared by its handler

```ts
// src/project/undo/undo-ring.ts
interface UndoEntry {
  readonly project: ProjectId
  readonly epoch: number
  readonly patch: ContentPatch
}
```

The ghost and the ring stay as they are in `actions/undo.ts`. The entry changes:

```diff
 gesture
-  record { handlerName, data: { actions, entity, oldStage } }
+  patch = project.transaction(fn); record { project, epoch, patch }

 undo
-  find the entity, or a similar one; run the opposite user action
+  actions.onGestureUndone(patch, epoch, player)       -- its own transaction; the world is flushed at its end
```

Most handlers get shorter:

```diff
 // src/project/event-handlers/selection-tools.ts
-  const undoActions: UndoAction[] = []
-  for (const entity of event.entities) {
-    const undoAction = actions.onEntityForceDeleteUsed(entity, stageNumber, event.player_index)
-    if (undoAction) undoActions.push(undoAction)
-  }
-  registerGroupUndoAction(undoActions)
+  gesture(stage.project, event.player_index, () => {
+    for (const entity of event.entities) actions.onEntityForceDeleteUsed(entity, stageNumber, event.player_index)
+  })
```

Two gestures open the transaction themselves:

```ts
// build over a preview (build-events.ts). An ordinary build records nothing: Factorio already undoes it
let replaced = false
const patch = stage.project.transaction(() => {
  replaced = stage.actions.onEntityCreated(entity, stage.stageNumber, playerIndex)
})
if (replaced) pushModItem(stage.project, playerIndex, patch, true) // after this event, as today

// filtered stage-move tool (selection-tools.ts): one on_marked_for_deconstruction per entity
addModItemPart(project, playerIndex, project.transaction(() => /* the tool's action on one entity */))
// then on_player_deconstructed_area
pushModItemParts(playerIndex)
```

Undo items holds the composed parts in `storage` between the events.

### Removed

- Settings remnants: `isSettingsRemnant` and its guards, the two observer callbacks, the remnant highlight,
  `makeEntitySettingsRemnant`, `reviveEntity`, `tryReviveSettingsRemnant`, the GUI branch, and
  `onTryFixEntity`'s `deleteSettingsRemnants` parameter. They span seven source files.
- `undo-records.ts`, `UndoHandler`, `UndoAction` and every action return value of that type, `_undoGroup`,
  the `userX` / `userXWithUndo` pairs, `findCompatibleEntityForUndo`,
  `EventHandlerState.accumulatedUndoActions`.
- The `StageMoveResult` codes, which become refusal reasons, and `notifyIfMoveError`.
- `ContentObserver`, `setObserver`, and `beginBatch`, `endBatch` and `batch` on the content.
- From `WorldPresenter`: `replaceWorldOrPreviewEntity`, `refreshEntity`, `refreshAllEntities`,
  `rebuildEntity`, `rebuildAllEntitiesTogether`, `resetUnderground`, `deleteEntityAtStage`. What stays is
  tiles and the whole-stage operations. From `underground-belt-actions.ts`: `updatePair`, the neighbour
  checks at UG:150-155, and the upgrade that is applied and then taken back (UG:107, 118), which becomes a
  check before the write.
- The entity and wire mutators of `MutableProjectContent`,
  `InternalProjectEntity`, `_asMut()`, the mutating half of `StagedValue`, the `wireConnections` field,
  `syncIngoingConnections`, `removeIngoingConnections`, `_assertCorrect`.
- Two fields that are not entity data: `_next` moves into the position index, and `isNewRollingStock`
  becomes a set of entity ids in `EventHandlerState`.

### Migrations

See `agent-docs/Migrations.md`.

| Part | Change |
| ---- | ------ |
| 1 | Delete settings remnants and their world objects. Give every entity an id, key `entities` by id, set `nextEntityId` and `epoch` |
| 2 | Build `wires` and its index from `wireConnections`, then drop that field. Rebuild the position index without `_next`. Run the derive rules over every entity. Create each project's `DocumentWriter` and `ProjectTransactions` |
| 3 | Clear `undoEntries`. Old ghosts still on Factorio's stack find no entry and are ignored, as today |

### Tests

| What can be wrong | Test |
| ----------------- | ---- |
| Engine functions | property tests on generated data: applying `invert` restores the data; `compose` equals applying in turn |
| Each content rule | pure: content before + intent -> applied patch and refusals, no game |
| `revert` | applying then reverting restores the content; one test per row of the case table |
| Staged-value builders | entity + wish -> content after `apply`. Assert on the state, not the patch |
| `DocumentWriter` | indexes, a deleted object keeping its data. Assert on the returned patch |
| `ProjectTransactions` | over a real `DocumentWriter`, with a recording `WorldUpdater`: nested transactions and their patches, a write outside a transaction, `flush` inside one, a write raised during a flush, an adoption marked dirty |
| `WorldPresentation.onFlush` | each row of the reaction table; a dirty mark already covered by the patch does no second update; an adopted `LuaEntity` is updated in place; a missing mark is not rebuilt |
| `ProjectActions`' internal `apply` | one test per refusal reason: the message, and the entity marked dirty |
| What `ProjectActions` tells the world | each refusal and each adoption leaves the world entity matching the content, through the integration tests |
| Undo items | a patch in, then `get_undo_item`; a fake echo in, the data out. Needs no project writes |
| Encoding a tag | pure: applied delete patch -> tag; decoding it gives the same entity and wires |
| Attaching tags | mine with `player.mine_entity`, then read `get_undo_item`. Runs on released Factorio |
| `tryHandleEcho` | with a stub `ProjectActions`: each echo kind reaches its action; a tag for another project is an ordinary build |
| Restoring from a tag | raise a fake `on_built_entity` with the tag; check staged data, id and wires, and each ordinary-build case |
| Mod undo | today's `undo-redo.test.ts` cases through `_simulateUndo`, plus folded diffs, wires, taken position, changed epoch |
| Paste with unchanged content | the world entity at a later stage ends up correct |
| The real undo and redo cycle | by hand before release; automated once Factorio can trigger undo from a script |

`ProjectEntity.test.ts` works on entities outside any content, through `newProjectEntity`. A test helper
that creates a content with one entity replaces it there. Tests for `src/project/undo/` go in
`src/test/project/undo/`.

## Patterns to Follow

- **Logic that moves into the content rules**: folding and trimming in `moveFirstStageUp` and
  `moveLastStageDown` (`src/entity/StagedValue.ts:85, 109`); minimal diffs in `trimDiffs`
  (`src/entity/ProjectEntity.ts:501`); the move checks `checkCanSetFirstStage` and `checkCanSetLastStage`
  (`src/project/actions/ProjectActions.ts:549, 561`); wire removal in `removeIngoingConnections`
  (`src/entity/ProjectEntity.ts:295`).
- **Re-encoding stage values as diffs**: `getEntityDiff` (`src/entity/stage-diff.ts:22`), for the merge.
- **Registered class names stay**: `@RegisterClass("AssemblyEntity")` and `@RegisterClass("EntityMap")`, so
  Factorio restores metatables before migrations run.
- **Tag-safe entity data**: `StageInfoExport` with `toExportStageDiffs` and `parseStageProperties`
  (`src/import-export/entity.ts:65, 135`).
- **Reason to message**: `notifyIfMoveError` (`src/project/actions/notifications.ts:62`), which the internal
  `apply` replaces.
- **Work after the current event**: `DelayedEvent` (`src/lib/delayed-event.ts`), as in
  `RevertPasteItemTagsEvent` (`src/project/event-handlers/blueprint-paste.ts`).
- **State across events**: `EventHandlerState` (`src/project/event-handlers/shared-state.ts:12`), with its
  test check `_assertInValidState`. Undo items' pending state follows the same pattern, and its check must
  allow for the end-of-tick step.
- **One handler dispatching an echo**: the undo-reference check in `on_built_entity`
  (`src/project/event-handlers/build-events.ts:172`), which `tryHandleEcho` replaces.
- **A depth-counted batch**: `batch` in `src/entity/ProjectContent.ts:193`, which
  `ProjectTransactions.transaction` replaces.
- **Wiring a project's objects**: `src/project/Project.ts:120`, and the same in the migration at
  `src/project/index.ts:278`.
- **A seam with a stub**: `src/test/project/event-handlers/*.test.ts` stub `ProjectActions` and check only
  event-to-action dispatch.
- **Branded ids**: `ProjectId` (`src/project/Project.ts:20`).

## Scope

In scope: everything above. Update `src/changelog.txt` for the removal of settings remnants and the undo
changes.

Suggested order: parts 1, 2, 3, each shippable alone. Open question 10 may change the order.

Out of scope:

- Redo of mod gestures, and undo for gestures that have none today (reset or move a property, exclude from
  blueprints). The second needs only `gesture` around each handler once part 3 is done.
- Tiles, which keep their direct calls into `WorldPresentation` for now and are meant to go through a
  transaction later.
- Stage insert, merge and discard, and the whole-stage operations of `WorldPresentation`.
- Removing `flush()`: making the add and the underground belt actions independent of the world.
- Undo data for Factorio-owned gestures beyond deleted entities (build, rotate, upgrade, settings paste,
  wires). `tagFactorioItem` uses the patch only to encode tags; the rest is discarded.

## Facts to Establish First

Part 1 depends on facts 1 to 3 and 5, part 2 on facts 4 and 6.

| # | To establish | How | If it does not hold |
| - | ------------ | --- | ------------------- |
| 1 | The end-of-tick handler finds the `removed-entity` action after `on_player_mined_entity`, including fast replace by an unrelated entity | test on released Factorio | attach at the player's next event |
| 2 | With the deconstruction planner, and with vanilla cut, the item is on the stack in `on_player_deconstructed_area` | by hand | attach at end of tick, trying the players who acted |
| 3 | Full cycle in the editor: mine, undo, redo, undo keeps the tag's data each time | by hand | keep remnants; parts 2 and 3 still stand |
| 4 | Building a patch, running the rules and writing it, per edit, is fast enough on a large selection | measure | optimise the hot path; see open question 2 |
| 5 | A deleted entity's `removed-entity` action has the surface of the entity's first stage, its position and its first value's name | test on released Factorio, with fact 1 | `tagFactorioItem` also takes the `LuaEntityInfo` being deleted |
| 6 | A refresh after adopting a vehicle or train does not undo a move the player made. `resetVehicleLocation` uses a refresh to move a vehicle back | test | `adopt` does not mark movable types dirty |

## Open Questions

1. **Overlap as a content rule.** Refusing an overlapping entity on every write moves the check out of
   `ProjectActions`, but import and paste create overlaps today (finding 1, rule 1) and would lose those
   entities. Refuse everywhere, or only in `revert` and for stage moves?
2. **How `apply` runs the rules.** Work out the final entity on a copy and then write, or write in place and
   take the write back when a rule refuses. This decides the cost per write (fact 4).
3. **The intent for a delete.** A marker for the whole entity, or every leaf without `new`.
4. **Stage-addressed intents.** If an intent patch could say "property P at stage S", the staged-value
   builders would shrink to reset and move down. The cost is an intent shape that differs from the applied
   shape. Proposed: keep one shape.
5. **What the merge can see.** It knows only the changed leaves and the current entity. A later edit to an
   unrelated property at the new first stage therefore also applies to the stages undo brings back. Accept?
6. **Refusal messages by reason.** One table from reason to message exposes two cases. `persistent` shows
   no message today: keep it silent, or add one? The `before-first-stage` text is "Cannot deconstruct entity
   at first stage", which fits the stage-delete tool but is also shown for a paste: reword it, or let the
   action override it?
7. **Undo messages.** Is it fine to drop "moved back to stage N" and the `>>` / `<<` indicators on undo, and
   notify only when something was refused or merged?
8. **Existing remnants.** Delete them in the migration (proposed), or warn the player first when a project
   has some?
9. **Names and small shapes.** `WorldUpdater` mixes a command, `adopt`, with an event, `onFlush`. The
   alternative is that `ProjectActions` calls `WorldPresentation.adopt` itself and marks dirty. Whether
   `markDirty` needs the `rebuild` flag, or a refresh is enough at each of its five sites.
10. **Order of the parts.** A deletion tag is encoded from an applied patch, which part 2 introduces, but
    part 1 is meant to ship first. Either part 1 encodes the tag from the entity and part 2 switches it, or
    part 2 goes first.
