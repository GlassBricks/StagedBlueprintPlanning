# Summary: content change records

## Phase 1

- `bunfig.toml` was removed at the user's request. Its only setting, a 24-hour `minimumReleaseAge`, blocked
  typed-factorio 4.10.0, which had just been published.
- The new typings needed no other code changes.

## Phase 2

- Undoing a delete never refuses because of a vehicle at the same position, since it may have driven away. The TDD's
  refusal rule read literally would refuse it. For types in `allowOverlapDifferentDirection`, `isPositionTaken` uses
  the content's normal matching, which finds vehicles only by unit number.
- Undo in a deleted project does nothing. It raised an error before.
- A refused undo is silent, at the user's request. 2d added a message and 2e removed it.

## Phase 3

- `on_pre_build` lets a held delete through before anything else, blueprint pastes included. The end-of-tick event can
  run in the next tick, so a paste over the same spot could otherwise be updated and then deleted.
- `tryFastReplace` and `isFastReplaceable` moved from `build-events.ts` to `blueprint-paste.ts`, to avoid a circular
  import with `shared-state.ts`.
- A held delete has no `LuaEntity`, and the content finds vehicles only by unit number. So it does nothing for a
  vehicle, which is deleted through `on_object_destroyed` by the next tick, as the outline's phase 4 expects.

## Phase 4

- Tags match on direction only for types that can overlap in different directions. A turret's undo action has no
  direction, so matching on it would lose the staged data of a turret that does not face north.
- `untaggedDeletions` is a map by match key. An entry is removed once attached, so an older action can't get its tag.
- No migration: `untaggedDeletions` and the held delete's `player` are optional and last about a tick.
- If a restored entity gets a new id, a wire between two of its own connectors now stays on it.
- A blueprint copied from a tagged ghost keeps the tag. So a tag only applies at the position it was made for; elsewhere
  the build is an ordinary one.
- Robots mining a planner selection: staged data comes back only if that undo item is still among the player's newest
  5 when the entity is mined.
- Tests have one player, so tags with several connected players are not tested.

## Phase 5

- 5a's migration also calls `entityStorage.deleteAllForEntity`. `deleteEntity` only destroys highlight types the code
  still knows, so the remnant highlights would otherwise stay in storage.
- `onTryFixEntity` is merged into `onCleanupToolUsed`, its only caller.
- Not tested: remnants in saves from before 2.15.0, which the migration test does not cover.

## Phase 6

- 6b's migration refreshes each entity it changes. Some have highlights for data that is removed. Also, the world is
  built with `iterateValues`, which ignores a diff at the first stage, while `getValueAtStage` applies it.
- The migration runs after 5a's, because refreshing a settings remnant would build it again.

## Phase 7

- Copies keep the nil placeholder itself (`deepCopyWithDiffValues` in `src/utils/diff-value.ts`), as it is compared by
  identity. Plain `deepCopy` would break it.
- A vehicle does not fold or drop its stage properties when it moves, as before. They stay under the old stage number,
  so they apply again when it moves back.

## Phase 8

- The filtered stage-move tool's records are kept per project and player. Leftovers from another project get their own
  undo item, because a record holds only an entity id.
- The delayed event is named `"pushModItem"`, not `"undo"`, so that a pending event from an older save, which has other
  data, finds no handler and is dropped.
- Undoing an alt-select send now returns the entity to its old first stage. It went to the stage where the tool was used.
- Development saves made between 2c and 8b can hold undo entries of an old shape. No migration clears them.

## Phase 9

- The delete button only shows on a preview in error. In the editor, a preview only opens with the "show additional
  entity info" setting on, so the test turns it on.
- An open entity GUI is probably not refreshed by an undo, as before for stage moves. Not tested.

## Phase 10

- **Factorio ends a loop over a table early if a key that was deleted during the loop is looked up.** So
  `content.hasEntity` looks up by id, not in the `entities` set. Watch for this in any loop that deletes entities.
- 10b also fixes an older error in stage discard, for an underground belt that starts in the discarded stage.
  `discardStage` now deletes entities after it renumbers the others.
