# Split edits by which side changed first

`WorldEdits` handles what Factorio already did to the world: the content takes the change, or the world is put back. `PlayerEdits` handles what a player asks the mod for, with a tool or in the GUI: the content changes first, and the world follows.

The two differ in who adds the undo item. For a change in the world, only the event handler knows whether Factorio adds its own, so `WorldEdits` returns **undo records**. What a player asks the mod for is always a **mod-owned gesture**, so `PlayerEdits` adds the item itself.

## Consequences

- Building over a preview is in `WorldEdits`, although its undo item is the mod's.
- The filtered stage move tool raises one event per entity, so it uses `PlayerEdits.sendToStageInGesture`, and adds the undo item itself.
