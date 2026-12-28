# For mod developers

Interfaces for other mods to work with Staged Blueprint Planning.

## `bp100_on_player_setup_blueprint`

This event lets your mod read or modify stage blueprints exported by this mod.

Factorio does not raise `on_player_setup_blueprint` for blueprints created by script. This mod raises this custom event instead, with similar data.

### When it is raised

The event is raised for each exported stage blueprint, whether exported on its own or in a book.

The event is raised after this mod's processing has already applied (entity filters, grid settings, icons, etc).

If a blueprint book template contains the same stage several times, the event is raised once, and the result is copied to each place.

If used, add `? bp100 >= 2.15.5` to your mod's dependencies, as earlier versions do not have the event.

### API

See [`bp100-events.d.ts`](../src/declarations/bp100-events.d.ts) for the full API of the event's fields.

Differences from `on_player_setup_blueprint`:

- `entity_mapping` replaces `mapping`. It is a plain table, not a `LuaLazyLoadedValue`, as mods cannot create those.
- `stack` is always present, `record` is not
- `item`, `quality`, `alt`, `position`, and `cursor_position` are not present.

### Example

For one handler to support both events:

```lua
local function on_setup_blueprint(event)
  local blueprint = event.stack or event.record
  if not blueprint then return end

  local mapping = event.entity_mapping or event.mapping.get()
  for number, entity in pairs(mapping) do
    if entity.valid and entity.name == "my-entity" then
      blueprint.set_blueprint_entity_tag(number, "my-tag", "my-value")
    end
  end
end

script.on_event(defines.events.on_player_setup_blueprint, on_setup_blueprint)
if script.active_mods["bp100"] then
  script.on_event("bp100_on_player_setup_blueprint", on_setup_blueprint)
end
```
