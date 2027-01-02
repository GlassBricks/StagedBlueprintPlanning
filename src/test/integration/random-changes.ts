// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaRandomGenerator, LuaSurface, SurfaceCreateEntity, UnitNumber } from "factorio:runtime"
import { Prototypes } from "../../constants"
import { Entity } from "../../entity/Entity"
import { isPreviewEntity } from "../../entity/prototype-info"
import { BBox, Pos, Position } from "../../lib/geometry"
import { _assertCorrect } from "../../project/content/ProjectContent"
import { isWorldEntityProjectEntity, ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { getProjectPlayerData } from "../../project/player-project-data"
import { getProjectServices } from "../../project/project-services"
import { clearUndoStacks } from "../undo-util"
import { assertEntityCorrect, EntityTestContext } from "./integration-test-util"

const { east, west, north } = defines.direction

/** Each kind has its own places, close enough for belts to pair up and poles to connect. */
const entityKinds: { names: string[]; positions: Position[]; directions: defines.direction[] }[] = [
  {
    names: ["underground-belt", "fast-underground-belt"],
    positions: [0, 1, 2, 3, 4, 5, 6, 7].map((x) => Pos(x + 0.5, 5.5)),
    directions: [east, west],
  },
  {
    names: ["inserter", "fast-inserter"],
    positions: [1, 4, 7].map((x) => Pos(x + 0.5, 1.5)),
    directions: [north, east],
  },
  {
    names: ["assembling-machine-2", "assembling-machine-3"],
    positions: [2, 8].map((x) => Pos(x + 0.5, -2.5)),
    directions: [north],
  },
  {
    names: ["medium-electric-pole"],
    positions: [1, 4, 7, 10].map((x) => Pos(x + 0.5, 8.5)),
    directions: [north],
  },
]
const recipes = ["iron-gear-wheel", "copper-cable", "iron-stick", "none"]
const qualities = ["normal", "legendary"]

/** Entities can't be on water, so it is blocked where there is one. */
const tileNames = ["concrete", "stone-path", "water"]
/** Around and under the entities. */
const tileArea = BBox.coords(0, -4, 11, 10)
const maxStages = 5
const minStages = 3

/** Makes random changes, as a player can, and checks after each that the project and the world match. */
export class RandomChanges {
  private readonly random: LuaRandomGenerator
  private readonly log: string[] = []

  private readonly steps: Record<string, () => string | nil> = {
    build: () => this.build(false),
    "build by hand": () => this.build(true),
    upgrade: () => this.upgrade(),
    rotate: () => this.rotate(),
    "change settings": () => this.changeSettings(),
    "reset or move down settings": () => this.resetOrMoveDownSettings(),
    wire: () => this.dragWire(),
    move: () => this.move(),
    "set last stage": () => this.setLastStage(),
    mine: () => this.mine(),
    "force delete": () => this.forceDelete(),
    kill: () => this.kill(),
    "set tile": () => this.setTile(),
    // Rarer, as it is slow, and undo does not work past it.
    "change stages": () => (this.random(1, 2) == 1 ? this.changeStages() : nil),
    undo: () => this.undo(),
    redo: () => this.redo(),
  }

  constructor(
    private readonly ctx: EntityTestContext,
    private readonly seed: number,
  ) {
    this.random = game.create_random_generator(seed)
    clearUndoStacks(ctx.player)
    for (const surface of ctx.surfaces) resetTiles(surface)
  }

  /** One round per tick, as some events are only handled in the next tick. */
  run(rounds: number): void {
    const errorLog = mockLog()
    after_test(errorLog.restore)
    on_tick(() => {
      const [success, message] = xpcall(
        () => {
          this.check(errorLog)
          if (this.log.length < rounds) this.step()
          this.check(errorLog)
        },
        (e: unknown) => debug.traceback(tostring(e)),
      )
      if (!success) {
        errorLog.restore()
        // The test runner cuts what is after a stack trace.
        error(`Seed ${this.seed}, after these steps:\n${this.log.join("\n")}\n\n${message}`)
      }
      if (this.log.length >= rounds) done()
    })
  }

  private step(): void {
    const names = Object.keys(this.steps)
    // Some steps do nothing, if what they need does not exist.
    let numTries = 0
    while (numTries++ < 100) {
      const name = this.pick(names)
      const index = this.log.length
      this.log[index] = `${name}, not finished`
      const description = this.steps[name]()
      if (description != nil) {
        this.log[index] = `${index + 1}. ${name}: ${description}`
        return
      }
      this.log.pop()
    }
    error("Found nothing to do")
  }

  // === Checks ===

  private check(errorLog: ErrorLog): void {
    if (errorLog.errors.length > 0) error(`Errors were caught:\n${errorLog.errors.join("\n")}`)
    const { project, wp, surfaces } = this.ctx
    _assertCorrect(project.content)
    for (const entity of project.content.allEntities()) {
      const [success, message] = pcall(assertEntityCorrect, project, entity, "any", wp)
      const { name } = entity.firstValue
      if (!success) error(`${name} at ${entity.position.x}, ${entity.position.y} is not correct: ${message}`)
    }
    for (const [stage, surface] of ipairs(surfaces)) {
      this.checkIsAllInProject(stage, surface)
      this.checkUndergroundErrors(stage, surface)
      this.checkTiles(stage, surface)
    }
  }

  private checkTiles(stage: StageNumber, surface: LuaSurface): void {
    const { tiles } = this.ctx.project.content
    for (const [x, y] of tileArea.iterateTiles()) {
      const expected = tiles.get(x, y)?.getTileAtStage(stage)
      const actual = surface.get_tile(x, y).name
      // The default tile can be water, if that was there before.
      const isCorrect = expected != nil ? actual == expected : actual == "water" || !tileNames.includes(actual)
      if (!isCorrect) error(`Tile at ${x}, ${y} in stage ${stage} is ${actual}, but should be ${expected ?? "default"}`)
    }
  }

  /** A belt can only be of the wrong type if its neighbour, which is always of the other type, would be otherwise. */
  private checkUndergroundErrors(stage: StageNumber, surface: LuaSurface): void {
    const hasError = (belt: LuaEntity) => {
      const entity = this.ctx.project.content.findCompatibleWithLuaEntity(belt, nil, stage)!
      return this.ctx.wp.hasErrorAt(entity, stage)
    }
    for (const belt of surface.find_entities_filtered({ type: "underground-belt" })) {
      if (!hasError(belt)) continue
      const neighbor = belt.underground_belt_neighbour
      if (!neighbor || hasError(neighbor)) error(`${describeEntity(belt)} in stage ${stage} should be flipped`)
    }
  }

  private checkIsAllInProject(stage: StageNumber, surface: LuaSurface): void {
    const { project, wp } = this.ctx
    const known = new LuaSet<UnitNumber>()
    for (const entity of project.content.allEntities()) {
      const worldEntity = wp.getWorldOrPreviewEntity(entity, stage)
      if (worldEntity) known.add(worldEntity.unit_number!)
    }
    for (const worldEntity of surface.find_entities()) {
      if (!isWorldEntityProjectEntity(worldEntity) && !isPreviewEntity(worldEntity)) continue
      if (!known.has(worldEntity.unit_number!)) {
        error(`${describeEntity(worldEntity)} in stage ${stage} is not in the project`)
      }
    }
  }

  // === Random choices ===

  private pick<T extends AnyNotNil>(options: readonly T[]): T {
    return options[this.random(1, options.length) - 1]
  }
  private pickStage(): StageNumber {
    return this.random(1, this.ctx.surfaces.length)
  }
  private pickEntity(matches: (entity: ProjectEntity) => boolean = () => true): ProjectEntity | nil {
    const entities = this.ctx.project.content.allEntities().filter((entity) => matches(entity))
    return entities.length > 0 ? this.pick(entities) : nil
  }
  private pickWorldEntity(
    matches?: (entity: ProjectEntity) => boolean,
  ): LuaMultiReturn<[ProjectEntity, StageNumber, LuaEntity] | []> {
    const entity = this.pickEntity(matches)
    const stage = this.pickStage()
    const worldEntity = entity && this.ctx.wp.getWorldEntity(entity, stage)
    if (!worldEntity) return $multi()
    return $multi(entity, stage, worldEntity)
  }

  // === Steps. Each returns what it did, or nil if it did nothing. ===

  private build(byHand: boolean): string | nil {
    const { names, positions, directions } = this.pick(entityKinds)
    const stage = this.pickStage()
    const args = {
      name: this.pick(names),
      position: this.pick(positions),
      direction: this.pick(directions),
    }
    if (byHand) {
      this.ctx.buildByHand(stage, args.name, args.position, args.direction)
    } else {
      const surface = this.ctx.surfaces[stage - 1]
      const type = args.name.includes("underground") ? this.pick(["input", "output"] as const) : nil
      const params = { ...args, type, force: "player" } as SurfaceCreateEntity
      if (!surface.can_place_entity(params)) return nil
      surface.create_entity({ ...params, raise_built: true })
    }
    return `${serpent.line(args)} in stage ${stage}`
  }

  private upgrade(): string | nil {
    const [, stage, worldEntity] = this.pickWorldEntity()
    if (!worldEntity) return nil
    const { names } = entityKinds.find((kind) => kind.names.includes(worldEntity.name))!
    const target = { name: this.pick(names), quality: this.pick(qualities) }
    const oldQuality = worldEntity.quality.name
    if (target.name == worldEntity.name && target.quality == oldQuality) return nil
    const description = `${describeEntity(worldEntity)} (${oldQuality}) to ${target.name} (${target.quality}) in stage ${stage}`
    worldEntity.order_upgrade({ target, force: "player", player: this.ctx.player })
    return description
  }

  private rotate(): string | nil {
    const [, stage, worldEntity] = this.pickWorldEntity()
    if (!worldEntity || !worldEntity.rotatable) return nil
    const description = `${describeEntity(worldEntity)} in stage ${stage}`
    return worldEntity.rotate({ by_player: this.ctx.player }) ? description : nil
  }

  private kill(): string | nil {
    const [, stage, worldEntity] = this.pickWorldEntity()
    if (!worldEntity) return nil
    const description = `${describeEntity(worldEntity)} in stage ${stage}`
    worldEntity.destructible = true
    return worldEntity.die() ? description : nil
  }

  private changeSettings(): string | nil {
    const [, stage, worldEntity] = this.pickWorldEntity(
      (entity) => entity.getType() == "inserter" || entity.getType() == "assembling-machine",
    )
    if (!worldEntity) return nil
    let value: string | number
    if (worldEntity.type == "inserter") {
      value = this.random(1, 3)
      worldEntity.inserter_stack_size_override = value
    } else {
      const recipe = this.pick(recipes)
      const quality = this.pick(qualities)
      value = `${recipe} (${quality})`
      worldEntity.set_recipe(recipe == "none" ? nil : recipe, quality)
    }
    const description = `${describeEntity(worldEntity)} to ${value} in stage ${stage}`
    luaEntityPossiblyUpdated(worldEntity, this.ctx.player.index)
    return description
  }

  private resetOrMoveDownSettings(): string | nil {
    const [entity, stage, worldEntity] = this.pickWorldEntity((e) => e.hasStageDiff())
    const diff = entity?.getStageDiff(stage)
    if (!entity || !worldEntity || !diff) return nil
    const prop = this.pick<keyof Entity | true>([...(Object.keys(diff) as (keyof Entity)[]), true])
    const method = this.pick(["resetProp", "movePropDown"] as const)
    const description = `${method} ${tostring(prop)} of ${describeEntity(worldEntity)} in stage ${stage}`
    this.ctx.project.getPlayerEdits()[method](entity, stage, prop, this.ctx.player.index)
    return description
  }

  private dragWire(): string | nil {
    const { wp } = this.ctx
    const isPole = (entity: ProjectEntity) => entity.getType() == "electric-pole"
    const [from, stage, worldFrom] = this.pickWorldEntity(isPole)
    if (!from) return nil
    const worldTo = wp.getWorldEntity(this.pickEntity(isPole)!, stage)
    if (!worldTo || worldTo == worldFrom) return nil

    const color = this.pick(["red-wire", "copper-wire"] as const)
    this.ctx.dragWire(color, worldFrom, worldTo)
    return `${color} from ${describeEntity(worldFrom)} to ${describeEntity(worldTo)} in stage ${stage}`
  }

  private move(): string | nil {
    const entity = this.pickEntity()
    if (!entity) return nil
    const stage = this.pickStage()
    const worldEntity = this.ctx.wp.getWorldOrPreviewEntity(entity, stage)
    if (!worldEntity) return nil

    const description = `${describeEntity(worldEntity)}, from stage ${stage}`
    const isSent = this.pick([true, false])
    if (!isSent) {
      this.ctx.useTool("on_player_reverse_selected_area", Prototypes.StageMoveTool, [worldEntity])
      return `${description}, brought`
    }
    const target = this.pickStage()
    getProjectPlayerData(this.ctx.player.index, this.ctx.project)!.moveTargetStage = target
    this.ctx.useTool("on_player_alt_selected_area", Prototypes.StageMoveTool, [worldEntity])
    return `${description}, sent to ${target}`
  }

  private setLastStage(): string | nil {
    const [, stage, worldEntity] = this.pickWorldEntity()
    if (!worldEntity) return nil
    const isSet = this.pick([true, false])
    const event = isSet ? "on_player_selected_area" : "on_player_alt_selected_area"
    const description = `${describeEntity(worldEntity)} in stage ${stage}, ${isSet ? "set" : "removed"}`
    this.ctx.useTool(event, Prototypes.StageDeconstructTool, [worldEntity])
    return description
  }

  private mine(): string | nil {
    const [, stage, worldEntity] = this.pickWorldEntity()
    if (!worldEntity || !worldEntity.minable) return nil
    const description = `${describeEntity(worldEntity)} in stage ${stage}`
    this.ctx.player.teleport([4, 11], worldEntity.surface)
    return this.ctx.player.mine_entity(worldEntity, true) ? description : nil
  }

  private forceDelete(): string | nil {
    const [, stage, worldEntity] = this.pickWorldEntity()
    if (!worldEntity) return nil
    const description = `${describeEntity(worldEntity)} in stage ${stage}`
    this.ctx.useTool("on_player_selected_area", Prototypes.ForceDeleteTool, [worldEntity])
    return description
  }

  private setTile(): string | nil {
    const stage = this.pickStage()
    const position = Pos(this.random(0, 10), this.random(-4, 9))
    const name = this.pick([...tileNames, "none"])
    // A player can't do this either.
    if (name == "water" && this.hasEntityAt(this.ctx.surfaces[stage - 1], position)) return nil
    getProjectServices(this.ctx.project).mutator.setTileAtStage(position, stage, name == "none" ? nil : name)
    return `${name} at ${position.x}, ${position.y} in stage ${stage}`
  }

  private hasEntityAt(surface: LuaSurface, { x, y }: Position): boolean {
    return surface.count_entities_filtered({ area: [Pos(x, y), Pos(x + 1, y + 1)], collision_mask: "object" }) > 0
  }

  private changeStages(): string | nil {
    const { project, player, surfaces } = this.ctx
    const numStages = surfaces.length
    const kind = this.pick(["insert", "merge", "discard"])
    if (numStages == (kind == "insert" ? maxStages : minStages)) return nil

    const stage = this.random(1, kind == "insert" ? numStages + 1 : numStages)
    if (kind == "merge" && this.wouldMergeOverlap(stage)) return nil
    player.teleport([4, 11], game.surfaces[1])
    if (kind == "insert") {
      project.insertStage(stage)
    } else {
      const surface = surfaces[stage - 1]
      if (kind == "merge") project.mergeStage(stage)
      else project.discardStage(stage)
      // In tests, surfaces are used again instead of deleted, which would also remove their undo items.
      resetTiles(surface)
      clearUndoStacks(player)
    }
    this.ctx.surfaces = project.getAllStages().map((s) => s.getSurface())
    return `${kind} ${stage}`
  }

  /**
   * Whether an entity ends in the first of the merged stages, and another starts at its position in the second. Known
   * issue: both are then in the same stage.
   */
  private wouldMergeOverlap(stage: StageNumber): boolean {
    const { content } = this.ctx.project
    const firstMerged = math.max(stage - 1, 1)
    return content
      .allEntities()
      .some(
        ({ lastStage, firstValue, position }) =>
          lastStage == firstMerged &&
          content.findCompatibleEntity(firstValue.name, position, nil, firstMerged + 1) != nil,
      )
  }

  private undo(): string | nil {
    const stack = this.ctx.player.undo_redo_stack
    if (stack.get_undo_item_count() == 0) return nil
    const actions = stack.get_undo_item(1).map((action) => action.type)
    stack.undo()
    return actions.join()
  }

  private redo(): string | nil {
    const stack = this.ctx.player.undo_redo_stack
    if (stack.get_redo_item_count() == 0) return nil
    const actions = stack.get_redo_item(1).map((action) => action.type)
    stack.redo()
    return actions.join()
  }
}

interface ErrorLog {
  readonly errors: string[]
  restore(this: void): void
}

/** `protectedAction` catches errors, and only logs them. */
function mockLog(): ErrorLog {
  const errors: string[] = []
  const globals = globalThis as unknown as { log: (this: void, message: unknown) => void }
  const oldLog = globals.log
  globals.log = (message) => {
    errors.push(serpent.block(message))
    oldLog(message)
  }
  return {
    errors,
    restore() {
      globals.log = oldLog
    },
  }
}

function resetTiles(surface: LuaSurface): void {
  surface.build_checkerboard(tileArea)
}

function describeEntity(entity: LuaEntity): string {
  const type = entity.type == "underground-belt" ? ` (${entity.belt_to_ground_type})` : ""
  return `${entity.name}${type} at ${entity.position.x}, ${entity.position.y}`
}
