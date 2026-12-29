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

`bun run test:migration [version...]` creates a save by running `src/test/migration/fixture.ts` inside old releases of this mod, then runs `src/test/migration/migration.test.ts` on that save with the current code. If creating a save fails, see `scripts/migration-release.ts`.

The fixture is made of _parts_. `parts` in `scripts/test-migration.ts` has the range of releases (`first`, `last`) that can create the state of each part. The tested versions are every `last`, and the latest release. Each creates all parts whose range it is in.

### When adding a migration

1. Every migration needs a part, whose `last` is the last release before the migration. Set `first` if older releases lack the feature. Add it to `src/test/migration/fixture-part.ts`, `fixture.ts` and `scripts/test-migration.ts`.
2. The part must call `error` if it did not create the old state.
3. Add checks to `migration.test.ts`. If a check relies on a one-time migration, it must be in a part with a `last`: once that migration is released, newer saves no longer run it.
4. Check with `bun run test:migration`.

### The fixture runs in old releases

- It uses only its own types for the mod's API (`FixtureProject` etc). Do not update them to match the current code: TSTL picks the emitted Lua from types (`ipairs` or `pairs`, `:` or `.`), so current types can silently break old releases.
- If an import breaks, `require` the old module with a local type.
- Branching on the release version is allowed, but discouraged. Prefer another part with its own `first` and `last`.

### When a Factorio update stops old releases from loading

Commit one save per tested version, including the latest release. A part added later needs a save made with the old Factorio version.
