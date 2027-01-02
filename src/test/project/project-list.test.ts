import expect, { mock, MockNoSelf } from "tstl-expect"
import { GlobalEvent } from "../../lib/event/GlobalEvent"
import { _deleteAllProjects, createProject, ProjectId } from "../../project/Project"
import {
  getAllProjects,
  getProjectById,
  moveProjectDown,
  moveProjectUp,
  projectCreated,
  projectDeleted,
  projectsReordered,
} from "../../project/project-list"

after_each(() => {
  _deleteAllProjects()
})

function listenTo<A extends any[]>(event: GlobalEvent<A>): MockNoSelf<(...args: A) => void> {
  const listener: MockNoSelf<(...args: A) => void> = mock.fnNoSelf()
  event.addListener(listener)
  after_test(() => event.removeListener(listener))
  return listener
}

describe("addProject()", () => {
  test("appends to list and fires projectCreated", () => {
    const listener = listenTo(projectCreated)

    const project = createProject("Test", 1)

    expect(listener).toHaveBeenCalledWith(project)
    expect(getAllProjects()).toContain(project)
  })
})

describe("removeProject()", () => {
  test("removes from list and fires projectDeleted", () => {
    const listener = listenTo(projectDeleted)

    const project = createProject("Test", 1)
    project.delete()

    expect(listener).toHaveBeenCalledWith(project)
    expect(getAllProjects()).not.toContain(project)
  })
})

describe("getAllProjects()", () => {
  test("returns projects in insertion order", () => {
    const p1 = createProject("A", 1)
    const p2 = createProject("B", 1)
    const p3 = createProject("C", 1)

    const all = getAllProjects()
    expect(all[0]).toBe(p1)
    expect(all[1]).toBe(p2)
    expect(all[2]).toBe(p3)
  })
})

describe("getProjectById()", () => {
  test("returns project by id", () => {
    const project = createProject("Test", 1)
    expect(getProjectById(project.id)).toBe(project)
  })

  test("returns nil for missing id", () => {
    createProject("Test", 1)
    expect(getProjectById(999 as ProjectId)).toBeNil()
  })
})

describe("moveProjectUp()", () => {
  test("swaps with previous and fires projectsReordered", () => {
    const listener = listenTo(projectsReordered)

    const p1 = createProject("A", 1)
    const p2 = createProject("B", 1)

    const result = moveProjectUp(p2)

    expect(result).toBe(true)
    expect(getAllProjects()[0]).toBe(p2)
    expect(getAllProjects()[1]).toBe(p1)
    expect(listener).toHaveBeenCalledWith(p2, p1)
  })

  test("returns false at start of list", () => {
    const p1 = createProject("A", 1)
    createProject("B", 1)

    expect(moveProjectUp(p1)).toBe(false)
  })
})

describe("moveProjectDown()", () => {
  test("swaps with next and fires projectsReordered", () => {
    const listener = listenTo(projectsReordered)

    const p1 = createProject("A", 1)
    const p2 = createProject("B", 1)

    const result = moveProjectDown(p1)

    expect(result).toBe(true)
    expect(getAllProjects()[0]).toBe(p2)
    expect(getAllProjects()[1]).toBe(p1)
    expect(listener).toHaveBeenCalledWith(p2, p1)
  })

  test("returns false at end of list", () => {
    createProject("A", 1)
    const p2 = createProject("B", 1)

    expect(moveProjectDown(p2)).toBe(false)
  })
})
