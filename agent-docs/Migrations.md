# Storage Migrations

A migration transforms data in existing saves when the shape of anything in `storage` changes. Changing only a class's methods usually needs none.

## Writing a migration

The API is in `src/lib/migration.ts`; `src/project/migrations.ts` has many examples.

- For the version, write `$CURRENT_VERSION` (global variable declared in index.ts) literally. `scripts/substitute-current-version.ts` replaces it with the real version at release.
- To access old fields, declare an interface with the old data shape, and cast stored objects to it.
- Placement:
  - Project data: `src/project/migrations.ts`
  - GUI cleanup or refresh: the relevant file in `src/ui/`, using `Migrations.fromAny`
  - Otherwise: next to the related code

## Metatables

Factorio restores the metatables of `@RegisterClass(name)` classes before migrations run, so stored objects already have their current methods.

It finds them by registration name, so avoid changing the name. If you must, call `setmetatable(obj, Foo.prototype)` on the stored objects in a `Migrations.early` migration, which runs before the `Migrations.to` ones.

## Testing migrations

`bun run test:migration [version...]` creates a save by running `src/test/migration/fixture.ts` inside old releases of this mod, then runs `src/test/migration/migration.test.ts` on that save with the current code. Versions are tested in parallel, each in its own data directory: for Factorio logs, see `factorio-test-data-dir/test-runs/migration-<version>/`. If creating a save fails, see `scripts/create-migration-save.ts`.

### When adding a migration

- Ensure test coverage from `src/test/migration/fixture-part.ts`, `fixture.ts` and `scripts/run-migration-tests.ts`.
- A check for a one-time migration must be in a part with a `last` in `ReleaseRange`.
- Check with `bun run test:migration`.
