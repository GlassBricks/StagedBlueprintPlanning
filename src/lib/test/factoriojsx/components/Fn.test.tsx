// Copyright (c) 2022 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { property } from "../../../event"
import { FactorioJsx } from "../../../factoriojsx"
import { Fn } from "../../../factoriojsx/components"
import { testRender } from "../../gui"

test("fn", () => {
  const val = property("one")
  const wrapper = testRender(<Fn from={val} uses="flow" map={{ invoke: (x) => <label caption={x} /> }} />)
  function findLabels() {
    return wrapper.findAll("label").map((x) => x.element.caption)
  }

  expect(findLabels()).toEqual(["one"])
  val.set("two")
  expect(findLabels()).toEqual(["two"])
})

test("nested Fn on the same property does not error when the outer one re-renders", () => {
  const val = property("one")
  const innerCalls: string[] = []
  const inner = () => (
    <Fn
      from={val}
      uses="flow"
      map={{
        invoke: (x) => {
          innerCalls.push(x)
          return <label caption={x} />
        },
      }}
    />
  )
  const wrapper = testRender(<Fn from={val} uses="flow" map={{ invoke: inner }} />)
  expect(innerCalls).toEqual(["one"])

  val.set("two")
  expect(wrapper.findAll("label").map((x) => x.element.caption)).toEqual(["two"])
  expect(innerCalls).toEqual(["one", "two"])
})
