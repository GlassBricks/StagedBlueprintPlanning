import { LuaPlayer, SurfaceIndex } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { Events, getPlayerData, Mutable } from "../../lib"
import { BBox, Pos } from "../../lib/geometry"
import { getPlayer } from "../../lib/test/misc"
import { getProjectPlayerData } from "../../project/player-project-data"
import { _deleteAllProjects, createProject, Project } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { pushModItem } from "../../project/undo/mod-items"
import { exitProject, playerCurrentStage, teleportToStage } from "../../ui/player-current-stage"
import { pressUndo } from "../undo-util"
import { raiseBuilt } from "./integration-test-util"

declare const storage: StorageWithPlayer

const pos = Pos(0.5, 0.5)

let player: LuaPlayer
let project: Project
let savedData: PlayerData | nil

function setPlayerData(data: PlayerData | nil): void {
  ;(storage.players as Mutable<GlobalPlayerData>)[player.index] = data
}

before_each(() => {
  player = getPlayer()
  player.teleport([0, 0], 1 as SurfaceIndex)
  project = createProject("Test", 3)
  savedData = getPlayerData(player.index)
  setPlayerData(nil)
})

after_each(() => {
  player.clear_cursor()
  player.teleport([0, 0], 1 as SurfaceIndex)
  _deleteAllProjects()
  getPlayerData(player.index).tempBpInventory?.destroy()
  setPlayerData(savedData)
})

test("surface change before player init updates current stage", () => {
  const stage = project.getStage(2)!
  player.teleport([0, 0], stage.getSurface())
  after_ticks(1, () => {
    expect(playerCurrentStage(player.index).get()).toBe(stage)
  })
})

test("navigates between stages", () => {
  teleportToStage(player, project.getStage(1)!)
  teleportToStage(player, project.getStage(2)!)
  exitProject(player)
  expect(player.surface_index).toBe(1)
  expect(getProjectPlayerData(player.index, project)!.lastStage).toBe(2)
})

test("deletes project", () => {
  project.delete()
  expect(project.valid).toBe(false)
})

test("pushes and undoes a mod item", () => {
  const chest = project.getStage(1)!.getSurface().create_entity({ name: "iron-chest", position: pos, force: "player" })!
  const entity = raiseBuilt(chest)
  const [, record] = getProjectServices(project).mutator.setEntityFirstStage(entity, 2)
  pushModItem(project.id, player.index, [record!])

  pressUndo(player)
  expect(entity.firstStage).toBe(1)
})

test("gui and editor events do not error", () => {
  Events.raiseFakeEventNamed("on_gui_closed", {
    player_index: player.index,
    gui_type: defines.gui_type.custom,
  })
  Events.raiseFakeEventNamed("on_player_toggled_map_editor", { player_index: player.index })
})

test("staged cut copies and deletes entities", () => {
  const surface = project.getStage(1)!.getSurface()
  const entity = surface.create_entity({ name: "iron-chest", position: pos, force: "player" })!
  raiseBuilt(entity)

  Events.raiseFakeEventNamed("on_player_selected_area", {
    player_index: player.index,
    item: Prototypes.StagedCutTool,
    surface,
    area: BBox.around(pos, 5),
    entities: [entity],
    tiles: [],
  })

  expect(entity.valid).toBe(false)
  const stack = player.cursor_stack!
  expect(stack.valid_for_read && stack.is_blueprint).toBe(true)
  expect(stack.get_blueprint_entities()!).toHaveLength(1)
})
