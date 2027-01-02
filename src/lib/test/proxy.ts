// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

export function proxyGlobalInTest(globalName: string): void {
  const originalValue = (_G as any)[globalName]
  after_test(() => ((_G as any)[globalName] = originalValue))
  const proxied = setmetatable({}, {
    __index: originalValue,
    __newindex: originalValue,
    original: originalValue,
  } as LuaMetatable<any>)
  ;(_G as any)[globalName] = proxied
}
