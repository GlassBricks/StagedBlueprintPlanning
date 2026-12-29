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

## Follow-ups

- Until 4d: if another mod destroys an entity by script, and a wired neighbour is mined later in the same tick, the
  neighbour could become a settings remnant, because the first entity is still in the content. Found by reading the
  code; not tested.

- For phase 4: if a restored entity gets a new id because its old one is in use, a wire between two of its own
  connectors would look up the old id and attach to the other entity.
- `src/test/project/event-handlers/selection-tools.test.ts`: "force delete custom input", "force delete" and
  "staged cut" set their `onEntityForceDeleteUsed` stub after raising the event, so they rely on a stub from an earlier
  test. The first two fail when run alone; "staged cut" was not tried alone. Moving the stub above the event should
  fix them.

## Friction

- When `bun run test:migration` has to create the old saves, it starts a local Factorio server, which the Claude Code
  sandbox blocks (`bind EPERM`), and downloads old mod releases from `mods.factorio.com` and `dl-mod.factorio.com`.
  Once the saves are cached, it runs inside the sandbox. Changing the fixture, mods or Factorio version recreates them.
