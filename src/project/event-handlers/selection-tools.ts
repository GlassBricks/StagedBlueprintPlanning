import {
  LuaEntity,
  LuaItemStack,
  OnPlayerAltSelectedAreaEvent,
  OnPlayerReverseSelectedAreaEvent,
  OnPlayerSelectedAreaEvent,
  PlayerIndex,
} from "factorio:runtime"
import { createBlueprintWithStageInfo } from "../../blueprints/create-blueprint-with-stage-info"
import { CustomInputs, Prototypes, Settings } from "../../constants"
import { getPlayerData, ProtectedEvents } from "../../lib"
import { addSelectionToolHandlers } from "../../lib/selection-tool"
import { L_Interaction } from "../../locale"
import { ProjectEntity } from "../content/ProjectEntity"
import { UndoRecord } from "../content/undo-record"
import { getProjectPlayerData } from "../player-project-data"
import { Project, Stage } from "../Project"
import { getStageAtSurface } from "../project-refs"
import { pushModItem } from "../undo/mod-items"
import { getStageAtEntityOrPreview, getState } from "./shared-state"

const Events = ProtectedEvents

type SelectionEvent = OnPlayerSelectedAreaEvent | OnPlayerAltSelectedAreaEvent | OnPlayerReverseSelectedAreaEvent

function findEntities(
  entities: readonly LuaEntity[],
  find: (entity: LuaEntity) => ProjectEntity | nil,
): ProjectEntity[] {
  const result: ProjectEntity[] = []
  for (const entity of entities) {
    const found = find(entity)
    if (found) result.push(found)
  }
  return result
}

/** Also finds the entities of previews. */
function findSelected({ project, stageNumber }: Stage, entities: readonly LuaEntity[]): ProjectEntity[] {
  const { content } = project
  const world = project.getWorldEntities()
  return findEntities(
    entities,
    (entity) =>
      // Entities of different stages can be at the same position, and then are compatible with each other.
      content.findEntityExact(entity, entity.position, stageNumber, world) ??
      content.findCompatibleFromPreviewOrLuaEntity(entity, stageNumber),
  )
}

declare global {
  interface PlayerData {
    blueprintToSetup?: LuaItemStack
  }
}

function onCleanupToolSelected(e: OnPlayerSelectedAreaEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (stage) stage.getPlayerEdits().repair(findSelected(stage, e.entities), stage.stageNumber)
}

addSelectionToolHandlers(Prototypes.CleanupTool, {
  onSelected: onCleanupToolSelected,
  onAltSelected: onCleanupToolSelected,
  onReverseSelected: forceDeleteToolUsed,
})

function findEntityToSend(
  entity: LuaEntity,
  { project, stageNumber }: Stage,
  onlyIfMatchesFirstStage: boolean,
): ProjectEntity | nil {
  const found = project.content.findEntityExact(entity, entity.position, stageNumber, project.getWorldEntities())
  if (found && (!onlyIfMatchesFirstStage || found.firstStage == stageNumber)) return found
}

function stageMoveToolUsed(e: OnPlayerSelectedAreaEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const playerData = getProjectPlayerData(e.player_index, stage.project)
  if (!playerData) return
  const targetStage = playerData.moveTargetStage
  if (!targetStage) {
    error("moveTargetStage was not set")
  }
  if (targetStage == stage.stageNumber) return
  const onlyIfMatchesFirstStage = e.name != defines.events.on_player_alt_selected_area
  const entities = findEntities(e.entities, (entity) => findEntityToSend(entity, stage, onlyIfMatchesFirstStage))
  stage.getPlayerEdits().sendToStage(entities, stage.stageNumber, targetStage, e.player_index)
}

function bringToStageToolUsed(e: SelectionEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  stage.getPlayerEdits().bringToStage(findSelected(stage, e.entities), stage.stageNumber, e.player_index)
}

function bringDownToStageToolUsed(e: SelectionEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const { stageNumber } = stage
  const entities = findSelected(stage, e.entities).filter((entity) => entity.firstStage > stageNumber)
  stage.getPlayerEdits().bringToStage(entities, stageNumber, e.player_index)
}

addSelectionToolHandlers(Prototypes.StageMoveTool, {
  onSelected: stageMoveToolUsed,
  onAltSelected: stageMoveToolUsed,
  onReverseSelected: bringToStageToolUsed,
  onAltReverseSelected: bringDownToStageToolUsed,
})

function stageDeleteToolUsed(e: SelectionEvent, isReverse: boolean): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const player = game.get_player(e.player_index)
  const deletesAtNextStage = !!player?.mod_settings[Settings.DeleteAtNextStage]?.value != isReverse
  const lastStage = deletesAtNextStage ? stage.stageNumber : stage.stageNumber - 1
  stage.getPlayerEdits().setLastStage(findSelected(stage, e.entities), lastStage, e.player_index)
}

function stageDeleteCancelToolUsed(e: SelectionEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const entities = findSelected(stage, e.entities).filter((entity) => entity.lastStage == stage.stageNumber)
  stage.getPlayerEdits().setLastStage(entities, nil, e.player_index)
}

addSelectionToolHandlers(Prototypes.StageDeconstructTool, {
  onSelected: (e) => stageDeleteToolUsed(e, false),
  onAltSelected: stageDeleteCancelToolUsed,
  onReverseSelected: (e) => stageDeleteToolUsed(e, true),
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

function forceDeleteToolUsed(e: OnPlayerSelectedAreaEvent): void {
  const stage = getStageAtSurface(e.surface.index)
  if (stage) stage.getPlayerEdits().forceDelete(findSelected(stage, e.entities), e.player_index)
}

addSelectionToolHandlers(Prototypes.ForceDeleteTool, {
  onSelected: forceDeleteToolUsed,
  onAltSelected: forceDeleteToolUsed,
})

function excludeFromBlueprintsToolUsed(e: OnPlayerSelectedAreaEvent, excluded: boolean): void {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const entities = findSelected(stage, e.entities)
  stage.getPlayerEdits().setExcludedFromBlueprints(entities, stage.stageNumber, excluded, e.player_index)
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
  if (targetStage == stageNumber) return
  const projectEntity = findEntityToSend(entity, stage, true)
  if (!projectEntity) return
  const record = stage.getPlayerEdits().sendToStageInGesture(projectEntity, stageNumber, targetStage, playerIndex)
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
  const isDeleted = stage.getPlayerEdits().forceDelete(findSelected(stage, [entity]), playerIndex)
  if (isDeleted) player.play_sound({ path: "entity-mined/" + name, position })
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

  stage.getPlayerEdits().moveToStage(findSelected(stage, [entity]), stage.stageNumber, e.player_index)
})
