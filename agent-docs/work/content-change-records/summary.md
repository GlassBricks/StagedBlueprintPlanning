# Summary: content change records

## Phase 1

- `bunfig.toml` was removed at the user's request. Its only setting, a 24-hour `minimumReleaseAge`, blocked
  typed-factorio 4.10.0, which had just been published.
- The new typings needed no other code changes.

## Follow-ups

- `src/test/project/event-handlers/selection-tools.test.ts`: "force delete custom input", "force delete" and
  "staged cut" set their `onEntityForceDeleteUsed` stub after raising the event, so they rely on a stub from an earlier
  test. The first two fail when run alone; "staged cut" was not tried alone. Moving the stub above the event should
  fix them.

## Friction

- When `bun run test:migration` has to create the old saves, it starts a local Factorio server, which the Claude Code
  sandbox blocks (`bind EPERM`), and downloads old mod releases from `mods.factorio.com` and `dl-mod.factorio.com`.
  Once the saves are cached, it runs inside the sandbox. Changing the fixture, mods or Factorio version recreates them.
