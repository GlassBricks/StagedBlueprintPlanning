# Storage Migrations

When updating data structures in Factorio's `storage` global, a migration transforms existing save data to the new format.

Migrations are needed when **data shape** changes, possibly not needed when metatable (prototype) changes.

Metatables from `@RegisterClass` are restored before migrations run, so stored objects already have their methods available.

## API

See `src/lib/migration.ts` for the migration framework and available functions.

Use `Migrations.to($CURRENT_VERSION, ...)` as the version placeholder. A build script substitutes the real version from `src/info.json`. Sorted by `(priority, version, registrationOrder)`.

## Metatables

- `@RegisterClass(name)` calls `script.register_metatable(name, prototype)`, which tells Factorio to restore metatables on deserialized objects before `on_configuration_changed` fires.
- Registration names are stable identifiers. If a name changes, Factorio won't restore the metatable. Prefer not to change.
  - If needed, use an early migration to call `setmetatable(obj, Foo.prototype)` manually.

## Migration placement

- For project data: place in `src/project/index.ts`
- For GUI cleanup: place in UI files (`src/ui/*.ts`, `src/lib/factoriojsx/render.ts`), using `fromAny`.
- Otherwise: place next to related code

## Pattern: Old Interface Cast

Define an interface representing the old data shape, then cast stored objects for type-safe access during transformation:

```typescript
Migrations.to("2.4.0", () => {
  interface OldStage {
    stageBlueprintSettings?: BlueprintSettingsOverrideTable
  }
  for (const project of getAllProjects()) {
    for (const stage of project.getAllStages()) {
      const oldStage = stage as unknown as OldStage
      assume<Mutable<Stage>>(stage)
      stage.blueprintOverrideSettings = oldStage.stageBlueprintSettings!
      delete oldStage.stageBlueprintSettings
      stage.stageBlueprintSettings = createStageBlueprintSettingsTable()
    }
  }
})
```
