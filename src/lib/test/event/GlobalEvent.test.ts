// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect, { mock } from "tstl-expect"
import { GlobalEvent, globalEvent, Subscription } from "../../event"
import { _setRaiseIsolatedErrors } from "../../protected-action"
import { Func } from "../../references"
import { proxyGlobalInTest } from "../proxy"

declare const storage: {
  globalEvents?: Record<string, unknown>
}

const eventName = "_test-global-event"
const event: GlobalEvent<[string, number]> = globalEvent(eventName)
const listeners: Array<(this: void, a: string, b: number) => void> = []

function addListener(listener: (this: void, a: string, b: number) => void): void {
  listeners.push(listener)
  event.addListener(listener)
}
function observer(invoke: (a: string, b: number) => void): Func<(a: string, b: number) => void> {
  return { invoke: (a: string, b: number) => invoke(a, b) } as Func<(a: string, b: number) => void>
}

after_each(() => {
  for (const listener of listeners) event.removeListener(listener)
  listeners.length = 0
  delete storage.globalEvents?.[eventName]
})

test("names must be unique", () => {
  expect(() => globalEvent(eventName)).toThrow("already exists")
})

test("calls listeners, then subscribed observers, with all arguments", () => {
  const calls: unknown[] = []
  event.subscribe(
    new Subscription(),
    observer((a, b) => calls.push(["observer", a, b])),
  )
  addListener((a, b) => calls.push(["listener", a, b]))
  event.raise("x", 3)
  expect(calls).toEqual([
    ["listener", "x", 3],
    ["observer", "x", 3],
  ])
})

test("keeps arguments after a nil", () => {
  const received: unknown[] = []
  event.subscribe(
    new Subscription(),
    observer((_, b) => received.push(b)),
  )
  addListener((_, b) => received.push(b))
  event.raise(nil!, 3)
  expect(received).toEqual([3, 3])
})

test("removed listeners are not called", () => {
  const listener = mock.fnNoSelf()
  event.addListener(listener)
  event.removeListener(listener)
  event.raise("x", 1)
  expect(listener).not.toHaveBeenCalled()
})

test("observers are not called after their context is closed", () => {
  const context = new Subscription()
  const fn = mock.fnNoSelf()
  event.subscribe(context, observer(fn))
  event.raise("x", 1)
  context.close()
  event.raise("x", 2)
  expect(fn).toHaveBeenCalledTimes(1)
})

describe("errors", () => {
  before_each(() => {
    proxyGlobalInTest("game")
    rawset(game, "print", mock.fnNoSelf())
  })
  after_each(() => _setRaiseIsolatedErrors(true))

  test("are raised in tests", () => {
    addListener(() => error("listener error"))
    expect(() => event.raise("x", 1)).toThrow("listener error")
  })

  test("do not stop other listeners and observers", () => {
    _setRaiseIsolatedErrors(false)
    const listener = mock.fnNoSelf()
    const fn = mock.fnNoSelf()
    addListener(() => error("listener error"))
    addListener(listener)
    event.subscribe(
      new Subscription(),
      observer(() => error("observer error")),
    )
    event.subscribe(new Subscription(), observer(fn))

    event.raise("x", 1)

    expect(listener).toHaveBeenCalledWith("x", 1)
    expect(fn).toHaveBeenCalledWith("x", 1)
    expect(game.print).toHaveBeenCalledTimes(2)
  })
})
