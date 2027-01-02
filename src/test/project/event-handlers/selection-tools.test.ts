import { LuaEntity } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { CustomInputs, Prototypes, Settings } from "../../../constants"
import { Events } from "../../../lib"
import { Pos } from "../../../lib/geometry"
import { PlayerEdits } from "../../../project/actions"
import { ProjectEntity, StageNumber } from "../../../project/content/ProjectEntity"
import { getProjectPlayerData } from "../../../project/player-project-data"
import { getProjectServices } from "../../../project/project-services"
import { fStubClass } from "../../f-mock"
import { SelectionEvent, setupEntityIntegrationTest } from "../../integration/integration-test-util"

const ctx = setupEntityIntegrationTest(4)
const pos = Pos(10.5, 10.5)
const pos2 = Pos(12.5, 10.5)
const moveTarget = 4

/** In stage 2. */
let entities: ProjectEntity[]
let edits: mock.MockedObject<PlayerEdits>
before_each(() => {
  entities = [ctx.buildEntity(2, { position: pos }), ctx.buildEntity(2, { position: pos2 })]
  edits = fStubClass(ctx.project.getPlayerEdits())
  getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = moveTarget
})

function getAtStage(stage: StageNumber): LuaEntity[] {
  return entities.map((entity) => ctx.wp.getWorldOrPreviewEntity(entity, stage)!)
}
function select(event: SelectionEvent, item: string, stage: StageNumber): void {
  ctx.useTool(event, item, getAtStage(stage))
}
/** Both can be selected in stage 2, where the later one is a preview. */
function buildAtSamePosition(): [earlier: ProjectEntity, later: ProjectEntity] {
  const position = Pos(14.5, 10.5)
  const earlier = ctx.buildEntity(1, { name: "iron-chest", position })
  getProjectServices(ctx.project).mutator.setEntityLastStage(earlier, 2)
  return [earlier, ctx.buildEntity(3, { name: "steel-chest", position })]
}
/** Checks that this is the only call. */
function expectEdit(method: keyof PlayerEdits, ...args: unknown[]): void {
  const calls: [string, unknown[]][] = []
  for (const [name, value] of pairs(edits as unknown as Record<string, unknown>)) {
    if (!mock.isMock(value)) continue
    for (const call of value.calls) calls.push([name, [...(call as unknown[])]])
  }
  expect(calls.map(([name]) => name)).toEqual([method])
  expect(calls[0][1]).toEqual(args)
}

describe("cleanup tool", () => {
  test.each<SelectionEvent>(["on_player_selected_area", "on_player_alt_selected_area"])("%s repairs", (event) => {
    select(event, Prototypes.CleanupTool, 3)
    expectEdit("repair", entities, 3)
  })
  test("repairs the entities of previews", () => {
    select("on_player_selected_area", Prototypes.CleanupTool, 1)
    expectEdit("repair", entities, 1)
  })
  test("reverse select deletes", () => {
    select("on_player_reverse_selected_area", Prototypes.CleanupTool, 3)
    expectEdit("forceDelete", entities, ctx.player.index)
  })
})

describe("stage move tool", () => {
  test("sends entities from their first stage", () => {
    select("on_player_selected_area", Prototypes.StageMoveTool, 2)
    expectEdit("sendToStage", entities, 2, moveTarget, ctx.player.index)
  })
  test("sends no entities from another stage than their first", () => {
    select("on_player_selected_area", Prototypes.StageMoveTool, 3)
    expectEdit("sendToStage", [], 3, moveTarget, ctx.player.index)
  })
  test("alt select sends entities from any stage", () => {
    select("on_player_alt_selected_area", Prototypes.StageMoveTool, 3)
    expectEdit("sendToStage", entities, 3, moveTarget, ctx.player.index)
  })
  test("does nothing if the target is the same stage", () => {
    select("on_player_alt_selected_area", Prototypes.StageMoveTool, moveTarget)
    expect(edits.sendToStage).not.toHaveBeenCalled()
  })
  test.each([1, 3])("reverse select brings entities to stage %d", (stage) => {
    select("on_player_reverse_selected_area", Prototypes.StageMoveTool, stage)
    expectEdit("bringToStage", entities, stage, ctx.player.index)
  })
  test("alt reverse select brings entities down", () => {
    select("on_player_alt_reverse_selected_area", Prototypes.StageMoveTool, 1)
    expectEdit("bringToStage", entities, 1, ctx.player.index)
  })
  test("alt reverse select does not bring entities up", () => {
    select("on_player_alt_reverse_selected_area", Prototypes.StageMoveTool, 3)
    expectEdit("bringToStage", [], 3, ctx.player.index)
  })
  test.each(["earlier", "later"])("sends only the %s of two entities at the same position", (selected) => {
    const [earlier, later] = buildAtSamePosition()
    const entity = selected == "earlier" ? earlier : later
    ctx.useTool("on_player_alt_selected_area", Prototypes.StageMoveTool, [ctx.wp.getWorldOrPreviewEntity(entity, 2)!])
    expectEdit("sendToStage", [entity], 2, moveTarget, ctx.player.index)
  })
})

