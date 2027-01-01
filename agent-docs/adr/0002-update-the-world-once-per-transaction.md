# Update the world from the content, once per transaction

`ProjectActions` changes the content, and marks what only the event knew about the world. One **flush** at the end of the **transaction** then updates the world. Entities, wires, trains and underground belts depend on each other, so the update needs to see all changes to order its steps.

## Considered Options

- **Actions also update the world directly.** The world was then updated in two ways, and each call site had to get their order right.

## Consequences

- Inside a transaction, the world still shows the old state.
- After an error, the changes made so far stay and are flushed.
