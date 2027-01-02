# Testing

Framework: factorio-test; assertions via tstl-expect (Jest-like API).

`bun run test` skips tests tagged `migration` or `fuzz`. Migration tests need a save from an old release: use `bun run test:migration`, see `agent-docs/Migrations.md`.

## Random tests

`src/test/integration/random-changes.ts` makes random changes as a player can, and checks after each that the project and the world match. `bun run test` runs a few with fixed seeds. They are tagged `random`, so that `bun run test:all` can run them in a separate Factorio process, at the same time as the other tests.

`bun run test:fuzz [seed]` runs many more, in about 30 seconds. Run it with a few seeds after changing how entities, wires, underground belts, tiles or stages are updated. Without a seed, it picks and prints one. A failure shows the steps that led to it. These tests are not exhaustive (no trains or blueprints).

## Debugging failures

- `print()`, `localised_print()`, `debugPrint()` is included in test failure output. Add `--verbose` to see it for passing tests.
- `log()` prints to both the Factorio log file and test output.

## Test player

The test player uses the **editor** controller, which by default does instant construction, upgrades, and deconstruction:
for example, `order_upgrade` to a different quality (same name) replaces the entity instantly and raises `on_built_entity` instead of `on_marked_for_upgrade`.

To reproduce real player behavior, switch out of editor in the test (`player.set_controller({ type: defines.controllers.god })`) and restore the controller in `after_test`.
