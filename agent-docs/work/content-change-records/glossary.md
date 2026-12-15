# Glossary: content change records

Terms coined by the unapproved draft design in `03-tdd-content-patches.md`. They are not settled vocabulary.
Move a term to `agent-docs/glossary.md` once the design that needs it is approved.

## Content changes

**Content document**: The plain-data model of what a project contains: its entities and wires. Excludes tiles, settings, stage structure, and anything tied to the world. _Avoid_: project document

**Content patch**: A plain-data description of a change to the content document, in which each changed value records its new value and optionally its old one. _Avoid_: change record, diff

**Intent patch**: A **content patch** a caller hands to `apply`: what the caller wants changed. Old values are ignored, and it need not be valid on its own.

**Applied patch**: The **content patch** a write returns: what was actually written, with the true old value on each leaf and every change the **content rules** derived. _Avoid_: completed patch

**Content rule**: A rule that holds for the content whoever writes it, and depends only on the content. Every write enforces it by deriving further changes, refusing an entity's part of a patch, or raising an error.

**Gesture rule**: A rule that depends on where or how the player acted, such as rotating at a later stage. `ProjectActions` enforces it.

**Transaction**: A group of writes to a project's content that reach the world together, within one event. Their **applied patches** compose into one, and the world is **flushed** when the transaction ends. It is not atomic: a refused part does not stop the rest, and nothing is rolled back. A **gesture** is one transaction, or several when it spans events. _Avoid_: batch, capture

## World

**Flush**: To bring the world up to date with the content, once, from what a **transaction** applied and marked since the last flush. It happens when the transaction ends. _Avoid_: settle, sync, commit

**Adopt**: To take a world entity the player or the game made as a project entity's world entity at a stage, where the mod would otherwise create one. It records the association and checks nothing against the content. _Avoid_: replace

**Dirty mark**: A note that the world at one project entity and stage may not match the content, to be repaired at the next **flush**. _Avoid_: suspect, refresh request

**Missing mark**: A note that the world entity at one project entity and stage is gone and should stay gone. The next **flush** shows the loss and does not rebuild it.

## Undo

**Epoch**: A per-project counter that advances whenever stages are inserted, merged or discarded.

**Mod-owned gesture**: A **gesture** whose undo item the mod pushes itself, because Factorio records nothing for it: a mod tool, a GUI stage change, a force delete.

**Factorio-owned gesture**: A **gesture** for which Factorio pushes its own undo item, such as a mine or a deconstruct. The mod adds data to that item and pushes none of its own.
