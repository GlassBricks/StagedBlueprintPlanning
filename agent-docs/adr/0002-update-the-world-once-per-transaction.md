# Update the world from the content, once per transaction

`WorldEdits` and `PlayerEdits` change the content, and mark what only the event knew about the world. One **flush** at the end of the **transaction** then updates the world. Entities, tiles, wires, trains and underground belts depend on each other, so the update needs to see all changes to order its steps.

Updating the world can also change the content, but only through `ContentWriteBack`. This takes in what changes Factorio decided by itself. This does not notify, so the same flush must make the other stages consistent.

## Considered Options

- **Actions also update the world directly.** The world was then updated in two ways, and each call site had to get their order right.
- **Write back through `ContentMutator`**, with notifications. Each write would start another flush inside the current one, which hides the order of the steps.

## Consequences

- Inside a transaction, the world still shows the old state.
- After an error, the changes made so far stay and are flushed.