describe("filtered stage move tool", () => {
  function markForDeconstruction(stage: StageNumber): void {
    ctx.player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
    for (const entity of getAtStage(stage)) {
      Events.raiseFakeEventNamed("on_marked_for_deconstruction", { entity, player_index: ctx.player.index })
    }
  }

  test("sends each entity from its first stage", () => {
    markForDeconstruction(2)
    expect(edits.sendToStageInGesture).toHaveBeenCalledTimes(2)
    for (const entity of entities) {
      expect(edits.sendToStageInGesture).toHaveBeenCalledWith(entity, 2, moveTarget, ctx.player.index)
    }
  })
  test.each([3, moveTarget])("does not send entities from stage %d", (stage) => {
    markForDeconstruction(stage)
    expect(edits.sendToStageInGesture).not.toHaveBeenCalled()
  })
})

describe("stage deconstruct tool", () => {
  test("sets the last stage to the one before", () => {
    select("on_player_selected_area", Prototypes.StageDeconstructTool, 3)
    expectEdit("setLastStage", entities, 2, ctx.player.index)
  })
  test("reverse select sets the last stage to this one", () => {
    select("on_player_reverse_selected_area", Prototypes.StageDeconstructTool, 3)
    expectEdit("setLastStage", entities, 3, ctx.player.index)
  })
  test.each<[SelectionEvent, StageNumber]>([
    ["on_player_selected_area", 3],
    ["on_player_reverse_selected_area", 2],
  ])("%s, if the player's setting is to delete at the next stage", (event, lastStage) => {
    ctx.player.mod_settings[Settings.DeleteAtNextStage] = { value: true }
    after_test(() => (ctx.player.mod_settings[Settings.DeleteAtNextStage] = { value: false }))
    select(event, Prototypes.StageDeconstructTool, 3)
    expectEdit("setLastStage", entities, lastStage, ctx.player.index)
  })
  test("alt select removes the last stage of entities where it is this stage", () => {
    const { mutator } = getProjectServices(ctx.project)
    mutator.setEntityLastStage(entities[0], 3)
    mutator.setEntityLastStage(entities[1], 4)
    select("on_player_alt_selected_area", Prototypes.StageDeconstructTool, 3)
    expectEdit("setLastStage", [entities[0]], nil, ctx.player.index)
  })
})

describe("exclude from blueprints tool", () => {
  test.each([
    { label: "select excludes", event: "on_player_selected_area", excluded: true },
    { label: "alt select includes again", event: "on_player_alt_selected_area", excluded: false },
  ])("$label", ({ event, excluded }) => {
    select(event, Prototypes.ExcludeFromBlueprintsTool, 3)
    expectEdit("setExcludedFromBlueprints", entities, 3, excluded, ctx.player.index)
  })
})

describe("force delete tool", () => {
  test.each<SelectionEvent>(["on_player_selected_area", "on_player_alt_selected_area"])("%s", (event) => {
    select(event, Prototypes.ForceDeleteTool, 3)
    expectEdit("forceDelete", entities, ctx.player.index)
  })
  test.each<[string, boolean[]]>([
    ["only the earlier", [true]],
    ["only the later", [false]],
    ["both", [true, false]],
    ["both, in the other order", [false, true]],
  ])("of two entities at the same position, deletes %s", (_, areEarlier) => {
    const [earlier, later] = buildAtSamePosition()
    const selected = areEarlier.map((isEarlier) => (isEarlier ? earlier : later))
    ctx.useTool(
      "on_player_selected_area",
      Prototypes.ForceDeleteTool,
      selected.map((entity) => ctx.wp.getWorldOrPreviewEntity(entity, 2)!),
    )
    expectEdit("forceDelete", selected, ctx.player.index)
  })
})

describe.each([
  ["entity", 3],
  ["preview", 1],
])("custom inputs on a selected %s", (_, stage) => {
  function press(input: CustomInputs): void {
    const entity = getAtStage(stage)[0]
    ctx.player.teleport(pos, ctx.surfaces[stage - 1])
    ctx.player.selected = entity
    expect(ctx.player.selected).toEqual(entity)
    Events.raiseFakeEvent(input, { player_index: ctx.player.index, cursor_position: pos })
  }
  test("move to this stage", () => {
    press(CustomInputs.MoveToThisStage)
    expectEdit("moveToStage", [entities[0]], stage, ctx.player.index)
  })
  test("force delete", () => {
    press(CustomInputs.ForceDelete)
    expectEdit("forceDelete", [entities[0]], ctx.player.index)
  })
})

describe("staged copy and cut", () => {
  const stage = 2

  function expectCopied(): void {
    expect(ctx.player.is_cursor_blueprint()).toBe(true)
    const blueprintEntities = ctx.player.cursor_stack!.get_blueprint_entities()!
    expect(blueprintEntities.map((entity) => entity.name)).toEqual(["inserter", "inserter"])
  }

  test("staged copy", () => {
    select("on_player_selected_area", Prototypes.StagedCopyTool, stage)
    expectCopied()
    expect(ctx.player.blueprint_to_setup.is_blueprint).toBe(false)
  })
  test("staged copy, alt select", () => {
    select("on_player_alt_selected_area", Prototypes.StagedCopyTool, stage)
    expect(ctx.player.cursor_stack?.valid_for_read).toBe(false)
    ctx.player.opened = nil
    expectCopied()
  })
  test("staged cut", () => {
    select("on_player_selected_area", Prototypes.StagedCutTool, stage)
    expectCopied()
    expectEdit("forceDelete", entities, ctx.player.index)
  })
})
