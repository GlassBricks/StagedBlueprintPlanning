---
type: design-prd
repos:
  - identifier: "GlassBricks/StagedBlueprintPlanning"
    sha: "a4eedf67927be4270428508a6926e9ec168e3205"
---

# Single-Surface Editor

## Problem to Solve

Very large projects (20k+ entities, 15+ stages) are slow to work in, even on top-end hardware. UPS is low
with nothing "running", and loading the save takes about 1 minute. Memory use and save size are also high.

Each stage has its own surface, with its own copy of the project: a real entity or a preview for almost
every entity. So 20k entities in 15 stages can become 300k entities in the world, although a player looks at
one stage at a time.

Players need better performance on large projects.

## Success

- **Cost:** load time, save size and idle tick time stay close to those of the same project with 1 stage, however
  many stages it has. This is for one player, and no stage set to **Keep loaded**.
- **Switching stages** takes tens of milliseconds at most, as the player sees it.

Measure on the generated project of 4,000 entities in 15 stages from the
[research](03-research-world-state-and-cost.md#baseline-4000-entities-15-stages), which also has the scripts.
Today:

| | 15 stages | Same content, 1 stage | Ratio today |
| --- | ---: | ---: | ---: |
| Load time | 282 ms | 84 ms | 3.4x |
| Save size | 2.45 MB | 0.39 MB | 6.3x |
| Idle tick | 0.576 ms | 0.191 ms | 3.0x |

With the new editor, each ratio should be at most 1.25x. Larger projects gain more: with 8,000 entities, the idle
tick is 7.5x that of 1 stage today. Also report process memory, which has no target: it is already 1.3x.

## Proposed Solution

A project can use a new editor type, which only loads the stages in use: those with a player in them, those set
to **Keep loaded**, and at most one more that was just left. Each surface shows one stage at a time. When a player switches
stages, their surface changes to the new stage where possible, what is near the player first.

## Solution Details

### Only stages in use are loaded

As today, each player can be in a different stage, and never changes what another player sees. Players in the
same stage share its surface.

When a player switches to a stage:

| The new stage | Player's current surface | Result |
| --- | --- | --- |
| Is loaded | Any | The player teleports there, as today |
| Is not loaded | Used by no one else, and not set to **Keep loaded** | That surface changes to the new stage |
| Is not loaded | In use by others, or set to **Keep loaded** | The player teleports to another surface, which changes to the new stage |

In the last case, the project's free surface is used if there is one. Otherwise a new one is made, which takes
longer to fill. What is near the player still comes first.

### The stage just left stays loaded, so going back is quick

A surface becomes free when its last player leaves and its stage is not set to **Keep loaded**, such as when a player
goes from stage 4 to the testing stage. A project keeps one free surface:

- It still shows its old stage, and gets changes in the background, after everything that players can see.
- If a second surface becomes free, the one that has been free for longer is deleted.
- If all players leave the project, the last one stays.

### Any stage can be kept loaded, such as a testing stage

Builds often have a last stage for testing, where the player feeds in inputs so that the base runs. Setting it to
**Keep loaded** keeps it running, whatever the players do in other stages. It works as all stages do today: changes
made in other stages reach it at once, and players can edit in it.

**Keep loaded** is in the settings of each stage, off by default, and can be on for any number of stages. Tooltip:

> Keeps this stage running when no one is in it, along with its items, vehicles and trains. Uses as much memory and
> UPS as another full copy of the project.

### Players choose the editor type, and today's stays the default

The Editor tab of the project settings has a dropdown, **Loaded stages**:

- **All stages**: today's editor, with one surface per stage. New projects start with this.
- **Only stages in use**: the new editor. Its tooltip says that it is faster for large projects.

Players can change it in both directions. This asks for confirmation and shows a progress bar.

The project itself is kept. What exists only in the world, such as items in chests and on belts, is lost on
surfaces that are removed.

### Switching stages feels instant, as what is near the player changes first

What the player looks at or hovers over is correct almost at once. The rest of the surface follows over the
next ticks, a limited number of entities per tick. So when zoomed far out, the player sees the stage fill in, and
the game does not freeze.

### Actions never use entities left over from the old stage

If a player acts on an area that is not up to date yet, such as by dragging a blueprint or deconstruction
selection over it, that area is updated first. This may freeze the game briefly for a very large area. Where
possible, the area is updated while the player drags.

### Undo works after a switch, unless the entity was replaced

Ctrl+Z always applies to the stage where the action was made, whatever stage the surface shows now. It works as
long as the world entity is still the same one. Factorio remembers the entity itself: if the mod destroys it and
builds exactly the same one in its place, the action is lost.

For a chest built in stage 3:

| The player switches | The chest | Undo of the build |
| --- | --- | --- |
| 3 to 4, where it is unchanged | Stays | Works |
| 3 to 4, where it is upgraded | Replaced | Lost |
| 3 to 2, and back to 3 | Becomes a preview, then is built again | Lost |

Undoing a mine does not depend on an old entity, only on its place being free.

Ctrl+Z skips a lost action without a message, and undoes the next older one instead. This is documented for
players.

### Stages that are not loaded keep only what is in the project

Chest contents, vehicle positions and train schedules are not kept for each stage. After a switch, they may carry
over from the last stage or be reset. Errors are only shown for loaded stages. Stages set to **Keep loaded** keep all
of this. This is documented for players, as a reason to use that setting.

### Blueprint books contain the same as today

Stages that are already loaded are read from their own surfaces, once they are up to date. The others are loaded
one by one on a temporary surface, which is deleted afterwards. This takes longer than today, and shows the
existing progress bar. No player's view changes.

## Alternative Solutions Considered

- **One surface for the whole project.** Everyone would always be in the same stage, and a testing stage could not
  stay separate.
- **One shared surface, and stages with their own.** Whether another player can change what you see would then
  depend on the stage.
- **One surface per player.** A testing stage would need its own rule, and players in the same stage would not
  share a surface.

- **Clear the undo history on each switch.** Players would lose actions that can still be undone.
- **Replace Factorio's undo with the mod's own.** Too much work for what it adds.

## Open Questions

- **Does this fix the reported 1-minute load and low UPS?** The research does not explain them: 8,000 entities in
  15 stages load in 0.45 s and take 1.6 ms per tick. To check on a copy of a slow save: discard all stages but one,
  and compare load time and UPS.

## Scope

- Done first, as a separate change, for both editor types: remove the "missing" state. The mod then always tries
  to build an entity again, and an error always means that it could not be built.
- This feature comes after the next release, which has that change.
- Multiplayer must work, but needs no more than basic support, as few people use it.

## Deferred to TDD

- Which area to update first. Candidate: track outdated entities by chunk, and always update the 3x3 chunks
  around the cursor and around the player's position, or the view's position in remote view.
  - Mods only learn the cursor position from key presses, clicks on the map, and the entity hovered over
    (`LuaPlayer.selected`).
  - `LuaPlayer.physical_position` is separate from `position`, so `position` should follow the remote view. To be
    checked in the game.
- How to update an area during a drag. `on_player_start_selected_area`, `on_player_change_selected_area` and
  `on_player_cancel_selected_area` report it, for item prototypes with `send_pre_selection_events`.
  - The flag is off by default, and its docs warn of a performance cost in multiplayer.
  - Factorio's own blueprint, deconstruction, upgrade and copy tools inherit the flag, but the mod would have to
    turn it on for them.
  - The docs call these events "best effort", so some may be missing. `on_player_deconstructed_area` and
    `on_player_setup_blueprint` come after the selection, so the mod needs a fallback.
- Code that assumes every stage is in the world. `/clean-broken-entities` would delete every entity whose first
  stage is not loaded. Others are in [finding 2](03-research-world-state-and-cost.md#2-a-flush-works-on-every-changed-stage-and-several-steps-need-the-worlds-answer).
- What Factorio decides in a stage that is not loaded: wires and bridges it makes, tiles it blocks. Today the
  content takes these in from all stages, so loading a stage later could change the content.
- Whether one `WorldPresentation` handles all surfaces of a project, or each surface has its own.
