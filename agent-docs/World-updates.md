# World updates

Design and reasons: `adr/0002-update-the-world-once-per-transaction.md`. After changing how the world is read or updated, also run `bun run test:fuzz`.

- A content change outside a transaction updates the world at once, which reverts anything there that was not read yet. So when reading several changes from the world (settings and wires, or several stages), use one transaction.
- Updating the world can raise events that change or delete other entities.
- Factorio ends a loop over a table early if a key deleted during the loop is looked up. `content.allEntities()` is a snapshot for this reason; loops over `byId` must not delete.
- `can_be_destroyed()` is true for an elevated rail under a train, and destroying that rail silently destroys the carriages too. Use `src/project/world/occupied-rails.ts`.

## Intended behavior

- Wires are the same in all stages.
- A changed tile is always placed in the first stage where it changed, even under an entity. In later stages, an entity blocks a tile that it can't be on. The tile that is there then stays, and becomes that stage's tile in the content.
- Undoing a pole's removal keeps the bridge that the removal made, as Factorio's undo does.

## Accepted limits

- "Resync with world" does not pick up a wire removed in only some stages.
- Separate trains that touch are coupled when a stage is rebuilt, as couplings are not saved.
- Undoing a rail deletion does not bring back carriages that went missing. The cleanup tool does.
