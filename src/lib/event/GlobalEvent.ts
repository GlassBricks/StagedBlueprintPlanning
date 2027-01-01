// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { runIsolated } from "../protected-action"
import { Func } from "../references"
import { Event } from "./Event"
import { Subscription } from "./Subscription"

type AnyGlobalObserver = Func<(...args: any) => void>

declare const storage: {
  globalEvents?: Record<string, Event<AnyGlobalObserver>>
}

const usedNames = new LuaSet<string>()

/**
 * An event that is not tied to one object.
 *
 * Module-level code uses `addListener`. GUI components use `subscribe`, which is kept in `storage`.
 */
export class GlobalEvent<A extends any[]> {
  private readonly listeners = new LuaSet<(...args: A) => void>()

  constructor(private readonly name: string) {
    if (usedNames.has(name)) error(`GlobalEvent "${name}" already exists`)
    usedNames.add(name)
  }

  addListener(listener: (...args: A) => void): void {
    this.listeners.add(listener)
  }

  removeListener(listener: (...args: A) => void): void {
    this.listeners.delete(listener)
  }

  subscribe(context: Subscription, observer: Func<(...args: A) => void>): Subscription {
    const events = (storage.globalEvents ??= {})
    const event = (events[this.name] ??= new Event())
    return event.subscribe(context, observer)
  }

  /** Listeners run before subscribed components, so that components see state that listeners update. */
  raise(...args: A): void {
    for (const listener of this.listeners) runIsolated(listener, ...args)
    storage.globalEvents?.[this.name]?.raiseIsolated(...args)
  }
}

export function globalEvent<A extends any[]>(name: string): GlobalEvent<A> {
  return new GlobalEvent<A>(name)
}

/** Can be raised in `on_load`, when `storage` is read-only. An error in a listener is not caught. */
export class LoadEvent<A extends any[]> {
  private readonly listeners: Array<(...args: A) => void> = []

  addListener(listener: (...args: A) => void): void {
    this.listeners.push(listener)
  }

  raise(...args: A): void {
    for (const listener of this.listeners) listener(...args)
  }
}
