// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { getPrototypeInfo, RotationType } from "../../entity/prototype-info"

describe("getPrototypeInfo()", () => {
  function getEntityCategory(name: string): string {
    return getPrototypeInfo().nameToCategory.get(name) ?? "unknown"
  }
  test.each(["inserter", "iron-chest"])("%s has a category", (name) => {
    expect(getEntityCategory(name)).not.toBe("unknown")
  })
  test("entities of same type and size have same category", () => {
    expect(getEntityCategory("fast-inserter")).toBe(getEntityCategory("inserter"))
  })
  test("long-handed inserter has different category than inserter", () => {
    if (!("bobinserters" in script.active_mods)) {
      expect(getEntityCategory("inserter")).not.toBe(getEntityCategory("long-handed-inserter"))
    }
  })
  test("logistic-container has same category as container", () => {
    expect(getEntityCategory("passive-provider-chest")).toBe(getEntityCategory("iron-chest"))
  })
  test("transport belt has no fast-replace-group in category", () => {
    expect(getEntityCategory("fast-transport-belt")).not.toInclude("|transport-belt|")
  })

  test("blueprintableTiles includes concrete", () => {
    expect(getPrototypeInfo().blueprintableTiles).toHaveKey("concrete")
  })

  test("inserters and underground pipe have rotation type AnyDirection", () => {
    expect(getPrototypeInfo().rotationTypes.get("inserter")).toBe(RotationType.AnyDirection)
    expect(getPrototypeInfo().rotationTypes.get("pipe-to-ground")).toBe(RotationType.AnyDirection)
  })
})
