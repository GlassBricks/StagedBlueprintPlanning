import { LuaInventory } from "factorio:runtime"
import expect from "tstl-expect"
import { getReferencedStage } from "../../blueprints/stage-reference"
import { BlueprintBookTemplate } from "../../project/BlueprintBookTemplate"
import { _deleteAllProjects, createProject, Project } from "../../project/Project"

after_each(() => {
  _deleteAllProjects()
})

test("get() returns nil initially", () => {
  const template = new BlueprintBookTemplate()
  expect(template.get("Test")).toBeNil()
})

test("getOrCreate() creates book with correct stage references", () => {
  const project = createProject("Test", 3)
  const template = project.settings.blueprintBookTemplate
  const book = template.getOrCreate(project, project.settings.projectName.get())

  assert(book.is_blueprint_book)
  expect(book.label).toBe("Test")
  const inv = book.get_inventory(defines.inventory.item_main)!
  expect(inv.length).toBe(project.settings.stageCount())
  for (const i of $range(1, project.settings.stageCount())) {
    const referencedStage = getReferencedStage(inv[i - 1])
    expect(referencedStage).toBe(project.getStage(i))
  }
})

test("reset() destroys inventory, subsequent get() returns nil", () => {
  const project = createProject("Test", 2)
  const template = project.settings.blueprintBookTemplate
  const book = template.getOrCreate(project, project.settings.projectName.get())
  template.reset()
  expect(template.get("Test")).toBeNil()
  expect(book.valid).toBe(false)
})

test("get() sets label to projectName", () => {
  const project = createProject("Test", 2)
  const template = project.settings.blueprintBookTemplate
  template.getOrCreate(project, "Test")
  const book = template.get("New Name")
  expect(book).not.toBeNil()
  expect(book!.label).toBe("New Name")
})

test("getOrCreate() makes a new book if the old one was deleted", () => {
  const project = createProject("Test", 2)
  const template = project.settings.blueprintBookTemplate
  template.getOrCreate(project, "Test").clear()
  expect(template.get("Test")).toBeNil()
  expect(template.getOrCreate(project, "Test").is_blueprint_book).toBe(true)
})

describe("onStageInserted()", () => {
  function createWithEmptySlots(stageCount: number, ...emptySlots: number[]): [Project, LuaInventory] {
    const project = createProject("Test", stageCount)
    const book = project.settings.blueprintBookTemplate.getOrCreate(project, "Test")
    const inventory = book.get_inventory(defines.inventory.item_main)!
    for (const slot of emptySlots) inventory[slot - 1].clear()
    return [project, inventory]
  }

  test("inserts references at the start, in the middle and at the end", () => {
    const [project, inventory] = createWithEmptySlots(3)
    for (const insertedStage of [2, 4, 1, 7]) {
      project.insertStage(insertedStage)
      for (const stage of $range(1, project.settings.stageCount())) {
        expect(getReferencedStage(inventory[stage - 1])).toBe(project.getStage(stage))
      }
    }
  })

  test("uses the slot of the new stage if it is empty", () => {
    const [project, inventory] = createWithEmptySlots(3, 2)
    project.insertStage(2)
    expect(getReferencedStage(inventory[2 - 1])).toBe(project.getStage(2))
  })

  test("only moves references up to the next empty slot", () => {
    const [project, inventory] = createWithEmptySlots(5, 4)
    project.insertStage(2)
    for (const stage of [2, 3, 4]) expect(getReferencedStage(inventory[stage - 1])).toBe(project.getStage(stage))
  })

  test("adds a slot if only the slots before the new stage are empty", () => {
    const [project, inventory] = createWithEmptySlots(5, 2, 3)
    project.insertStage(5)
    for (const stage of [5, 6]) expect(getReferencedStage(inventory[stage - 1])).toBe(project.getStage(stage))
    for (const stage of [2, 3]) expect(inventory[stage - 1].valid_for_read).toBe(false)
  })
})
