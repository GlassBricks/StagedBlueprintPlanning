import {
  LuaEntity,
  LuaItemStack,
  OnPlayerAltSelectedAreaEvent,
  OnPlayerReverseSelectedAreaEvent,
  OnPlayerSelectedAreaEvent,
  PlayerIndex,
} from "factorio:runtime"
import { CustomInputs, Prototypes } from "../../constants"
import { UndoRecord } from "../../entity/undo-record"
import { getPlayerData, ProtectedEvents } from "../../lib"
import { addSelectionToolHandlers } from "../../lib/selection-tool"
import { L_Interaction } from "../../locale"
import { createBlueprintWithStageInfo } from "../../ui/create-blueprint-with-stage-info"
import type { ProjectActions } from "../actions/ProjectActions"
import { getProjectPlayerData } from "../player-project-data"
import { Project } from "../Project"
import { getStageAtSurface } from "../project-refs"
import { pushModItem } from "../undo/mod-items"
import { getStageAtEntityOrPreview, getState } from "./shared-state"

const Events = ProtectedEvents

function collectRecords(
  { transactions }: ProjectActions,
  entities: readonly LuaEntity[],
  action: (entity: LuaEntity) => UndoRecord | nil,
): UndoRecord[] {
  const records: UndoRecord[] = []
  transactions.transaction(() => {
    for (const entity of entities) {
      const record = action(entity)
      if (record) records.push(record)
    }
  })
  return records
}

declare global {
  interface PlayerData {
    blueprintToSetup?: LuaItemStack
  }
}

function onCleanupToolSelected(e: OnPlayerSelectedAreaEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const updateLater: LuaEntity[] = []
  const { stageNumber } = stage
  const actions = stage.getActions()
  actions.transactions.transaction(() => {
    for (const entity of e.entities) {
      if (entity.train) {
        updateLater.push(entity)
      } else {
        actions.onCleanupToolUsed(entity, stageNumber)
      }
    }
    for (const entity of updateLater) {
      actions.onCleanupToolUsed(entity, stageNumber)
    }
  })
}

addSelectionToolHandlers(Prototypes.CleanupTool, {
  onSelected: onCleanupToolSelected,
  onAltSelected: onCleanupToolSelected,
  onReverseSelected: forceDeleteToolUsed,
})

function stageMoveToolUsed(e: OnPlayerSelectedAreaEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const playerIndex = e.player_index
  const playerData = getProjectPlayerData(playerIndex, stage.project)
  if (!playerData) return
  const targetStage = playerData.moveTargetStage
  if (!targetStage) {
    error("moveTargetStage was not set")
  }
  const { stageNumber } = stage
  const actions = stage.getActions()
  const onlyIfMatchesFirstStage = e.name != defines.events.on_player_alt_selected_area
  const records = collectRecords(actions, e.entities, (entity) =>
    actions.onSendToStageUsed(entity, stageNumber, targetStage, onlyIfMatchesFirstStage, playerIndex),
  )
  pushModItem(stage.project, playerIndex, records)
}

function selectionToolUsed(
  e: OnPlayerSelectedAreaEvent | OnPlayerAltSelectedAreaEvent | OnPlayerReverseSelectedAreaEvent,
  action:
    | "onStageDeleteUsed"
    | "onStageDeleteReverseUsed"
    | "onStageDeleteCancelUsed"
    | "onBringToStageUsed"
    | "onBringDownToStageUsed",
): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return

  const { stageNumber } = stage
  const actions = stage.getActions()
  const playerIndex = e.player_index
  const records = collectRecords(actions, e.entities, (entity) => actions[action](entity, stageNumber, playerIndex))
  pushModItem(stage.project, playerIndex, records)
}

addSelectionToolHandlers(Prototypes.StageMoveTool, {
  onSelected: stageMoveToolUsed,
  onAltSelected: stageMoveToolUsed,
  onReverseSelected: (e) => selectionToolUsed(e, "onBringToStageUsed"),
  onAltReverseSelected: (e) => selectionToolUsed(e, "onBringDownToStageUsed"),
})

addSelectionToolHandlers(Prototypes.StageDeconstructTool, {
  onSelected: (e) => selectionToolUsed(e, "onStageDeleteUsed"),
  onAltSelected: (e) => selectionToolUsed(e, "onStageDeleteCancelUsed"),
  onReverseSelected: (e) => selectionToolUsed(e, "onStageDeleteReverseUsed"),
})

function stagedCopyToolUsed(event: OnPlayerSelectedAreaEvent): void {
  const player = game.get_player(event.player_index)!
  const stage = getStageAtSurface(event.surface.index)
  if (!stage) {
    return player.print([L_Interaction.NotInAnProject])
  }
  const stack = createBlueprintWithStageInfo(player, stage, event.area)
  if (!stack) return
  if (event.name != defines.events.on_player_alt_selected_area) {
    player.add_to_clipboard(stack)
    player.activate_paste()
  } else {
    player.clear_cursor()
    player.opened = stack
    getPlayerData(event.player_index).blueprintToSetup = stack
  }
}

