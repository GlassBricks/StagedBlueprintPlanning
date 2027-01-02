## Project Overview

Staged Blueprint Planning is a Factorio mod for designing multi-stage blueprints in an "editor"-like environment.

Written in TypeScript and compiled to Lua via TypeScriptToLua (TSTL).

## Development Commands

```bash
bun run build:test        # Full build (run once initially, or after clean)
bun run build:release     # Production build
bun run test              # Run tests (incremental build)
bun run test:rebuild      # Clean, rebuild, and test
bun run test:migration    # Test migrating saves from old releases (see agent-docs/Migrations.md)
bun run test:fuzz [seed]  # Many random changes, checking the world matches the project (see agent-docs/Testing.md)
bunx factorio-test run "filter1" "foo%-test > block name" # Run specific test(s) (Lua patterns: escape - as %-)
bun run format:fix        # Prettier
bun run lint              # ESLint
bun run check             # Full validation (format, lint, test, git tree clean)
```

## Code Style

- No property accessors (`get foo()`), use methods instead.
- Prefer meaningful types, avoid casting to `any`, `Record<..., unknown>`, or similar in new code.

### Lua differences

- Use `==` instead of `===`, `!=` instead of `!==`. These are the same in lua.
- Use `nil` instead of `undefined`. Avoid `null`. TS treats `nil` as a global.
- TS Arrays are just lua tables. TSTL compiles if _type_ is array: TS 0-indexing to lua 1-indexing, `.length` to `#` operator, no stored length.
- Prefer: `LuaMap`, `LuaSet`, `LuaTable` (compiles to a lua table), over `Map`, `Set`, `Iterable` (uses expensive TSTL adapters). Factorio lua preserves table iteration order matching insertion order, unlike normal lua.
- Circular imports cause a Lua stack overflow. Type-only imports are exempt.

## Storage

- The `storage` table is persistent and serialized. ALL information that survives across ticks MUST be in `storage`. The mod must behave exactly the same when reloaded at any point.
- Functions cannot be serialized. Instead, use classes with `@RegisterClass`, or the `funcRef` system (`src/lib/references.ts`).
- Never store a module-level table in `storage`: after a reload, the stored one is a different table.
- When changing the shape of anything in `storage` (project data, player data, etc.), add a migration: read `agent-docs/Migrations.md`.

## Testing

- Put a test where a reader would look for it: by default, `src/foo/bar.ts` -> `src/test/foo/bar.test.ts`, or `src/test/integration/<feature>.test.ts` for a feature that spans modules.
- Read `agent-docs/Testing.md` before writing tests and when debugging tests.

## Notes

- For _user-visible_ changes, also update `src/changelog.txt`. The latest version in changelog usually unreleased.
- Before changing how world entities or wires are read or updated, or deleting project entities in a loop, read `agent-docs/World-updates.md`.
- For Factorio API documentation, prefer inspecting `node_modules/typed-factorio/**/*.d.ts` over online documentation.
- `agent-docs/`: "context directory" refers to here. Holds agent-facing docs and work notes. See `agent-docs/AGENTS.md`.

## Key files

```
src/
├── project/            # Main backend: project state & logic. stage-operations.ts: rebuild or read whole stages
│   ├── event-handlers/ # "Parses" and handles Factorio events
│   ├── actions/        # WorldEdits (Factorio changed the world first), PlayerEdits (tools and the GUI)
│   ├── content/        # ProjectEntity (data), ProjectContent (collection), ContentMutator (changes it), staged values, tiles
│   ├── undo/           # Undo data kept on Factorio's undo stack
│   └── world/          # Updates and reads the world: ProjectMutator (changes content and the world, in transactions), WorldPresentation, tiles, highlights, wires, pole bridges, underground belts, surfaces
├── entity/             # Creates, reads and updates Factorio entities. No runtime imports from project/
├── blueprints/         # Blueprint-specific logic
├── ui/                 # Frontend UI: custom inputs, commands, player location. gui/: windows, panels and components
├── lib/                # event/, factoriojsx/, geometry/, references.ts, migration.ts
└── control.ts          # Mod entry point
```
