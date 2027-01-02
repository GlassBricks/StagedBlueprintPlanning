# Glossary

## Content

**Content rule**: A rule about a project's entities that always holds, whoever changes them.

**Gesture rule**: A rule that depends on where or how the player acted, such as rotating at a later stage.

**Normalize**: To remove what has no effect from an entity's staged data, without changing its value at any of its stages. _Avoid_: clean up (only for the player's cleanup tool), trim

**Fold**: To merge an entity's changes from earlier stages into its first value, when its first stage moves up past them. Also, the settings that were removed this way. _Avoid_: collapse, squash

## World

**Transaction**: A group of content changes that reach the world together. It is not atomic, and it has nothing to do with undo. _Avoid_: batch

**Flush**: To bring the world up to date with the content, at the end of a **transaction**. _Avoid_: settle, sync, commit

**Adopt**: To accept what the player or the game already changed in the world as part of the project, instead of replacing it. _Avoid_: replace

**Dirty mark**: A note that the world may not match the content for one entity at one stage, until the next **flush**. _Avoid_: suspect, refresh request

**Bridge**: A wire that Factorio makes between two neighbours of a power pole when that pole is removed. _Avoid_: auto-connection

## Undo

**Gesture**: One player action, which a single undo reverses.

**Echo**: The build and destroy events that Factorio raises again while it applies an undo or redo.

**Undo record**: What the mod remembers to undo one change to one entity. _Avoid_: patch, change record, undo action

**Epoch**: A period in which a project's stages are not inserted, merged or discarded. An **undo record** only applies in the epoch it was made in.

**Mod-owned gesture**: A **gesture** that Factorio has no undo item for, so the mod adds its own entry, such as using a mod tool.

**Factorio-owned gesture**: A **gesture** that Factorio already has an undo item for, such as mining. The mod only adds data to it.
