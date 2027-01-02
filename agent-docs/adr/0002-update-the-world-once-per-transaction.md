# Update the world from the content, once per transaction

`ProjectActions` changes the content, and marks what only the event knew about the world. One **flush** at the end of the **transaction** then updates the world. Entities, tiles, wires, trains and underground belts depend on each other, so the update needs to see all changes to order its steps.

Updating the world can also change the content, but only through `ContentWriteBack`, which exists only during a flush. It takes in what Factorio decided by itself: wires that it made, and the actual tile where an entity blocks the one in the content. It notifies nobody, so the same flush must bring the other stages in line.

## Considered Options

- **Actions also update the world directly.** The world was then updated in two ways, and each call site had to get their order right.
- **Write back through `ContentMutator`**, with notifications. Each write would start another flush inside the current one, which hides the order of the steps.

## Consequences

- Inside a transaction, the world still shows the old state.
- After an error, the changes made so far stay and are flushed.
