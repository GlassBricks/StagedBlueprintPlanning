# Store a deleted entity's staged data in a tag on Factorio's undo action

When the player mines or deconstructs a project entity, its staged data, id and wires go in a tag on Factorio's own `removed-entity` undo action. Factorio passes the tag back when that action is undone, so the data lives exactly as long as the undo item.

## Consequences

- Blueprints copied from a tagged ghost keep the tag, even in another save. So a tag only applies at its own position and **epoch**, and the epoch is random, not a counter.
- The undo action is made after the delete event, so the tag is attached later, by matching. Without a match, the staged data is lost.