- Median time for 3000 entities over 5 stages, before and after 10b: undoing a force delete of wired poles 865 ms ->
  223 ms; force delete and stage delete 6 to 9% slower, as each entity still flushes on its own until 11d; the rest
  about the same.
- The changed 2.14.0 migration was checked once by hand, not in `test:migration`, on a save from 2.13.3. That release is
  for Factorio 2.0, so it was built from `ea91be79` with patches to load in 2.1: `factorio_version`, the selection mode
  flags, `minable_flag`, and no `bplib`. The fixture also needed changes, and had no `stagedData` part.
- Not tested: the changed 2.2.0 migration.

## Phase 11

- `resetUnderground`, `rebuildAllEntitiesTogether` and `deleteEntityAtStage` are already gone, as nothing used them after
  their call sites changed.
- `applyPastedEntity` opens a transaction around the settings and the wires of a pasted entity. Otherwise the update after
  the settings removes the wires before they are saved.
- Where a rotation is refused but this end already matches the content, the pair is marked dirty, not this end. Resetting
  the pair flips both.
- Marks do nothing while world updates are blocked during a resync, as those stages are rebuilt afterwards.
- `src/project/index.ts` (6b's migration) still calls `worldPresentation.refreshAllEntities`, so 12a can only take it out
  of the `WorldPresenter` interface.
- Six older bugs are fixed on the way; see `src/changelog.txt`.
- Median time for 3000 entities over 5 stages, before and after: stage delete 77 -> 66 ms for wired poles and 63 -> 57 ms
  for inserters. The rest differs by no more than the noise.

## Phase 12

- For the pair and the world neighbour, only the type is corrected. A full refresh would rebuild the first end of a pair
  when the second one dies. Upgrading one end by script leaves the other alone, so only its type can be wrong.
- Flipping never changes which belts are connected, so one pass after all updates is enough, in any order.
- Actions still call `destroy`, `rotate` and `cancel_upgrade` on the `LuaEntity` that the player acted on. These handle
  the input, and do not update the world from the content.
- Time for 3000 underground belts over 5 stages: building, stage delete, force delete and their undos are 12 to 33%
  slower (at most about 55 ms), for looking up pairs and updating their highlights. Upgrading 500 pairs is 12 to 17%
  faster.
- Excluding from blueprints now does nothing in a stage that the entity is not in, at the user's request.

## Follow-ups

- An underground upgrade that is refused because it would change the pair is applied at the belt's first stage, but
  reverted at the current one. The belt ends up upgraded from its first stage, with the old belt as a stage diff.
- Lowering the last stage of an entity with errors leaves error outlines in the stages past it. Seen in random runs.
- After a player's upgrade, a belt nearby can be flipped with no error shown. Seen once in random runs; not traced.
- After migrating the 2.13.3 save, an entity with changes in later stages has no highlight for them. The code from before
  this work does the same.

- Resetting a train of 3 carriages leaves the third uncoupled. This was so before this work.
- Pasting an upgraded entity over an existing one loses the paste's wires. This was so before this work.
- Refreshing one stage can also update later stages, without their wires. This was so before this work.
- Undoing a force delete of a train together with its rails may try to build the train before the rails. This was so
  before this work. Found by reading the code; not tested.
- Discarding a stage can leave a diff at the first stage, so that the world shows the old value: seen with a space
  platform hub with a diff at stage 2, after discarding stage 1. This was so before this work.
- Merging stage 1 when an entity is only in stage 1 leaves its `lastStage` at 0. This was so before this work.
- `trimDiffs` still uses `deepCompare`, so an edit may confuse a real empty table with the nil placeholder. Found by
  reading the code.
- Outside the editor, upgrading a tagged ghost before it is revived would probably be reverted to the tag's entity.
  Found by reading the code; not tested.

## Friction

- When `bun run test:migration` has to create the old saves, it starts a local Factorio server, which the Claude Code
  sandbox blocks (`bind EPERM`), and downloads old mod releases from `mods.factorio.com` and `dl-mod.factorio.com`.
  Once the saves are cached, it runs inside the sandbox. Changing the fixture, mods or Factorio version recreates them.
