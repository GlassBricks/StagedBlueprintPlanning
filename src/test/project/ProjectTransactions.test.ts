// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { MutableProjectContent, newProjectContent, StageMoveResult } from "../../entity/ProjectContent"
import { newProjectEntity, ProjectEntity, StageNumber, UndergroundBeltProjectEntity } from "../../entity/ProjectEntity"
import { PendingUpdate, ProjectTransactions, StageMark } from "../../project/ProjectTransactions"

type Flush = [entity: ProjectEntity, update: PendingUpdate][]

let content: MutableProjectContent
let transactions: ProjectTransactions
let flushes: Flush[]
let discards: unknown[][]
let duringFlush: (() => void) | nil
let adoptChanges: boolean

before_each(() => {
  adoptChanges = true
  content = newProjectContent()
  flushes = []
  discards = []
  duringFlush = nil
  transactions = new ProjectTransactions({
    adopt: () => adoptChanges,
    onFlush(updates) {
      flushes.push(Object.entries(updates))
      const action = duringFlush
      duringFlush = nil
      action?.()
    },
    onStageDiscarded: (...args) => discards.push(args),
  })
  content.setObserver(transactions)
})

function addEntity(x: number = 0): ProjectEntity {
  const entity = newProjectEntity({ name: "inserter" }, { x, y: 0 }, 0, 1)
  content.addEntity(entity)
  flushes = []
  return entity
}

function setStackSize(entity: ProjectEntity, stage: number, value: number): void {
  content.adjustEntityValue(entity, stage, { name: "inserter", override_stack_size: value } as never)
}

function marksOf(...marks: [stage: StageNumber, mark: StageMark][]): LuaMap<StageNumber, StageMark> {
  const result = new LuaMap<StageNumber, StageMark>()
  for (const [stage, mark] of marks) result.set(stage, mark)
  return result
}

function connect(fromEntity: ProjectEntity, toEntity: ProjectEntity): void {
  const id = defines.wire_connector_id.circuit_red
  content.addWireConnection({ fromEntity, toEntity, fromId: id, toId: id })
}

describe("outside a transaction", () => {
  test("each write flushes at once", () => {
    const entity = addEntity()
    setStackSize(entity, 3, 3)
    expect(flushes).toEqual([[[entity, { minChangedStage: 3 }]]])
    const [, removal] = content.setEntityLastStage(entity, 4)
    expect(flushes).toHaveLength(2)
    expect(flushes[1]).toEqual([[entity, { lastStageChanged: true, removal }]])
  })

  test("flush with nothing pending does nothing", () => {
    addEntity()
    transactions.flush()
    expect(flushes).toEqual([])
  })
})

