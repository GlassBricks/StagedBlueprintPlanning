# Glossary

## Content

**Content rule**: A rule that holds for a project's entities whoever changes them, and depends only on the content. A change that breaks one is refused or **normalized**.

**Gesture rule**: A rule that depends on where or how the player acted, such as rotating at a later stage.

**Normalize**: To rewrite an entity's staged data into its one normal form, with nothing that has no effect or is outside the entity's stages. Its value at each of its stages stays the same. _Avoid_: clean up (only for the player's cleanup tool), trim

**Fold**: The part of **normalizing** that merges stage diffs into the first value, when the first stage has moved up past them. Also the diffs and old values removed that way. _Avoid_: collapse, squash

## World

**Transaction**: A group of content changes that reach the world together, within one event. It is not atomic, and it has nothing to do with undo. _Avoid_: batch

**Flush**: To bring the world up to date with the content, once, when a **transaction** ends. _Avoid_: settle, sync, commit

**Adopt**: To take a world entity the player or the game made as a project entity's world entity at a stage, where the mod would otherwise create one. Also, to take into the content what Factorio decided by itself: wires that it made, or the actual tile where an entity blocks another. _Avoid_: replace

**Dirty mark**: A note that the world at one project entity and stage may not match the content, to be repaired at the next **flush**. _Avoid_: suspect, refresh request

**Missing mark**: A note that the world entity at one project entity and stage is gone and should stay gone.

**Bridge**: A wire that Factorio makes between two neighbours of a power pole when that pole is removed. No other type of entity causes it. _Avoid_: auto-connection

## Undo

**Gesture**: One player action as Factorio's undo stack groups it: a single undo item. It may raise several events.

**Echo**: The build and destroy events Factorio re-raises while applying an undo or redo, before it reports the undo or redo itself.

**Undo record**: The data the mod remembers to undo one stage move, last-stage change, delete or exclusion from blueprints of one entity. _Avoid_: patch, change record, undo action

**Epoch**: A random number per project, replaced whenever stages are inserted, merged or discarded. Undo data from another epoch is not applied.

**Mod-owned gesture**: A **gesture** whose undo item the mod pushes itself, because Factorio records nothing for it: a mod tool, a GUI stage change, a force delete.

**Factorio-owned gesture**: A **gesture** for which Factorio pushes its own undo item, such as a mine or a deconstruct. The mod adds data to that item and pushes none of its own.
