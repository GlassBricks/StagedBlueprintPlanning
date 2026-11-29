# Testing

Framework: factorio-test; assertions via tstl-expect (Jest-like API).

## Debugging failures

- `print()`, `localised_print()`, `debugPrint()` is included in test failure output. Add `--verbose` to see it for passing tests.
- `log()` prints to both the Factorio log file and test output.
- `noEmitOnError` is on: any TSTL warning means nothing is emitted, so tests can fail or run stale code even though the TypeScript looks fine. Check the build output for warnings.

## Test player

The test player uses the **editor** controller, which by default does instant construction, upgrades, and deconstruction:
for example, `order_upgrade` to a different quality (same name) replaces the entity instantly and raises `on_built_entity` instead of `on_marked_for_upgrade`.

To reproduce real player behavior, switch out of editor in the test (`player.set_controller({ type: defines.controllers.god })`) and restore the controller in `after_test`.
