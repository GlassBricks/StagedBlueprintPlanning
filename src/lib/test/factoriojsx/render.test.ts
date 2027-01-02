// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  BaseGuiElement,
  LocalisedString,
  OnGuiClickEvent,
  OnGuiOpenedEvent,
  OnGuiTextChangedEvent,
} from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { PRecord } from "../../_util"
import { _numObservers, property } from "../../event"
import {
  ButtonElement,
  ChooseElemButtonElement,
  ClassComponent,
  Component,
  destroy,
  Element,
  FlowElement,
  FunctionalComponent,
  getComponentInstance,
  GuiEventHandler,
  moveGuiElements,
  RenderContext,
  SliderElement,
  TabbedPaneElement,
  TextBoxElement,
  TextFieldElement,
} from "../../factoriojsx"
import { RegisterClass } from "../../references"
import { testRender } from "../gui"

declare const storage: {
  players: GlobalPlayerData
  guiElements?: PRecord<number, { element: BaseGuiElement }>
}

describe("render()", () => {
  test("sets spec property", () => {
    const spec: FlowElement = {
      type: "flow",
      direction: "vertical",
    }
    expect(testRender(spec).element.direction).toBe("vertical")
  })

  test("sets element property", () => {
    const spec: ChooseElemButtonElement = {
      type: "choose-elem-button",
      elem_type: "item",
      locked: true,
    }
    expect(testRender(spec).element.locked).toBe(true)
  })

  test("listens to source property", () => {
    const v = property<LocalisedString>("one")
    const spec: FlowElement = {
      type: "flow",
      caption: v,
    }
    const element = testRender(spec).element
    expect(element.caption).toBe("one")
    v.set("two")
    expect(element.caption).toBe("two")
  })

  test("changes style using style property", () => {
    const prop = property("mod_gui_button")
    const spec: ButtonElement = {
      type: "button",
      style: prop,
    }
    const element = testRender(spec).element
    expect(element.style.name).toBe("mod_gui_button")
    prop.set("mini_button")
    expect(element.style.name).toBe("mini_button")
  })

  test("calls setter method when source property changes", () => {
    const value = property(1)
    const spec: SliderElement = {
      type: "slider",
      value_step: value,
    }
    const element = testRender(spec).element
    expect(element.get_slider_value_step()).toBe(1)
    value.set(2)
    expect(element.get_slider_value_step()).toBe(2)
  })

  test("updates slider minimum from source property", () => {
    const value = property(1)
    const spec: SliderElement = {
      type: "slider",
      minimum_value: value,
      maximum_value: 5,
    }
    const element = testRender(spec).element
    expect(element.get_slider_minimum()).toBe(1)
    expect(element.get_slider_maximum()).toBe(5)
    value.set(2)
    expect(element.get_slider_minimum()).toBe(2)
    expect(element.get_slider_maximum()).toBe(5)
  })

  test("updates slider maximum from source property", () => {
    const value = property(5)
    const spec: SliderElement = {
      type: "slider",
      minimum_value: 1,
      maximum_value: value,
    }
    const element = testRender(spec).element
    expect(element.get_slider_minimum()).toBe(1)
    expect(element.get_slider_maximum()).toBe(5)
    value.set(6)
    expect(element.get_slider_minimum()).toBe(1)
    expect(element.get_slider_maximum()).toBe(6)
  })

  test("does not allow source on create-only property", () => {
    const v = property<"vertical" | "horizontal">("vertical")
    const spec: FlowElement = {
      type: "flow",
      direction: v as any,
    }
    expect(() => {
      testRender(spec)
    }).toError()
  })

  test("adds child", () => {
    const spec: FlowElement = {
      type: "flow",
      children: [
        {
          type: "button",
          caption: "hi",
        },
      ],
    }
    const element = testRender(spec).element
    expect(element.children[0].type).toBe("button")
    expect(element.children[0].caption).toBe("hi")
  })

  test("adds multiple children", () => {
    const spec: FlowElement = {
      type: "flow",
      children: [
        {
          type: "button",
          caption: "hi",
        },
        {
          type: "button",
          caption: "bye",
        },
      ],
    }
    const element = testRender(spec).element
    expect(element.children[0].type).toBe("button")
    expect(element.children[0].caption).toBe("hi")
    expect(element.children[1].type).toBe("button")
    expect(element.children[1].caption).toBe("bye")
  })
})

