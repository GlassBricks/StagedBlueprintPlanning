// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintInsertPlan } from "factorio:runtime"
import expect from "tstl-expect"
import {
  filterOutInventories,
  getInventoriesFromRequests,
  mergeItemRequests,
  partitionInventoryFromRequest,
  partitionInventoryFromRequests,
  partitionModulesAndRemoveGridRequests,
} from "../../entity/item-requests"

test("partitionInventoryFromRequest() with mixed items", () => {
  const request: BlueprintInsertPlan = {
    id: { name: "iron-plate" },
    items: {
      grid_count: 1,
      in_inventory: [
        { inventory: defines.inventory.crafter_input, stack: 0 },
        { inventory: defines.inventory.crafter_modules, stack: 2 },
        { inventory: defines.inventory.crafter_output, stack: 1 },
      ],
    },
  }
  const [withModules, withoutModules] = partitionInventoryFromRequest(request, defines.inventory.crafter_modules)
  expect(withModules).toEqual({
    id: { name: "iron-plate" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 2 }],
    },
  })
  expect(withoutModules).toEqual({
    id: { name: "iron-plate" },
    items: {
      in_inventory: [
        { inventory: defines.inventory.crafter_input, stack: 0 },
        { inventory: defines.inventory.crafter_output, stack: 1 },
      ],
    },
  })
})

test("partitionInventoryFromRequest() with matching only", () => {
  const request: BlueprintInsertPlan = {
    id: { name: "iron-plate" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 2 }],
    },
  }
  const [withModules, withoutModules] = partitionInventoryFromRequest(request, defines.inventory.crafter_modules)
  expect(withModules).toEqual(request)
  expect(withoutModules).toBeNil()
})

test("partitionInventoryFromRequest() with non-matching only", () => {
  const request: BlueprintInsertPlan = {
    id: { name: "iron-plate" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 2 }],
    },
  }
  const [withOutput, withoutOutput] = partitionInventoryFromRequest(request, defines.inventory.crafter_output)
  expect(withOutput).toBeNil()
  expect(withoutOutput).toEqual(request)
})

test("partitionInventoryFromRequests() with mixed requests", () => {
  const requests: BlueprintInsertPlan[] = [
    {
      id: { name: "iron-plate" },
      items: {
        in_inventory: [
          { inventory: defines.inventory.crafter_input, stack: 0 },
          { inventory: defines.inventory.crafter_modules, stack: 1 },
        ],
      },
    },
    {
      id: { name: "copper-plate" },
      items: {
        in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 0 }],
      },
    },
  ]
  const [withModules, withoutModules] = partitionInventoryFromRequests(requests, defines.inventory.crafter_modules)
  expect(withModules!).toHaveLength(2)
  expect(withoutModules!).toHaveLength(1)
  expect(withoutModules![0].id.name).toBe("iron-plate")
})

test("partitionModulesAndRemoveGridRequests() with modules only", () => {
  const requests: BlueprintInsertPlan[] = [
    {
      id: { name: "speed-module" },
      items: {
        in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 0 }],
      },
    },
  ]
  const [modules, nonModules] = partitionModulesAndRemoveGridRequests(requests, "assembling-machine-1")
  expect(modules!).toHaveLength(1)
  expect(modules![0].id.name).toBe("speed-module")
  expect(nonModules).toBeNil()
})

test("mergeItemRequests() with overlapping requests", () => {
  const plan1: BlueprintInsertPlan = {
    id: { name: "productivity-module" },
    items: {
      in_inventory: [
        { inventory: defines.inventory.crafter_input, stack: 0 },
        { inventory: defines.inventory.crafter_output, stack: 1 },
      ],
    },
  }

  const plan2: BlueprintInsertPlan = {
    id: { name: "productivity-module" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 2 }],
    },
  }

  const plan3: BlueprintInsertPlan = {
    id: { name: "iron-plate" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_input, stack: 2 }],
    },
  }

  const merged = mergeItemRequests([plan1, plan2, plan3])

  expect(merged).toHaveLength(2)
  expect(merged[0]).toEqual({
    id: { name: "productivity-module" },
    items: {
      in_inventory: [
        { inventory: defines.inventory.crafter_input, stack: 0 },
        { inventory: defines.inventory.crafter_output, stack: 1 },
        { inventory: defines.inventory.crafter_modules, stack: 2 },
      ],
    },
  })
  expect(merged[1]).toBe(plan3)
})

test("mergeItemRequests() does not change the given plans", () => {
  const id = { name: "energy-shield-equipment" }
  const inInventory = (stack: number): BlueprintInsertPlan => ({
    id,
    items: { in_inventory: [{ inventory: defines.inventory.car_trunk, stack }] },
  })
  const plans: BlueprintInsertPlan[] = [{ id, items: { grid_count: 1 } }, inInventory(0), inInventory(1)]
  const before = serpent.block(plans)

  const merged = mergeItemRequests(plans)

  expect(merged[0].items.in_inventory!).toHaveLength(2)
  expect(serpent.block(plans)).toBe(before)
})

test("mergeItemRequests() with non-overlapping requests", () => {
  const plan1: BlueprintInsertPlan = {
    id: { name: "iron-plate" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_input, stack: 0 }],
    },
  }

  const plan2: BlueprintInsertPlan = {
    id: { name: "copper-plate" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_input, stack: 1 }],
    },
  }

  const merged = mergeItemRequests([plan1, plan2])

  expect(merged).toHaveLength(2)
  expect(merged).toEqual([plan1, plan2])
})

test("getInventoriesFromRequests() extracts all unique inventories", () => {
  const requests: BlueprintInsertPlan[] = [
    {
      id: { name: "iron-plate" },
      items: {
        in_inventory: [
          { inventory: defines.inventory.crafter_input, stack: 0 },
          { inventory: defines.inventory.crafter_output, stack: 1 },
        ],
      },
    },
    {
      id: { name: "copper-plate" },
      items: {
        in_inventory: [{ inventory: defines.inventory.crafter_input, stack: 2 }],
      },
    },
    {
      id: { name: "steel-plate" },
      items: {
        grid_count: 1,
      },
    },
  ]

  const inventories = getInventoriesFromRequests(requests)

  expect(inventories.has(defines.inventory.crafter_input)).toBe(true)
  expect(inventories.has(defines.inventory.crafter_output)).toBe(true)
  expect(inventories.has(defines.inventory.crafter_modules)).toBe(false)
})

test("filterOutInventories() removes requests targeting excluded inventories", () => {
  const requests: BlueprintInsertPlan[] = [
    {
      id: { name: "iron-plate" },
      items: {
        in_inventory: [
          { inventory: defines.inventory.crafter_input, stack: 0 },
          { inventory: defines.inventory.crafter_modules, stack: 1 },
        ],
      },
    },
    {
      id: { name: "copper-plate" },
      items: {
        in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 0 }],
      },
    },
    {
      id: { name: "steel-plate" },
      items: {
        grid_count: 2,
        in_inventory: [{ inventory: defines.inventory.crafter_input, stack: 0 }],
      },
    },
  ]

  const result = filterOutInventories(requests, newLuaSet(defines.inventory.crafter_modules))!

  expect(result).toHaveLength(2)
  expect(result[0]).toEqual({
    id: { name: "iron-plate" },
    items: {
      in_inventory: [{ inventory: defines.inventory.crafter_input, stack: 0 }],
    },
  })
  expect(result[1]).toEqual({
    id: { name: "steel-plate" },
    items: {
      grid_count: 2,
      in_inventory: [{ inventory: defines.inventory.crafter_input, stack: 0 }],
    },
  })
})