Events.on_gui_closed((e) => {
  const playerData = getPlayerData(e.player_index)
  const stack = playerData.blueprintToSetup
  if (!stack) return
  delete playerData.blueprintToSetup
  const player = game.get_player(e.player_index)!
  if (!(stack?.valid && stack.valid_for_read)) return
  if (stack.valid_for_read && stack.is_blueprint && stack.is_blueprint_setup()) {
    player.add_to_clipboard(stack)
    player.activate_paste()
  }
  stack.clear()
})

addSelectionToolHandlers(Prototypes.StagedCopyTool, {
  onSelected: stagedCopyToolUsed,
  onAltSelected: stagedCopyToolUsed,
})

function forceDeleteToolUsed(event: OnPlayerSelectedAreaEvent): void {
  const stage = getStageAtSurface(event.surface.index)
  if (!stage) return
  const { stageNumber } = stage
  const actions = stage.getActions()
  const records = collectRecords(actions, event.entities, (entity) =>
    actions.onEntityForceDeleteUsed(entity, stageNumber),
  )
  pushModItem(stage.project, event.player_index, records)
}

addSelectionToolHandlers(Prototypes.ForceDeleteTool, {
  onSelected: forceDeleteToolUsed,
  onAltSelected: forceDeleteToolUsed,
})

function excludeFromBlueprintsToolUsed(e: OnPlayerSelectedAreaEvent, excluded: boolean): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const { stageNumber } = stage
  const actions = stage.getActions()
  const records = collectRecords(actions, e.entities, (entity) =>
    actions.onExcludeFromBlueprintsUsed(entity, stageNumber, excluded),
  )
  pushModItem(stage.project, e.player_index, records)
}

addSelectionToolHandlers(Prototypes.ExcludeFromBlueprintsTool, {
  onSelected: (e) => excludeFromBlueprintsToolUsed(e, true),
  onAltSelected: (e) => excludeFromBlueprintsToolUsed(e, false),
})

function cutToolUsed(event: OnPlayerSelectedAreaEvent): void {
  stagedCopyToolUsed(event)
  forceDeleteToolUsed(event)
}

addSelectionToolHandlers(Prototypes.StagedCutTool, {
  onSelected: cutToolUsed,
  onAltSelected: cutToolUsed,
})

function addFilteredStageMove(project: Project, player: PlayerIndex, record: UndoRecord): void {
  const { filteredStageMoves } = getState()
  if (filteredStageMoves?.project == project && filteredStageMoves.player == player) {
    filteredStageMoves.records.push(record)
    return
  }
  // Left over if something else marked an entity while the player held the tool.
  pushFilteredStageMoves()
  getState().filteredStageMoves = { project, player, records: [record] }
}

function pushFilteredStageMoves(): void {
  const { filteredStageMoves } = getState()
  if (!filteredStageMoves) return
  delete getState().filteredStageMoves
  const { project, player, records } = filteredStageMoves
  pushModItem(project, player, records)
}

Events.on_marked_for_deconstruction((e) => {
  const playerIndex = e.player_index
  if (!playerIndex) return
  const player = game.get_player(playerIndex)!
  const cursorStack = player.cursor_stack
  if (!cursorStack || !cursorStack.valid_for_read || cursorStack.name != Prototypes.FilteredStageMoveTool) return

  const entity = e.entity
  entity.cancel_deconstruction(entity.force)
  const stage = getStageAtSurface(entity.surface_index)
  if (!stage) return
  const playerData = getProjectPlayerData(playerIndex, stage.project)
  if (!playerData) return
  const targetStage = playerData.moveTargetStage
  if (!targetStage) return
  const { stageNumber } = stage
  const actions = stage.getActions()
  const record = actions.transactions.transaction(() =>
    actions.onSendToStageUsed(entity, stageNumber, targetStage, true, playerIndex),
  )
  if (record) addFilteredStageMove(stage.project, playerIndex, record)
})

Events.on_player_deconstructed_area((e) => {
  if (e.item != Prototypes.FilteredStageMoveTool) return
  const player = game.get_player(e.player_index)!
  if (getStageAtSurface(player.surface_index) == nil) {
    player.create_local_flying_text({
      text: [L_Interaction.NotInAnProject],
      create_at_cursor: true,
    })
    player.play_sound({ path: "utility/cannot_build" })
    return
  }
  pushFilteredStageMoves()
})

Events.on(CustomInputs.ForceDelete, (e) => {
  const playerIndex = e.player_index
  const player = game.get_player(playerIndex)!
  const entity = player.selected
  if (!entity) return
  const stage = getStageAtEntityOrPreview(entity)
  if (!stage) return
  const { name, position } = entity
  const record = stage.getActions().onEntityForceDeleteUsed(entity, stage.stageNumber)
  if (record) {
    player.play_sound({ path: "entity-mined/" + name, position })
    pushModItem(stage.project, playerIndex, [record])
  }
})

Events.on(CustomInputs.MoveToThisStage, (e) => {
  const player = game.get_player(e.player_index)!
  const entity = player.selected
  if (!entity) return
  const stage = getStageAtEntityOrPreview(entity)
  if (!stage) {
    player.create_local_flying_text({
      text: [L_Interaction.NotInAnProject],
      create_at_cursor: true,
    })
    return
  }

  const record = stage.getActions().onMoveEntityToStageCustomInput(entity, stage.stageNumber, e.player_index)
  if (record) pushModItem(stage.project, e.player_index, [record])
})
