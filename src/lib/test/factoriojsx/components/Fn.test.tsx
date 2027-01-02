// Copyright (c) 2022 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LocalisedString } from "factorio:runtime"
import expect from "tstl-expect"
import { property } from "../../../event"
import { FactorioJsx } from "../../../factoriojsx"
import { Fn } from "../../../factoriojsx/components"
import { ElementWrapper, testRender } from "../../gui"

function findLabels(root: ElementWrapper): LocalisedString[] {
  return root.findAll("label").map((x) => x.element.caption)
}

test("re-renders when the property changes", () => {
  const val = property("one")
  const wrapper = testRender(<Fn from={val} uses="flow" map={{ invoke: (x) => <label caption={x} /> }} />)
  expect(findLabels(wrapper)).toEqual(["one"])
  val.set("two")
  expect(findLabels(wrapper)).toEqual(["two"])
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
  expect(findLabels(wrapper)).toEqual(["two"])
  expect(innerCalls).toEqual(["one", "two"])
})
