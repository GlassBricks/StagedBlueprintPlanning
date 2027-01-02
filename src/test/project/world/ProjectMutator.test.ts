// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { StageMoveResult } from "../../../project/content/ContentMutator"
import { ReadonlyMap2D } from "../../../project/content/map2d"
import { InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import {
  newProjectEntity,
  ProjectEntity,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../../../project/content/ProjectEntity"
import { PendingUpdate, ProjectMutator, StageMark, WorldUpdater } from "../../../project/world/ProjectMutator"

type Flush = [entity: ProjectEntity, update: PendingUpdate][]

let content: InternalProjectContent
let mutator: ProjectMutator
let flushes: Flush[]
let tileFlushes: ReadonlyMap2D<StageNumber>[]
let duringFlush: (() => void) | nil
let adoptChanges: boolean

before_each(() => {
  adoptChanges = true
  content = newProjectContent()
  flushes = []
  duringFlush = nil
  tileFlushes = []
  const world: WorldUpdater = {
    adopt: () => adoptChanges,
    onFlush({ entities, tiles }) {
      flushes.push(Object.entries(entities))
      tileFlushes.push(tiles)
      const action = duringFlush
      duringFlush = nil
      action?.()
    },
  }
  mutator = new ProjectMutator(content, world)
})

function addEntity(x: number = 0): ProjectEntity {
  const entity = newProjectEntity({ name: "inserter" }, { x, y: 0 }, 0, 1)
  mutator.addEntity(entity)
  flushes = []
  return entity
}

function setStackSize(entity: ProjectEntity, stage: number, value: number): void {
  mutator.adjustEntityValue(entity, stage, { name: "inserter", override_stack_size: value } as never)
}

function marksOf(...marks: [stage: StageNumber, mark: StageMark][]): LuaMap<StageNumber, StageMark> {
  const result = new LuaMap<StageNumber, StageMark>()
  for (const [stage, mark] of marks) result.set(stage, mark)
  return result
}

function connect(fromEntity: ProjectEntity, toEntity: ProjectEntity): void {
  const id = defines.wire_connector_id.circuit_red
  mutator.addWireConnection({ fromEntity, toEntity, fromId: id, toId: id })
}

describe("outside a transaction", () => {
  test("each write flushes at once", () => {
    const entity = addEntity()
    setStackSize(entity, 3, 3)
    expect(flushes).toEqual([[[entity, { minChangedStage: 3 }]]])
    mutator.setEntityLastStage(entity, 4)
    expect(flushes).toHaveLength(2)
    expect(flushes[1]).toEqual([[entity, { lastStageChanged: true }]])
  })
})

describe("gathering", () => {
  test("an added entity", () => {
    const entity = newProjectEntity({ name: "inserter" }, { x: 0, y: 0 }, 0, 1)
    mutator.transaction(() => {
      mutator.addEntity(entity)
      expect(flushes).toEqual([])
    })
    expect(flushes).toEqual([[[entity, { added: true }]]])
  })

  test("an added entity that adopts wires", () => {
    const entity = newProjectEntity({ name: "inserter" }, { x: 0, y: 0 }, 0, 1)
    mutator.transaction(() => {
      mutator.addEntity(entity)
      mutator.adoptWires(entity)
      expect(flushes).toEqual([])
    })
    expect(flushes).toEqual([[[entity, { added: true, adoptWires: true }]]])
  })

  test("a deleted entity", () => {
    const entity = addEntity()
    const deletion = mutator.transaction(() => {
      const record = mutator.deleteEntity(entity)
      expect(flushes).toEqual([])
      return record
    })
    expect(flushes).toEqual([[[entity, { deletion, wiresChanged: true }]]])
  })

  test("several changes: keeps the lowest stage", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      setStackSize(entity, 3, 3)
      setStackSize(entity, 1, 1)
      setStackSize(entity, 2, 2)
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
  })

  test("direction and type change", () => {
    const entity: UndergroundBeltProjectEntity = newProjectEntity(
      { name: "underground-belt", type: "input" },
      { x: 0, y: 0 },
      0,
      1,
    )
    mutator.addEntity(entity)
    flushes = []
    mutator.transaction(() => {
      mutator.setEntityDirection(entity, defines.direction.west)
      mutator.setTypeProperty(entity, "output")
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
  })

  test("several last stage changes: keeps the oldest last stage", () => {
    const entity = addEntity()
    mutator.setEntityLastStage(entity, 5)
    flushes = []
    mutator.transaction(() => {
      mutator.setEntityLastStage(entity, 3)
      mutator.setEntityLastStage(entity, 7)
    })
    expect(flushes).toEqual([[[entity, { lastStageChanged: true, oldLastStage: 5 }]]])
  })

  test("several last stage changes, starting from no last stage", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      mutator.setEntityLastStage(entity, 5)
      mutator.setEntityLastStage(entity, 3)
    })
    expect(flushes).toEqual([[[entity, { lastStageChanged: true }]]])
  })

  test("wires: both ends", () => {
    const entity1 = addEntity(0)
    const entity2 = addEntity(1)
    mutator.transaction(() => connect(entity1, entity2))
    expect(flushes).toEqual([
      [
        [entity1, { wiresChanged: true }],
        [entity2, { wiresChanged: true }],
      ],
    ])
  })

  test("several entities, in the order they were first changed", () => {
    const entity1 = addEntity(0)
    const entity2 = addEntity(1)
    mutator.transaction(() => {
      setStackSize(entity2, 2, 2)
      setStackSize(entity1, 1, 1)
      mutator.setEntityLastStage(entity2, 4)
    })
    expect(flushes).toEqual([
      [
        [entity2, { minChangedStage: 2, lastStageChanged: true }],
        [entity1, { minChangedStage: 1 }],
      ],
    ])
  })
})

