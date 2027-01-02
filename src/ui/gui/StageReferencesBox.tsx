// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaPlayer, OnGuiClickEvent, TableGuiElement } from "factorio:runtime"
import { createStageReference } from "../../blueprints/stage-reference"
import { Sprites } from "../../constants"
import { Events, ibind, RegisterClass } from "../../lib"
import {
  Component,
  destroy,
  Element,
  FactorioJsx,
  RenderContext,
  renderMultiple,
  renderNamed,
} from "../../lib/factoriojsx"
import { Migrations } from "../../lib/migration"
import { L_Gui } from "../../locale"
import { Project } from "../../project/Project"
import { stageAdded, stageDeleted } from "../../project/project-list"

@RegisterClass("gui:StageReferencePanel")
class StageReferencePanel extends Component<{
  project: Project
}> {
  private project!: Project
  private element!: TableGuiElement
  override render(
    props: {
      project: Project
    },
    context: RenderContext,
  ): Element {
    this.project = props.project
    stageAdded.subscribe(context.getSubscription(), ibind(this.onStagesChanged))
    stageDeleted.subscribe(context.getSubscription(), ibind(this.onStagesChanged))
    context.onMount(() => this.setup())
    return (
      <frame
        anchor={{
          gui: defines.relative_gui_type.blueprint_book_gui,
          position: defines.relative_gui_position.right,
        }}
        caption={[L_Gui.GetStageTemplate]}
      >
        <frame
          style="inside_shallow_frame"
          styleMod={{
            padding: 10,
          }}
        >
          <scroll-pane>
            <table
              column_count={2}
              onCreate={(e) => (this.element = e)}
              styleMod={{
                horizontal_spacing: 10,
              }}
            />
          </scroll-pane>
        </frame>
      </frame>
    )
  }

  private onStagesChanged(project: Project) {
    if (project == this.project) this.setup()
  }

  private setup() {
    const table = this.element
    if (!table.valid) return
    table.clear()
    for (const stage of this.project.getAllStages()) {
      renderMultiple(
        <>
          <label caption={stage.getSettings().name} styleMod={{ width: 80 }} />
          <sprite-button
            style="frame_action_button"
            sprite={Sprites.NewBlueprint}
            tags={{ stage: stage.stageNumber }}
            on_gui_click={ibind(this.newBlueprintRef)}
          />
        </>,
        table,
      )
    }
  }

  private newBlueprintRef(e: OnGuiClickEvent) {
    const stageNum = tonumber(e.element.tags.stage)
    if (!stageNum) return
    const stage = this.project.getStage(stageNum)
    if (!stage) return

    const player = game.get_player(e.player_index)
    if (!player || !player.cursor_stack || !player.clear_cursor()) return

    if (createStageReference(player.cursor_stack, stage)) player.cursor_stack_temporary = true
  }
}

const stageReferenceBoxName = "bp100_stage-reference-box"
export function renderStageReferencePanel(player: LuaPlayer, project: Project): void {
  renderNamed(<StageReferencePanel project={project} />, player.gui.relative, stageReferenceBoxName)
}

Events.on_gui_closed((e) => {
  if (!e.item) return
  const player = game.get_player(e.player_index)
  if (!player) return
  destroy(player.gui.relative[stageReferenceBoxName])
})

Migrations.fromAny(() => {
  for (const [, player] of game.players) destroy(player.gui.relative[stageReferenceBoxName])
})
