# World updates

Design and reasons: `adr/0002-update-the-world-once-per-transaction.md`. After changing how the world is read or updated, also run `bun run test:fuzz`.

- A content change outside a transaction updates the world at once, which reverts anything there that was not read yet. So when reading several changes from the world (settings and wires, or several stages), use one transaction.
- Updating the world can raise events that change or delete other entities.
- Factorio ends a loop over a table early if a key deleted during the loop is looked up. `content.allEntities()` is a snapshot for this reason; loops over `byId` must not delete.
- `can_be_destroyed()` is true for an elevated rail under a train, and destroying that rail silently destroys the carriages too. Use `src/project/world/occupied-rails.ts`.

## Intended behavior

- Wires are the same in all stages.
- An entity has an error only where the mod tried to build it and could not, or where an underground belt is of the wrong type. An entity that dies, or whose surface is cleared, is built again.
- An entity that dies twice in one tick at the same stage counts as one that can't be built, until the next tick. Otherwise, a script that kills it each time would never end.
- A changed tile is always placed in the first stage where it changed, even under an entity. In later stages, an entity blocks a tile that it can't be on. The tile that is there then stays, and becomes that stage's tile in the content.
- Undoing a pole's removal keeps the bridge that the removal made, as Factorio's undo does.

## Accepted limits

- "Resync with world" does not pick up a wire removed in only some stages.
- Separate trains that touch are coupled when a stage is rebuilt, as couplings are not saved.
- Undoing a rail deletion does not build the carriages again that lost their rails. The cleanup tool does.
