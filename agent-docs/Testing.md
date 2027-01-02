# Testing

Framework: factorio-test; assertions via tstl-expect (Jest-like API).

`bun run test` skips tests tagged `migration` or `fuzz`. Migration tests need a save from an old release: use `bun run test:migration`, see `agent-docs/Migrations.md`.

All tests run inside Factorio, and together take a few seconds.

## Choosing what to test

Test at the narrowest seam or interface where the behavior lives, or the bug would show:

- Test each rule fully in one place. Tests further out only show that the parts are connected.
- Reaching into "internals" behind an interface may be a code smell.
- A stubbed call also needs a test without the stub: the stub hides whether the call does anything.
- Perform the real action if the API has one. Fake an event only if it has none, or to force an unusual order.
- If a random test finds a bug, add a named test for it.

## Naming and style

- Use `test`, not `it`. Titles say what happens, in the present tense: `"restores the wires"`, not `"should restore"`, `"can restore"` or `"restores correctly"`.
- Start titles in lower case, except for identifiers and names. Write functions as `name()`, also in `describe`.
- Assertions: `toBe` for primitives, `toBeNil()` / `toBeAny()` for nil / not nil, `toHaveLength(n)` for arrays, `toError()` for errors. The actual value goes in `expect()`.

## Random tests

`src/test/integration/random-changes.ts` makes random changes as a player can, and checks after each that the project and the world match. `bun run test` runs a few with fixed seeds. They are tagged `random`, so that `bun run test:all` can run them in a separate Factorio process, at the same time as the other tests.

`bun run test:fuzz [seed]` runs many more, in about 30 seconds. Run it with a few seeds after changing how entities, wires, underground belts, tiles or stages are updated. These tests are not exhaustive (no trains or blueprints).

## Debugging failures

- `print()`, `localised_print()`, `debugPrint()` is included in test failure output. Add `--verbose` to see it for passing tests.
- `log()` prints to both the Factorio log file and test output.

## Test player

The test player uses the **editor** controller, which by default does instant construction, upgrades, and deconstruction.
for example, `order_upgrade` to a different quality (same name) replaces the entity instantly and raises `on_built_entity` instead of `on_marked_for_upgrade`.
Editor mode is the primary intended way to use the mod.

To test other behavior, switch out of editor in the test (`player.set_controller({ type: defines.controllers.god })`) and restore the controller in `after_test`.
