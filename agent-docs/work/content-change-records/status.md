# Summary: content change records

All 12 phases are done. `bun run check` passes, and the user confirmed all manual checks.

## Decisions during the work

- A refused undo is silent, at the user's request. 2d added a message and 2e removed it.
- Excluding from blueprints does nothing in a stage that the entity is not in, at the user's request.
- `bunfig.toml` was removed at the user's request. Its 24-hour `minimumReleaseAge` blocked typed-factorio 4.10.0.
- Undoing a delete is never refused because of a vehicle at the same position, since it may have driven away. The TDD's
  refusal rule read literally would refuse it.
- Deletion tags match on direction only for types that can overlap in different directions. A turret's undo action has
  no direction, so matching on it would lose its staged data.
- A deletion tag only applies at the position it was made for, because a blueprint copied from a tagged ghost keeps it.
- The epoch is random, not a counter, because that blueprint can also be taken to another save, where the ids mean other
  entities. Two branches of one save still share an epoch until stages change; this gap is accepted.
- For the pair or world neighbour of a changed underground belt, only the type is corrected. A full refresh would
  rebuild the first end of a pair when the second one dies.
- Actions still call `destroy`, `rotate` and `cancel_upgrade` on the `LuaEntity` that the player acted on. These handle
  the input, and do not update the world from the content.

## Easy to break

- **Factorio ends a loop over a table early if a key that was deleted during the loop is looked up.** So
  `content.allEntities()` gives a snapshot. A loop over it must check `content.hasEntity` if it can delete other
  entities, also through an event. Loops inside `ProjectContent` use `byId` directly, and must not delete.
- Older migrations use `allEntities()`, so `byId` is made in a `Migrations.early`.
- The order of the `$CURRENT_VERSION` migrations in `src/project/index.ts` matters: `ProjectTransactions` before settings
  remnants, whose deletion notifies it, and remnants before normalizing staged data, which would build them again.
  Restarting a resync is last, as it can run at once.
- `ProjectActions.readWorld` must not flush before all stages, and the wires of new entities, are read. Updating the world
  would overwrite what is not read yet.
- `applyPastedEntity` needs its transaction. Otherwise the update after the settings removes wires not saved yet.

## Limits

- Robots mining a planner selection: staged data comes back only if that undo item is still among the player's newest 5
  when the entity is mined.
- Development saves made between 2c and 8b can hold undo entries of an old shape. No migration clears them.

## Speed

3000 entities over 5 stages:

- Undoing a force delete of wired poles: 865 -> 223 ms in phase 10.
- Underground belts: building, stage delete, force delete and their undos are 12 to 33% slower (at most about 55 ms)
  from phase 12, for looking up pairs and updating their highlights. Upgrading 500 pairs is 12 to 17% faster.

## Not tested

- Deletion tags with several connected players, as tests have one.
- The changed 2.2.0 migration, and settings remnants in saves from before 2.15.0, except as below.
- The changed 2.14.0 migration is not in `test:migration`. It was checked by hand on a save from 2.13.3, remnants
  included. That release is for Factorio 2.0, so it was built from `ea91be79` with patches to load in 2.1:
  `factorio_version`, the selection mode flags, `minable_flag`, and no `bplib`. It is not a real 2.0 save. 13 of 15
  tests passed; the other two fail on the missing highlight under Follow-ups.

## Follow-ups

Seen in the game. The code from before this work does the same, unless noted:

- An underground upgrade that is refused because it would change the pair is applied at the belt's first stage, but
  reverted at the current one. The belt ends up upgraded from its first stage, with the old belt as a stage diff. Not
  compared with the old code.
- Lowering the last stage of an entity with errors leaves error outlines in the stages past it. Not compared with the
  old code.
- After a player's upgrade, a belt nearby can be flipped with no error shown. Seen once in random runs; not traced.
- After migrating the 2.13.3 save, an entity with changes in later stages has no highlight for them.
- Resetting a train of 3 carriages leaves the third uncoupled.
- Pasting an upgraded entity over an existing one loses the paste's wires.
- Refreshing one stage can also update later stages, without their wires.
- Merging stage 1 when an entity is only in stage 1 leaves its `lastStage` at 0.

Confirmed with temporary tests, since removed. "Old" means that `main` has the same code; it was not run there:

- **New in this work:** outside the editor, upgrading a tagged ghost, or changing its settings, is reverted to the tag's
  entity when it is revived. `readDeletionTag` takes only the direction from the ghost.
- Deleting a stage while a resync or a rebuild of all stages runs crashes the game, unless the task is at its last step.
  `updateTaskGui` gets the title of a stage that does not exist, outside `protectedAction`. Old.
- Undoing a wire that the player placed removes it from the world in that stage only. The project and the other stages
  keep it, as nothing handles wire actions in `on_undo_applied`. Undoing a wire removal was not tested. Old.
- "Resync with world" does not read changed wires between entities that are already in the project, so it reverts them,
  also after the undo above. Old.
- Force deleting a train together with its rails can leave rails in the world that are not in the project. Factorio does
  not destroy a rail under a train, and `EntityStorage.destroyIfValid` ignores that. It depends on the order of the
  entities: it happens in the order of `find_entities_filtered` with an area, but not without one. The order that the
  selection tool gives was not checked. Undoing then shows errors on those rails, which rebuilding the stage fixes, but
  the cleanup tool does not. Undo does not build a train before its rails, as was suspected here. Old.
- The stage info panel of an open entity GUI is not refreshed by an undo: after undoing "Move to this stage", it shows
  the wrong first stage, and the button stays disabled. Not compared with the old code. Not checked whether the undo key
  works while the GUI is open.

## Friction

- When `bun run test:migration` has to create the old saves, it starts a local Factorio server, which the Claude Code
  sandbox blocks (`bind EPERM`), and downloads old releases from `mods.factorio.com` and `dl-mod.factorio.com`. Once the
  saves are cached, it runs inside the sandbox. Changing the fixture, mods or Factorio version recreates them.
- `factorio-test mods install` can't download releases for another Factorio version.
- `start.zip` in `factorio-test-data-dir/migration/servers/` is overwritten when that server quits, so it is not a clean
  save. Use `getHeadlessSavePath()` from `factorio-test-cli`.