describe("adopting a world entity", () => {
  const luaEntity = {} as LuaEntity

  test("marks the stage if the association changed", () => {
    const entity = addEntity()
    mutator.adopt(entity, 2, luaEntity)
    expect(flushes).toEqual([[[entity, { marks: marksOf([2, StageMark.Dirty]) }]]])
  })

  test("does nothing else if it was already the world entity", () => {
    const entity = addEntity()
    adoptChanges = false
    mutator.adopt(entity, 2, luaEntity)
    expect(flushes).toEqual([])
  })

  test("in a transaction: the mark waits, and is gathered with the changes", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      mutator.adopt(entity, 2, luaEntity)
      expect(flushes).toEqual([])
      setStackSize(entity, 3, 3)
    })
    expect(flushes).toEqual([[[entity, { marks: marksOf([2, StageMark.Dirty]), minChangedStage: 3 }]]])
  })
})

describe("marks", () => {
  test("outside a transaction: flush at once", () => {
    const entity = addEntity()
    mutator.markDirty(entity, 3)
    expect(flushes).toEqual([[[entity, { marks: marksOf([3, StageMark.Dirty]) }]]])
  })

  test("each stage has its own mark", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      mutator.markDirty(entity, 3)
      mutator.markDirty(entity, 2)
      mutator.markDirty(entity, 3)
    })
    expect(flushes).toEqual([[[entity, { marks: marksOf([3, StageMark.Dirty], [2, StageMark.Dirty]) }]]])
  })

  test.each<[weaker: StageMark, stronger: StageMark]>([
    [StageMark.Dirty, StageMark.Missing],
    [StageMark.Dirty, StageMark.Rebuild],
    [StageMark.Missing, StageMark.Rebuild],
  ])("weaker mark %s gives way to %s, whichever comes first", (weaker, stronger) => {
    const entity = addEntity()
    const markers = {
      [StageMark.Dirty]: () => mutator.markDirty(entity, 2),
      [StageMark.Missing]: () => mutator.markMissing(entity, 2),
      [StageMark.Rebuild]: () => mutator.markForRebuild(entity, 2),
    }
    for (const order of [
      [weaker, stronger],
      [stronger, weaker],
    ]) {
      flushes = []
      mutator.transaction(() => order.forEach((mark) => markers[mark]()))
      expect(flushes).toEqual([[[entity, { marks: marksOf([2, stronger]) }]]])
    }
  })

  test("dirty without a stage: every stage", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      setStackSize(entity, 3, 3)
      mutator.markDirty(entity)
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
  })
})