describe("styleMod", () => {
  test("sets property", () => {
    const spec: FlowElement = {
      type: "flow",
      styleMod: {
        left_padding: 3,
      },
    }
    expect(testRender(spec).element.style.left_padding).toBe(3)
  })

  test("sets setter property", () => {
    const spec: FlowElement = {
      type: "flow",
      styleMod: {
        padding: [3, 3],
      },
    }
    expect(testRender(spec).element.style.left_padding).toBe(3)
  })

  test("listens to source property", () => {
    const value = property(1)
    const spec: FlowElement = {
      type: "flow",
      styleMod: {
        padding: value,
      },
    }
    const element = testRender(spec).element
    expect(element.style.left_padding).toBe(1)
    value.set(2)
    expect(element.style.left_padding).toBe(2)
  })

  test("persists after style change", () => {
    const styleValue = property("mod_gui_button")
    const value = property(1)
    const spec: ButtonElement = {
      type: "button",
      style: styleValue,
      styleMod: {
        padding: value,
        margin: 2,
      },
    }

    const element = testRender(spec).element
    expect(element.style.left_padding).toBe(1)
    expect(element.style.left_margin).toBe(2)
    styleValue.set("mini_button")
    expect(element.style.left_padding).toBe(1)
    expect(element.style.left_margin).toBe(2)
  })
})

describe("destroy()", () => {
  test("makes the element invalid", () => {
    const spec: FlowElement = {
      type: "flow",
      direction: "vertical",
    }
    const element = testRender(spec).element
    destroy(element)
    expect(element.valid).toBe(false)
  })

  test("ends subscriptions", () => {
    const source = property("hi")
    const spec: FlowElement = {
      type: "flow",
      caption: source,
    }
    const element = testRender(spec).element
    expect(_numObservers(source)).toBe(1)
    destroy(element)
    after_ticks(2, () => {
      expect(_numObservers(source)).toBe(0)
    })
  })

  test("ends child subscriptions", () => {
    const source = property("hi")
    const spec: FlowElement = {
      type: "flow",
      children: [
        {
          type: "flow",
          children: [
            {
              type: "button",
              caption: source,
            },
          ],
        },
      ],
    }
    const element = testRender(spec).element

    expect(_numObservers(source)).toBe(1)
    destroy(element)
    after_ticks(2, () => {
      expect(_numObservers(source)).toBe(0)
    })
  })
})

test("moveGuiElements() moves instances from player data", () => {
  const element = testRender({ type: "label", caption: property("hi") }).element
  const oldData = storage.players[element.player_index] as { guiElements?: typeof storage.guiElements }
  const instances = storage.guiElements
  oldData.guiElements = instances
  storage.guiElements = nil

  moveGuiElements()

  const [registrationNumber] = script.register_on_object_destroyed(element)
  expect(storage.guiElements![registrationNumber]).toBe(instances![registrationNumber])
  expect(oldData.guiElements).toBeNil()
})

test("calls handlers for gui events", () => {
  const func = mock.fn<GuiEventHandler["invoke"]>()
  const spec: TextFieldElement = {
    type: "textfield",
    on_gui_click: { invoke: func },
    on_gui_opened: { invoke: func },
    on_gui_text_changed: { invoke: func },
  }
  const element = testRender(spec).element

  expect(func).not.toHaveBeenCalled()

  const fakeClickEvent: OnGuiClickEvent = {
    element: element,
    name: defines.events.on_gui_click,
    player_index: element.player_index,
    tick: game.tick,
    alt: false,
    button: defines.mouse_button_type.left,
    control: false,
    shift: false,
    cursor_display_location: nil!,
  }
  script.get_event_handler(defines.events.on_gui_click)(fakeClickEvent)
  expect(func).toHaveBeenCalledWith(fakeClickEvent)

  const fakeOpenEvent: OnGuiOpenedEvent = {
    element: element,
    name: defines.events.on_gui_opened,
    player_index: element.player_index,
    tick: game.tick,
    gui_type: defines.gui_type.custom,
  }
  script.get_event_handler(defines.events.on_gui_opened)(fakeOpenEvent)
  expect(func).toHaveBeenCalledWith(fakeOpenEvent)

  const fakeTextChangeEvent: OnGuiTextChangedEvent = {
    element: element,
    name: defines.events.on_gui_text_changed,
    player_index: element.player_index,
    tick: game.tick,
    text: "hi",
  }
  script.get_event_handler(defines.events.on_gui_text_changed)(fakeTextChangeEvent)
  expect(func).toHaveBeenCalledWith(fakeTextChangeEvent)
})

