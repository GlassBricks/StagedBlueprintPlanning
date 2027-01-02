import expect from "tstl-expect"
import { DelayedEvent } from "../delayed-event"

test("calls handler with the value after the delay", () => {
  let eventValue: string | nil
  const testDelayedEvent = DelayedEvent("_test", (args: string) => {
    eventValue = args
  })
  testDelayedEvent("foo")
  expect(eventValue).toBeNil()
  after_ticks(1, () => {
    expect(eventValue).toBe("foo")
  })
})
