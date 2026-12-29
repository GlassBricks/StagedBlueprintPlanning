import { LuaPlayer, SurfaceIndex } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { Prototypes } from "../../constants"
import { Events, getPlayerData, Mutable } from "../../lib"
import { BBox, Pos } from "../../lib/geometry"
import { UndoHandler } from "../../project/actions"
import { getProjectPlayerData } from "../../project/player-project-data"
import { _deleteAllProjects, createProject, Project } from "../../project/Project"
import { exitProject, playerCurrentStage, teleportToStage } from "../../ui/player-current-stage"
import { pressUndo } from "../undo-util"

declare const storage: StorageWithPlayer

const undoFn = mock.fnNoSelf<(player: LuaPlayer, data: string) => void>()
const TestUndo = UndoHandler("<missing player data test>", undoFn)

const pos = Pos(0.5, 0.5)

let player: LuaPlayer
let project: Project
let savedData: PlayerData | nil

function setPlayerData(data: PlayerData | nil): void {
  ;(storage.players as Mutable<GlobalPlayerData>)[player.index] = data
}

before_each(() => {
  player = game.players[1]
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

test("can navigate between stages", () => {
  teleportToStage(player, project.getStage(1)!)
  teleportToStage(player, project.getStage(2)!)
  exitProject(player)
  expect(player.surface_index).toBe(1)
  expect(getProjectPlayerData(player.index, project)!.lastStage).toBe(2)
})

test("can delete project", () => {
  project.delete()
  expect(project.valid).toBe(false)
})

test("can register and perform undo", () => {
  TestUndo.register(player, "data")
  pressUndo(player)
  expect(undoFn).toHaveBeenCalledWith(player, "data")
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
  project.actions.addNewEntity(entity, 1, nil)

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