test("binds text to a property in both directions", () => {
  const val = property("one")
  const spec: TextBoxElement = {
    type: "text-box",
    text: val,
  }
  const element = testRender(spec).element

  expect(val.get()).toBe("one")
  expect(element.text).toBe("one")

  element.text = "two"
  const fakeEvent: OnGuiTextChangedEvent = {
    element: element,
    name: defines.events.on_gui_text_changed,
    player_index: element.player_index,
    tick: game.tick,
    text: "two",
  }
  script.get_event_handler(defines.events.on_gui_text_changed)(fakeEvent)

  expect(val.get()).toBe("two")

  val.set("three")
  expect(element.text).toBe("three")
})

test("calls onCreate with the element", () => {
  let createdElement: unknown
  const spec: FlowElement = {
    type: "flow",
    onCreate(e) {
      createdElement = e
    },
  }

  expect(testRender(spec).element).toBe(createdElement)
})

test("calls context.onMount() callbacks with the element", () => {
  const fn = mock.fn<(this: unknown) => void>()
  const spec: FunctionalComponent<any> = {
    type(_, context) {
      context.onMount(fn)
      return { type: "flow" }
    },
    props: {},
  }
  const element = testRender(spec).element
  expect(fn).toHaveBeenCalledTimes(1)
  expect(fn).toHaveBeenCalledWith(element)
})

test("closes the context subscription when destroyed", () => {
  const fn = mock.fn()
  const spec: FunctionalComponent<any> = {
    type(_, context) {
      context.getSubscription().add({ invoke: fn })

      return { type: "flow" }
    },
    props: {},
  }

  const element = testRender(spec).element
  expect(fn).not.toHaveBeenCalled()
  destroy(element)
  after_ticks(2, () => {
    expect(fn).toHaveBeenCalled()
  })
})

describe("class component", () => {
  const results: unknown[] = []
  before_each(() => {
    results.length = 0
  })

  interface Props {
    cb: (element: BaseGuiElement) => void
  }

  @RegisterClass("Test component: Foo")
  class Foo extends Component<Props> {
    constructor() {
      super()
      results.push("constructed")
    }

    render(props: Props, context: RenderContext): Element {
      context.onMount((element) => {
        expect(element.type).toBe("flow")
        results.push("onMount")
      })
      context.getSubscription().add({ invoke: () => results.push("destroyed") })
      results.push("render")
      return {
        type: "flow",
        onCreate: props.cb,
      }
    }
  }

  @RegisterClass("Test component: Foo2")
  class FooWrapper extends Component<Props> {
    constructor() {
      super()
      results.push("constructed2")
    }

    render(props: Props, context: RenderContext): Element {
      context.onMount((element) => {
        expect(element.type).toBe("flow")
        results.push("onMount2")
      })
      context.getSubscription().add({ invoke: () => results.push("destroyed2") })
      results.push("render2")
      return {
        type: Foo,
        props: { cb: props.cb },
      }
    }
  }

  const cb = function (this: unknown, element: BaseGuiElement) {
    results.push("cb " + element.type)
  }

  test("renders and destroys a component", () => {
    const spec: ClassComponent<any> = {
      type: Foo,
      props: { cb },
    }
    const element = testRender(spec).element

    expect(element.type).toBe("flow")
    expect(results).toEqual(["constructed", "render", "cb flow", "onMount"])
    results.length = 0
    destroy(element)
    after_ticks(2, () => {
      expect(results).toEqual(["destroyed"])
    })
  })

  test("renders and destroys a component that returns another component", () => {
    const spec: ClassComponent<any> = {
      type: FooWrapper,
      props: { cb },
    }
    const element = testRender(spec).element

    expect(element.type).toBe("flow")
    expect(results).toEqual(["constructed2", "render2", "constructed", "render", "cb flow", "onMount", "onMount2"])
    results.length = 0
    destroy(element)
    after_ticks(2, () => {
      expect(results).toEqual(["destroyed2", "destroyed"])
    })
  })

  test("errors on an unregistered component", () => {
    class C extends Component {
      render(): Element {
        return { type: "flow" }
      }
    }
    const spec: ClassComponent<any> = {
      type: C,
      props: {},
    }
    expect(() => testRender(spec)).toError()
  })

  describe("getComponentInstance()", () => {
    test("returns component instance", () => {
      const spec: ClassComponent<any> = {
        type: Foo,
        props: {},
      }
      const instance = getComponentInstance(testRender(spec).element)
      expect(instance).toBeA(Foo)
    })
    test("returns outer component if nested", () => {
      const spec: ClassComponent<any> = {
        type: FooWrapper,
        props: {},
      }
      const instance = getComponentInstance(testRender(spec).element)
      expect(instance).toBeA(FooWrapper)
    })
  })
})

