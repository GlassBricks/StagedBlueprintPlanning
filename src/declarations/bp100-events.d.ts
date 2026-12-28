// SPDX-License-Identifier: LGPL-3.0-or-later

import { BoundingBox, LuaEntity, LuaItemStack, LuaSurface, PlayerIndex } from "factorio:runtime"

/**
 * Data for the `bp100_on_player_setup_blueprint` custom event.
 *
 * Raised for each stage blueprint exported by Staged Blueprint Planning. See `docs/modding.md` for usage.
 */
export interface StagedBlueprintSetupEvent {
  /** The player exporting the blueprint. */
  readonly player_index: PlayerIndex
  /** The surface of the exported stage. */
  readonly surface: LuaSurface
  /** The area the blueprint was taken from. */
  readonly area: BoundingBox
  /**
   * The finished blueprint, which can be modified.
   *
   * This may be in a blueprint book or a temporary inventory, not necessarily the player's cursor.
   */
  readonly stack: LuaItemStack
  /**
   * Blueprint entity number to source entity.
   *
   * Unlike `mapping` in `on_player_setup_blueprint`, this is a plain table, not a `LuaLazyLoadedValue`.
   *
   * Note: if another mod modifies the blueprint to renumber the blueprint's
   * entities (deletes or inserts an entity), this mapping may be incorrect.
   */
  readonly entity_mapping: Readonly<Record<number, LuaEntity>>
}
