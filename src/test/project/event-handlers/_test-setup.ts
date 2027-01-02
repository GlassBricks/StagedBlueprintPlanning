import { LuaPlayer, LuaSurface } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { Pos } from "../../../lib/geometry"
import { PlayerEdits, TileActions, WorldEdits } from "../../../project/actions"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { EntityId } from "../../../project/content/ProjectEntity"
import { UndoRecord } from "../../../project/content/undo-record"
import { _assertInValidState, _resetState } from "../../../project/event-handlers"
import { _deleteAllProjects, createProject, Project } from "../../../project/Project"
import { getProjectServices } from "../../../project/project-services"
import { fStubClass } from "../../f-mock"
import { pressUndo } from "../../undo-util"

type RecordingAction = {
  [K in keyof WorldEdits]: WorldEdits[K] extends (...args: never) => UndoRecord | nil ? K : never
}[keyof WorldEdits]

export type MockedActionsProject = Omit<Project, "getWorldEdits" | "getPlayerEdits" | "getTileActions"> & {
  getWorldEdits(): WorldEdits & mock.MockedObject<WorldEdits>
  getPlayerEdits(): PlayerEdits & mock.MockedObject<PlayerEdits>
  getTileActions(): TileActions & mock.MockedObject<TileActions>
}

export interface EventHandlerTestContext {
  getProject(): MockedActionsProject
  getSurface(): LuaSurface
  getPlayer(): LuaPlayer
  getExpectedNumCalls(): number
  setExpectedNumCalls(n: number): void
  /** Until the end of the test, the action returns a new undo record each time. */
  stubRecords(action: RecordingAction): void
  /** Presses undo, which must undo the records that the methods returned in this test. */
  assertUndoesRecords(numRecords: number): void
}

export const pos = Pos(0.5, 0.5)

export function setupEventHandlerTests(): EventHandlerTestContext {
  let project: MockedActionsProject
  let surface: LuaSurface
  let player: LuaPlayer
  let expectedNumCalls = 1
  let records: UndoRecord[]
  let undo: mock.MockedObject<ContentMutator>["undo"]

  before_all(() => {
    player = game.players[1]
    const realProject = createProject("Test", 2)
    const worldEdits = realProject.getWorldEdits()
    fStubClass(worldEdits)
    fStubClass(realProject.getPlayerEdits())
    fStubClass(realProject.getTileActions())
    undo = mock.on(getProjectServices(realProject).mutator, "undo", true)
    // Edits inside a transaction must still be called.
    worldEdits.transaction = (fn) => worldEdits.transactions.transaction(fn)
    project = realProject as any
    surface = project.getStage(1)!.getSurface()
    player.teleport(pos, surface)
  })
  before_each(() => {
    mock.clear(project.getWorldEdits())
    mock.clear(project.getPlayerEdits())
    mock.clear(project.getTileActions())
    undo.clear()
    player.teleport(pos, surface)
  })
  after_all(() => {
    _deleteAllProjects()
  })

  before_each(() => {
    _resetState()
    expectedNumCalls = 1
    surface.find_entities().forEach((e) => e.destroy())
    project.getWorldEdits().onEntityPossiblyUpdated.returns({} as any)
    mock.clear(project.getWorldEdits())
    mock.clear(project.getPlayerEdits())
    mock.clear(project.getTileActions())
    undo.clear()
  })
  after_each(() => {
    _assertInValidState()
    player?.cursor_stack?.clear()

    let totalCalls = 0
    const calls = new LuaMap<string, number>()
    for (const mocked of [project.getWorldEdits(), project.getPlayerEdits(), project.getTileActions()]) {
      for (const [key, value] of pairs(mocked as unknown as Record<string, unknown>)) {
        if (!mock.isMock(value)) continue
        totalCalls += value.calls.length
        calls.set(key, value.calls.length)
      }
    }
    if (totalCalls != expectedNumCalls) {
      error(
        `Expected ${expectedNumCalls} calls, got ${totalCalls} calls.\n` +
          Object.entries(calls)
            .filter(([, v]) => v > 0)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n"),
      )
    }
  })

  before_each(() => {
    records = []
  })
  function makeRecord(): UndoRecord {
    const entity = (records.length + 1) as EntityId
    return { kind: "last-stage", epoch: 1, entity, oldLastStage: nil, newLastStage: 1 }
  }

  return {
    getProject: () => project,
    getSurface: () => surface,
    getPlayer: () => player,
    getExpectedNumCalls: () => expectedNumCalls,
    setExpectedNumCalls: (n: number) => {
      expectedNumCalls = n
    },
    stubRecords(action) {
      const worldEdits = project.getWorldEdits() as unknown as mock.MockedObject<
        Record<RecordingAction, () => UndoRecord | nil>
      >
      const stub = worldEdits[action]
      stub.invokes(() => {
        const record = makeRecord()
        records.push(record)
        return record
      })
      after_test(() => stub.returns(nil))
    },
    assertUndoesRecords(numRecords) {
      expect(records).toHaveLength(numRecords)
      pressUndo(player)
      expect(undo.calls.map(([record]) => record)).toEqual([...records].reverse())
    },
  }
}