describe("function component", () => {
  const results: unknown[] = []
  before_each(() => {
    results.length = 0
  })

  function Component(props: { cb: (element: BaseGuiElement) => void }, context: RenderContext): FlowElement {
    results.push("render")
    context.onMount(() => results.push("mountA"))
    context.onMount(() => results.push("mountB"))
    context.getSubscription().add({ invoke: () => results.push("destroyed") })
    return {
      type: "flow",
      onCreate: props.cb,
    }
  }

  function ComponentWrapper(props: { cb: (element: BaseGuiElement) => void }, context: RenderContext): Element {
    results.push("render2")
    context.onMount(() => results.push("mount2A"))
    context.onMount(() => results.push("mount2B"))
    context.getSubscription().add({ invoke: () => results.push("destroyed2") })
    return {
      type: Component,
      props: { cb: props.cb },
    }
  }

  const cb = function (this: unknown, element: BaseGuiElement) {
    results.push(element.type)
  }

  test("renders and destroys a component", () => {
    const spec: FunctionalComponent<any> = {
      type: Component,
      props: { cb },
    }
    const element = testRender(spec).element

    expect(element.type).toBe("flow")
    expect(results).toEqual(["render", "flow", "mountA", "mountB"])
    results.length = 0
    destroy(element)
    after_ticks(2, () => {
      expect(results).toEqual(["destroyed"])
    })
  })

  test("renders and destroys a component that returns another component", () => {
    const spec: FunctionalComponent<any> = {
      type: ComponentWrapper,
      props: { cb },
    }
    const element = testRender(spec).element

    expect(element.type).toBe("flow")
    expect(results).toEqual(["render2", "render", "flow", "mount2A", "mount2B", "mountA", "mountB"])
    results.length = 0
    destroy(element)
    after_ticks(2, () => {
      expect(results).toEqual(["destroyed2", "destroyed"])
    })
  })
})

describe("fragments", () => {
  test("errors on a fragment with multiple children at the root", () => {
    const spec: Element = {
      type: "fragment",
      children: [{ type: "flow" }, { type: "flow" }],
    }
    expect(() => testRender(spec as any)).toError()
  })

  test("adds all children of a fragment inside another element", () => {
    const spec: Element = {
      type: "flow",
      children: [{ type: "fragment", children: [{ type: "flow" }, { type: "flow" }] }],
    }
    const element = testRender(spec).element
    expect(element.type).toBe("flow")
    expect(element.children).toHaveLength(2)
    expect(element.children[0].type).toBe("flow")
    expect(element.children[1].type).toBe("flow")
  })

  test("allows a component to return multiple children only inside another element", () => {
    function Comp(): Element {
      return {
        type: "fragment",
        children: [{ type: "flow" }, { type: "flow" }],
      }
    }
    expect(() => testRender({ type: Comp, props: {} })).toError()

    const spec: Element = {
      type: "flow",
      children: [{ type: Comp, props: {} }],
    }
    const element = testRender(spec).element
    expect(element.type).toBe("flow")
    expect(element.children).toHaveLength(2)
    expect(element.children[0].type).toBe("flow")
    expect(element.children[1].type).toBe("flow")
  })
})

test("adds tabs to a tabbed-pane", () => {
  const spec: TabbedPaneElement = {
    type: "tabbed-pane",
    children: [
      { type: "tab", caption: "one" },
      { type: "label", caption: "one content" },
      { type: "tab", caption: "two" },
      { type: "label", caption: "two content" },
    ],
    selected_tab_index: 2,
  }
  const element = testRender(spec).element
  expect(element.tabs).toHaveLength(2)
  expect(element.tabs[0].tab.caption).toBe("one")
  expect(element.tabs[0].content.caption).toBe("one content")
  expect(element.tabs[1].tab.caption).toBe("two")
  expect(element.tabs[1].content.caption).toBe("two content")
  expect(element.selected_tab_index).toBe(2)
})
