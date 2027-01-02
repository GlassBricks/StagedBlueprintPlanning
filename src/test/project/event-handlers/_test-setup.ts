import { LuaPlayer, LuaSurface } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import * as _createBpWithStageInfo from "../../../blueprints/create-blueprint-with-stage-info"
import { Pos } from "../../../lib/geometry"
import { ProjectActions, TileActions } from "../../../project/actions"
import { EntityId } from "../../../project/content/ProjectEntity"
import { UndoRecord } from "../../../project/content/undo-record"
import { _assertInValidState, _resetState } from "../../../project/event-handlers"
import { _deleteAllProjects, createProject, Project } from "../../../project/Project"
import { fStubClass } from "../../f-mock"
import { moduleMock } from "../../module-mock"
import { pressUndo } from "../../undo-util"

type RecordingAction = {
  [K in keyof ProjectActions]: ProjectActions[K] extends (...args: never) => UndoRecord | nil ? K : never
}[keyof ProjectActions]

export type MockedActionsProject = Omit<Project, "getActions" | "getTileActions"> & {
  getActions(): ProjectActions & mock.MockedObject<ProjectActions>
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
  /** Presses undo, which must undo the records that the actions returned in this test. */
  assertUndoesRecords(numRecords: number): void
  CreateBpWithStageInfo: ReturnType<typeof moduleMock<typeof _createBpWithStageInfo>>
}

export const pos = Pos(0.5, 0.5)

export function setupEventHandlerTests(): EventHandlerTestContext {
  let project: MockedActionsProject
  let surface: LuaSurface
  let player: LuaPlayer
  let expectedNumCalls = 1
  let records: UndoRecord[]

  const CreateBpWithStageInfo = moduleMock(_createBpWithStageInfo, false)

  before_all(() => {
    player = game.players[1]
    const realProject = createProject("Test", 2)
    const actions = realProject.getActions()
    fStubClass(actions)
    fStubClass(realProject.getTileActions())
    // Actions inside a transaction must still be called.
    actions.transaction = (fn) => actions.transactions.transaction(fn)
    project = realProject as any
    surface = project.getStage(1)!.getSurface()
    player.teleport(pos, surface)
  })
  before_each(() => {
    mock.clear(project.getActions())
    mock.clear(project.getTileActions())
    player.teleport(pos, surface)
  })
  after_all(() => {
    _deleteAllProjects()
  })

  before_each(() => {
    _resetState()
    expectedNumCalls = 1
    surface.find_entities().forEach((e) => e.destroy())
    project.getActions().onEntityPossiblyUpdated.returns({} as any)
    mock.clear(project.getActions())
    mock.clear(project.getTileActions())
  })
  after_each(() => {
    _assertInValidState()
    player?.cursor_stack?.clear()

    let totalCalls = 0
    const calls = new LuaMap<string, number>()
    for (const mocked of [project.getActions(), project.getTileActions(), CreateBpWithStageInfo]) {
      for (const [key, value] of pairs(mocked as Record<string, unknown>)) {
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
      const actions = project.getActions() as unknown as mock.MockedObject<
        Record<RecordingAction, () => UndoRecord | nil>
      >
      const stub = actions[action]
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
      expect(project.getActions().onGestureUndone).toHaveBeenCalledTimes(1).and.toHaveBeenCalledWith(records)
      project.getActions().onGestureUndone.clear()
    },
    CreateBpWithStageInfo,
  }
}
