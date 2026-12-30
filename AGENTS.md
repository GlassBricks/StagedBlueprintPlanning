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

- No property accessors (`get foo()`; use methods instead).
- Never cast to `any`, `Record<..., unknown>`, or similar in new code. Prefer meaningful types.

### Lua differences

- Use `==` instead of `===`, `!=` instead of `!==`. These are the same in lua.
- Use `nil` instead of `undefined`. Avoid `null`. `nil` is a global; do not import it.
- Prefer: `LuaMap`, `LuaSet`, `LuaTable` (compiles a lua table), over `Map`, `Set`, `Iterable` (uses expensive TSTL adapters). Factorio lua preserves table key iteration order matching insertion order, unlike normal lua.
- Avoid `export let`: exported variables are captured _by value_.
- Circular imports cause a Lua stack overflow. Type-only imports are exempt.

## Storage

- The `storage` table is persistent and serialized. _ALL_ information that survives across ticks MUST be in or recoverable from `storage`. The mod must behave exactly the same when reloaded at any point.
- Functions cannot be serialized. Instead, use classes with `@RegisterClass`, or the `funcRef` system (`src/lib/references.ts`).
- Never store a module-level table in `storage`: after a reload, the stored one is a different table.
- Important: when changing the shape of anything in `storage` (project data, player data, etc.), add a migration: read `agent-docs/Migrations.md`.

## Testing

- Test files mirror source: `src/foo/bar.ts` -> `src/test/foo/bar.test.ts`. Keep in sync.
- Read `agent-docs/Testing.md` before writing tests and when debugging tests.

## Notes

- For _user-visible_ changes, also update `src/changelog.txt`.
- For Factorio API documentation, prefer inspecting `node_modules/typed-factorio/**/*.d.ts` over online documentation.
- `agent-docs/`: "context directory" refers to here. Holds agent-facing docs and work notes. See `agent-docs/AGENTS.md`.

## Key files

```
src/
├── project/            # Main backend: project state & logic
│   ├── event-handlers/ # Parses Factorio events → ProjectActions → ProjectContent → WorldPresentation
│   └── actions/        # Player action handling
├── entity/             # ProjectEntity (data) + ProjectContent (observable collection)
├── blueprints/         # Blueprint-specific logic
├── ui/                 # Frontend UI (factoriojsx framework)
├── lib/                # event/, factoriojsx/, geometry/, references.ts, migration.ts
├── test/               # Mirrors src/ structure
└── control.ts          # Mod entry point
```