describe("gathering", () => {
  test("an added entity", () => {
    const entity = newProjectEntity({ name: "inserter" }, { x: 0, y: 0 }, 0, 1)
    transactions.transaction(() => {
      content.addEntity(entity)
      expect(flushes).toEqual([])
    })
    expect(flushes).toEqual([[[entity, { added: true }]]])
  })

  test("a deleted entity", () => {
    const entity = addEntity()
    const removal = transactions.transaction(() => {
      const record = content.deleteEntity(entity)
      expect(flushes).toEqual([])
      return record
    })
    expect(flushes).toEqual([[[entity, { removal, wiresChanged: true }]]])
  })

  test("several changes: keeps the lowest stage", () => {
    const entity = addEntity()
    transactions.transaction(() => {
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
    content.addEntity(entity)
    flushes = []
    transactions.transaction(() => {
      content.setEntityDirection(entity, defines.direction.west)
      content.setTypeProperty(entity, "output")
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
  })

  test("several last stage changes: keeps the oldest last stage", () => {
    const entity = addEntity()
    content.setEntityLastStage(entity, 5)
    flushes = []
    const removal = transactions.transaction(() => {
      content.setEntityLastStage(entity, 3)
      return content.setEntityLastStage(entity, 7)[1]
    })
    expect(flushes).toEqual([[[entity, { lastStageChanged: true, oldLastStage: 5, removal }]]])
  })

  test("several last stage changes, starting from no last stage", () => {
    const entity = addEntity()
    const removal = transactions.transaction(() => {
      content.setEntityLastStage(entity, 5)
      return content.setEntityLastStage(entity, 3)[1]
    })
    expect(flushes).toEqual([[[entity, { lastStageChanged: true, removal }]]])
  })

  test("wires: both ends", () => {
    const entity1 = addEntity(0)
    const entity2 = addEntity(1)
    transactions.transaction(() => connect(entity1, entity2))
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
    const removal = transactions.transaction(() => {
      setStackSize(entity2, 2, 2)
      setStackSize(entity1, 1, 1)
      return content.setEntityLastStage(entity2, 4)[1]
    })
    expect(flushes).toEqual([
      [
        [entity2, { minChangedStage: 2, lastStageChanged: true, removal }],
        [entity1, { minChangedStage: 1 }],
      ],
    ])
  })
})

describe("adopting a world entity", () => {
  const luaEntity = {} as LuaEntity

  test("marks the stage if the association changed", () => {
    const entity = addEntity()
    transactions.adopt(entity, 2, luaEntity)
    expect(flushes).toEqual([[[entity, { marks: marksOf([2, "dirty"]) }]]])
  })

  test("does nothing else if it was already the world entity", () => {
    const entity = addEntity()
    adoptChanges = false
    transactions.adopt(entity, 2, luaEntity)
    expect(flushes).toEqual([])
  })

  test("in a transaction: the mark waits, and is gathered with the changes", () => {
    const entity = addEntity()
    transactions.transaction(() => {
      transactions.adopt(entity, 2, luaEntity)
      expect(flushes).toEqual([])
      setStackSize(entity, 3, 3)
    })
    expect(flushes).toEqual([[[entity, { marks: marksOf([2, "dirty"]), minChangedStage: 3 }]]])
  })
})

describe("marks", () => {
  test("outside a transaction: flush at once", () => {
    const entity = addEntity()
    transactions.markDirty(entity, 3)
    expect(flushes).toEqual([[[entity, { marks: marksOf([3, "dirty"]) }]]])
  })

  test("each stage has its own mark", () => {
    const entity = addEntity()
    transactions.transaction(() => {
      transactions.markDirty(entity, 3)
      transactions.markDirty(entity, 2)
      transactions.markDirty(entity, 3)
    })
    expect(flushes).toEqual([[[entity, { marks: marksOf([3, "dirty"], [2, "dirty"]) }]]])
  })

  test.each<[weaker: StageMark, stronger: StageMark]>([
    ["dirty", "missing"],
    ["dirty", "rebuild"],
    ["missing", "rebuild"],
  ])("%s gives way to %s, whichever comes first", (weaker, stronger) => {
    const entity = addEntity()
    const markers = {
      dirty: () => transactions.markDirty(entity, 2),
      missing: () => transactions.markMissing(entity, 2),
      rebuild: () => transactions.markForRebuild(entity, 2),
    }
    for (const order of [
      [weaker, stronger],
      [stronger, weaker],
    ]) {
      flushes = []
      transactions.transaction(() => order.forEach((mark) => markers[mark]()))
      expect(flushes).toEqual([[[entity, { marks: marksOf([2, stronger]) }]]])
    }
  })

  test("dirty without a stage: every stage", () => {
    const entity = addEntity()
    transactions.transaction(() => {
      setStackSize(entity, 3, 3)
      transactions.markDirty(entity)
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
  })
})

describe("transaction", () => {
  test("returns the result of the function", () => {
    expect(transactions.transaction(() => transactions.transaction(() => "result"))).toBe("result")
  })

  test("does not flush if nothing changed", () => {
    const entity = addEntity()
    transactions.transaction(() => {
      expect(content.setEntityFirstStage(entity, 1)[0]).toBe(StageMoveResult.NoChange)
    })
    expect(flushes).toEqual([])
  })

  test("a nested one joins the outer one", () => {
    const entity = addEntity()
    transactions.transaction(() => {
      setStackSize(entity, 2, 2)
      transactions.transaction(() => setStackSize(entity, 1, 1))
      expect(flushes).toEqual([])
    })
    expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
  })

  test("flush inside one updates the world now, and the end only with what changed after that", () => {
    const entity = addEntity()
    transactions.transaction(() => {
      setStackSize(entity, 1, 1)
      transactions.transaction(() => transactions.flush())
      expect(flushes).toEqual([[[entity, { minChangedStage: 1 }]]])
      setStackSize(entity, 3, 3)
      expect(flushes).toHaveLength(1)
    })
    expect(flushes).toHaveLength(2)
    expect(flushes[1]).toEqual([[entity, { minChangedStage: 3 }]])
  })
})

describe("a write raised during a flush", () => {
  test("at the end of a transaction: starts a new one", () => {
    const entity1 = addEntity(0)
    const entity2 = addEntity(1)
    duringFlush = () => {
      transactions.transaction(() => {
        setStackSize(entity2, 3, 3)
        setStackSize(entity2, 2, 2)
        expect(flushes).toHaveLength(1)
      })
      expect(flushes).toHaveLength(2)
    }
    transactions.transaction(() => setStackSize(entity1, 1, 1))
    expect(flushes).toEqual([[[entity1, { minChangedStage: 1 }]], [[entity2, { minChangedStage: 2 }]]])
  })

  test("inside a transaction: joins it", () => {
    const entity1 = addEntity(0)
    const entity2 = addEntity(1)
    duringFlush = () => setStackSize(entity2, 2, 2)
    transactions.transaction(() => {
      setStackSize(entity1, 1, 1)
      transactions.flush()
      expect(flushes).toEqual([[[entity1, { minChangedStage: 1 }]]])
    })
    expect(flushes).toHaveLength(2)
    expect(flushes[1]).toEqual([[entity2, { minChangedStage: 2 }]])
  })
})

describe("an error", () => {
  test("in the outermost transaction: flushes the changes made before it", () => {
    const entity = addEntity()
    expect(() =>
      transactions.transaction(() => {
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
    transactions.transaction(() => {
      const [success] = pcall(() =>
        transactions.transaction(() => {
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
    expect(() => transactions.transaction(() => setStackSize(entity1, 1, 1))).toError("test error")
    flushes = []

    setStackSize(entity2, 2, 2)
    expect(flushes).toEqual([[[entity2, { minChangedStage: 2 }]]])
  })
})

describe("discarding a stage", () => {
  test("is passed on, after the deletions", () => {
    const entity = addEntity()
    const deleted = newProjectEntity({ name: "inserter" }, { x: 1, y: 0 }, 0, 3)
    content.addEntity(deleted)
    flushes = []
    content.discardStage(3)
    expect(flushes).toMatchTable([[[deleted, { removal: { kind: "delete", entity: deleted }, wiresChanged: true }]]])
    expect(discards).toEqual([[3, [deleted], [], []]])
    expect(content.hasEntity(entity)).toBe(true)
  })

  test("raises an error inside a transaction, as gathered stage numbers would be wrong", () => {
    addEntity()
    expect(() => transactions.transaction(() => content.discardStage(3))).toError("inside a transaction")
    expect(discards).toEqual([])
  })
})