describe("transaction", () => {
  test("returns the result of the function", () => {
    expect(mutator.transaction(() => mutator.transaction(() => "result"))).toBe("result")
  })

  test("does not flush if nothing changed", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      expect(mutator.setEntityFirstStage(entity, 1)[0]).toBe(StageMoveResult.NoChange)
    })
    expect(flushes).toEqual([])
  })

  test("a nested one joins the outer one", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      setStackSize(entity, 2, 2)
      mutator.transaction(() => setStackSize(entity, 1, 1))
      expect(flushes).toEqual([])
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
  })
})

describe("a write raised during a flush", () => {
  test("at the end of a transaction: starts a new one", () => {
    const entity1 = addEntity(0)
    const entity2 = addEntity(1)
    duringFlush = () => {
      mutator.transaction(() => {
        setStackSize(entity2, 3, 3)
        setStackSize(entity2, 2, 2)
        expect(flushes).toHaveLength(1)
      })
      expect(flushes).toHaveLength(2)
    }
    mutator.transaction(() => setStackSize(entity1, 1, 1))
    expect(flushes).toEqual([[[entity1, { minChangedStage: 1 }]], [[entity2, { minChangedStage: 2 }]]])
  })
})

describe("an error", () => {
  test("in the outermost transaction: flushes the changes made before it", () => {
    const entity = addEntity()
    expect(() =>
      mutator.transaction(() => {
        setStackSize(entity, 2, 2)
        error("test error")
      }),
    ).toError("test error")
    expect(flushes).toEqual([[[entity, { minChangedStage: 2 }]]])

    setStackSize(entity, 3, 3)
    expect(flushes).toHaveLength(2)
  })

  test("in a nested transaction that the outer one handles: still flushes once, at the outer end", () => {
    const entity = addEntity()
    mutator.transaction(() => {
      const [success] = pcall(() =>
        mutator.transaction(() => {
          setStackSize(entity, 2, 2)
          error("test error")
        }),
      )
      expect(success).toBe(false)
      expect(flushes).toEqual([])
      setStackSize(entity, 3, 3)
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 2 }]]])
  })

  test("in the flush: does not repeat its changes in the next one", () => {
    const entity1 = addEntity(0)
    const entity2 = addEntity(1)
    duringFlush = () => error("test error")
    expect(() => mutator.transaction(() => setStackSize(entity1, 1, 1))).toError("test error")
    flushes = []

    setStackSize(entity2, 2, 2)
    expect(flushes).toEqual([[[entity2, { minChangedStage: 2 }]]])
  })
})

test("discarding a stage flushes the deleted and changed entities together", () => {
  const changed = addEntity(0)
  setStackSize(changed, 3, 3)
  const deleted = newProjectEntity({ name: "inserter" }, { x: 1, y: 0 }, 0, 3)
  mutator.addEntity(deleted)
  flushes = []
  mutator.discardStage(3)
  expect(flushes).toMatchTable([
    [
      [deleted, { deletion: { kind: "delete", entity: deleted }, wiresChanged: true }],
      [changed, { minChangedStage: 3 }],
    ],
  ])
})

test("undoing a change that notifies more than once flushes once", () => {
  const entity = addEntity()
  setStackSize(entity, 3, 3)
  const [, record] = mutator.setEntityFirstStage(entity, 4)
  flushes = []
  expect(mutator.undo(record!)).toBe(true)
  expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
})

test("gathers the first changed stage of each tile", () => {
  mutator.transaction(() => {
    mutator.setTileAtStage({ x: 1, y: 2 }, 3, "concrete")
    mutator.setTileAtStage({ x: 1, y: 2 }, 2, "stone-path")
    mutator.setTileAtStage({ x: 1, y: 2 }, 4, nil)
    mutator.setTileAtStage({ x: 5, y: 2 }, 4, "concrete")
    expect(tileFlushes).toEqual([])
  })
  expect(tileFlushes).toEqual([{ 1: { 2: 2 }, 5: { 2: 4 } }])
})
