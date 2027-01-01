# Summary: content change records

All 12 phases are done, and the user confirmed their manual checks. The follow-ups found during the work were fixed
afterwards, one commit each, from `9e5d1227` on. Their manual checks are under "Not tested".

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
- For the other underground belts in line with a changed one, only the type is corrected. A full refresh would rebuild
  the first end of a pair when the second one dies.
- A rail deleted under a train that is kept is removed, and only the carriages in its way go missing.
- After "Resync with world", a wire is in the project if it is in at least one stage's world. A wire whose ends are never
  in the world together is kept.
- A bridge (see `glossary.md`) is saved whenever a pole leaves a stage in the content, also by an undo. Undo keeps it, as
  Factorio's own undo does. Only a bridge from rebuilding a pole is removed from the world.
- Wires that Factorio connects to a new pole are saved only if the player built it (`ProjectTransactions.adoptWires`). A
  restored pole gets exactly its recorded wires, even if there are none. Factorio's own undo does the same (tested in
  2.1.28, in editor and god mode).
- Transactions can't be flushed early. After a rotation, an underground belt in the world that the project does not know is
  not added; "Resync with world" does that.
- Highlights are simply all redrawn for rare events (a moved last stage, migrations).
- Actions still call `destroy`, `rotate` and `cancel_upgrade` on the `LuaEntity` that the player acted on. These handle
  the input, and do not update the world from the content.

## Easy to break

- **Factorio ends a loop over a table early if a key that was deleted during the loop is looked up.** So
  `content.allEntities()` gives a snapshot. A loop over it must check `content.hasEntity` if it can delete other
  entities, also through an event. Loops inside `ProjectContent` use `byId` directly, and must not delete.
- Older migrations use `allEntities()`, so `byId` is made in a `Migrations.early`.
- The order of the `$CURRENT_VERSION` migrations in `src/project/index.ts` matters: `ProjectTransactions` before settings
  remnants, whose deletion notifies it, and remnants before normalizing staged data, which would build them again.
  Highlights are redrawn after all of those. Restarting a stage task is last, as it can run at once.
- `ProjectActions.readWorld` must read all stages and wires in one transaction. Updating the world would overwrite what is
  not read yet. `rereadUndone` has the same rule.
- `applyPastedEntity` needs its transaction. Otherwise the update after the settings removes wires not saved yet.
- Factorio marks the upgrades of a paste before it connects the wires. So `blueprint-paste.ts` holds them until the
  entity's settings are pasted.
- `cancel_upgrade` must be called before the flush: a marked underground belt is not connected to its pair.
- `can_be_destroyed()` is false for a ground rail under a train, but true for an elevated one. Destroying an elevated rail
  also destroys the carriages on it, without telling which mod did it. See `src/entity/occupied-rails.ts`.
- `WorldPresentation.onFlush` updates entities in build order, as trains need their rails.
- `WorldPresentation.onFlush` must find the bridges to save before it rebuilds other poles, as it can't tell afterwards
  which pole a bridge is from. It must adopt wires before it updates any, which would remove them.
- `content.adoptWires` is the only content change that does not notify the observer, as `onFlush` itself calls it.
- In a transaction, the world entity of an entity that left that stage stays until the end. Looking it up in the content
  finds nothing, so check `hasLeftStage` before adding it.

## Limits

- Robots mining a planner selection: staged data comes back only if that undo item is still among the player's newest 5
  when the entity is mined.
- Development saves made between 2c and 8b can hold undo entries of an old shape. No migration clears them.
- Separate trains that touch are coupled when a stage is rebuilt, as couplings are not saved.
- Undoing a rail deletion does not bring back the carriages that went missing. The cleanup tool does.
- "Resync with world" does not pick up a wire that was removed in only one stage.
- Wires are the same in all stages, so a saved bridge is also in the stages that still have its pole. Moving the pole back
  leaves it.

## Speed

3000 entities over 5 stages:

- Undoing a force delete of wired poles: 865 -> 223 ms in phase 10.
- Underground belts: building, stage delete, force delete and their undos are 12 to 33% slower (at most about 55 ms)
  from phase 12, for looking up pairs and updating their highlights. Upgrading 500 pairs is 12 to 17% faster.

Checking the whole line of an underground belt (`16b65a4f`), 500 pairs over 5 stages, before -> after in ms:

|                    | 1 pair per row     | 10 pairs per row   |
| ------------------ | ------------------ | ------------------ |
| Build              | 99 -> 81           | 89 -> 113          |
| Upgrade in stage 2 | 145 -> 111         | 109 -> 147         |
| Upgrade planner    | 122 -> 117         | 115 -> 132         |
| Stage delete, undo | 46 -> 52, 80 -> 89 | 38 -> 43, 59 -> 66 |
| Force delete, undo | 47 -> 38, 77 -> 72 | 41 -> 34, 81 -> 84 |
| Delete one by one  | 73 -> 43           | 58 -> 75           |

Wires that Factorio adds, 600 poles over 5 stages, when they were saved with extra flushes -> in the same flush, in ms:

| Build     | Move every second one to stage 3 | Undo that | Delete every second one | Undo that | Delete one by one |
| --------- | -------------------------------- | --------- | ----------------------- | --------- | ----------------- |
| 216 -> 85 | 108 -> 58                        | 66 -> 46  | 30 -> 25                | 62 -> 49  | 52 -> 48          |

## Not tested

- Deletion tags with several connected players, as tests have one.
- The changed 2.2.0 migration, and settings remnants in saves from before 2.15.0, except as below.
- The changed 2.14.0 migration is not in `test:migration`. It was checked by hand on a save from 2.13.3, remnants
  included. That release is for Factorio 2.0, so it was built from `ea91be79` with patches to load in 2.1:
  `factorio_version`, the selection mode flags, `minable_flag`, and no `bplib`. It is not a real 2.0 save. 13 of 15
  tests passed; the other two failed on a missing highlight. The migration that redraws highlights should fix that, but
  was not run on that save. The removal of its old highlights is only tested on made-up data.
- By hand: the undo key while an entity window is open, deleting a stage during a resync, and loading a real save from
  before 2.14.
- Deleting a stage while blueprints are made: that stage is skipped, but the entity filter of later stages may use the old
  stage numbers.
- The random tests have no trains, tiles, blueprints, stage changes, or other mods.

## Follow-ups

None.

## Friction

- When `bun run test:migration` has to create the old saves, it starts a local Factorio server, which the Claude Code
  sandbox blocks (`bind EPERM`), and downloads old releases from `mods.factorio.com` and `dl-mod.factorio.com`. Once the
  saves are cached, it runs inside the sandbox. Changing the fixture, mods or Factorio version recreates them.
- `factorio-test mods install` can't download releases for another Factorio version.
- `start.zip` in `factorio-test-data-dir/migration/servers/` is overwritten when that server quits, so it is not a clean
  save. Use `getHeadlessSavePath()` from `factorio-test-cli`.
