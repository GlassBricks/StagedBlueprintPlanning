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
- A refused undo is silent, at the user's request. 2d added a message and 2e removed it. The old stage-move undo
  handlers still show their move errors until phase 8 replaces them.
- Until phase 5, a settings remnant counts as taking the position.

## Phase 3

- `on_pre_build` lets a held delete through before anything else, blueprint pastes included. The end-of-tick event can
  run in the next tick, so a paste over the same spot could otherwise be updated and then deleted.
- `tryFastReplace` and `isFastReplaceable` moved from `build-events.ts` to `blueprint-paste.ts`, to avoid a circular
  import with `shared-state.ts`.
- A held delete has no `LuaEntity`, and the content finds vehicles only by unit number. So it does nothing for a
  vehicle, which is deleted through `on_object_destroyed` by the next tick, as the outline's phase 4 expects.

## Phase 4

Automated checks pass; the manual checks are pending.

- Tags match on direction only for types that can overlap in different directions. A turret's undo action has no
  direction, so matching on it would lose the staged data of a turret that does not face north.
- `untaggedDeletions` is a map by match key. An entry is removed once attached, so an older action can't get its tag.
- No migration: `untaggedDeletions` and the held delete's `player` are optional and last about a tick.
- If a restored entity gets a new id, a wire between two of its own connectors now stays on it.
- Robots mining a planner selection: staged data comes back only if that undo item is still among the player's newest
  5 when the entity is mined.
- Tests have one player, so tags with several connected players are not tested.

## Follow-ups

- **Not decided:** outside the editor, undoing a mine leaves a tagged ghost. A blueprint copied from that ghost probably
  keeps the tag, so pasting it at the entity's first stage would restore the staged data at another position. Saving
  the position in the tag and checking it would prevent this. Not tested. Upgrading the ghost before it is revived
  would probably be reverted in the same way.
- `src/test/project/event-handlers/selection-tools.test.ts`: "force delete custom input", "force delete" and
  "staged cut" set their `onEntityForceDeleteUsed` stub after raising the event, so they rely on a stub from an earlier
  test. The first two fail when run alone; "staged cut" was not tried alone. Moving the stub above the event should
  fix them.

## Friction

- When `bun run test:migration` has to create the old saves, it starts a local Factorio server, which the Claude Code
  sandbox blocks (`bind EPERM`), and downloads old mod releases from `mods.factorio.com` and `dl-mod.factorio.com`.
  Once the saves are cached, it runs inside the sandbox. Changing the fixture, mods or Factorio version recreates them.
