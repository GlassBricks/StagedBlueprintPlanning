# Storage Migrations

A migration transforms data in existing saves when the shape of anything in `storage` changes. Changing only a class's methods usually needs none.

## Writing a migration

The API is in `src/lib/migration.ts`; `src/project/index.ts` has many examples.

- For the version, write `$CURRENT_VERSION` (global variable declared in index.ts) literally. `scripts/subst-current-version.ts` replaces it with the real version at release.
- To access old fields, declare an interface with the old data shape, and cast stored objects to it.
- Placement:
  - Project data: `src/project/index.ts`
  - GUI cleanup or refresh: the relevant file in `src/ui/`, using `Migrations.fromAny`
  - Otherwise: next to the related code

## Metatables

Factorio restores the metatables of `@RegisterClass(name)` classes before migrations run, so stored objects already have their current methods.

It finds them by registration name, so avoid changing the name. If you must, call `setmetatable(obj, Foo.prototype)` on the stored objects in a `Migrations.early` migration, which runs before the `Migrations.to` ones.

## Testing migrations

`bun run test:migration [version...]` creates a save by running `src/test/migration/fixture.ts` inside each supported old release of this mod, then runs `src/test/migration/migration.test.ts` on that save with the current code. If creating a save fails, see `scripts/migration-release.ts`.

### When adding a migration

1. Ensure test coverage via `fixture.ts` and `migration.test.ts`.
2. In `scripts/test-migration.ts`, add the last release before the migration to `olderVersions`, unless a listed version stores the same state.
3. Check with `bun run test:migration`
