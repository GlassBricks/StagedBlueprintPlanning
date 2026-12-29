import { LuaEntity } from "factorio:runtime"
import { MutableProjectContent } from "../../entity/ProjectContent"
import {
  InternalProjectEntity,
  InternalUndergroundBeltProjectEntity,
  NameAndQuality,
  StageDiffs,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../../entity/ProjectEntity"
import { findUndergroundPair, undergroundCanReach } from "../../entity/underground-belt"
import { ProjectTransactions } from "../ProjectTransactions"
import { WorldPresenter } from "../WorldPresentation"
import { EntityUpdateResult } from "./ProjectActions"

interface UndergroundBeltContext {
  readonly content: MutableProjectContent
  readonly transactions: ProjectTransactions
  readonly worldPresenter: WorldPresenter
}

/** Refreshes a belt after the changes so far, as whether it can be flipped depends on the other end in the world. */
function refreshAfterChanges(
  ctx: UndergroundBeltContext,
  entity: UndergroundBeltProjectEntity,
  stage: StageNumber,
): void {
  ctx.transactions.flush()
  ctx.worldPresenter.refreshEntity(entity, stage)
}

function updatePair(
  ctx: UndergroundBeltContext,
  entity1: UndergroundBeltProjectEntity,
  entity1Stage: StageNumber,
  entity2: UndergroundBeltProjectEntity,
  entity2Stage: StageNumber,
): void {
  refreshAfterChanges(ctx, entity1, entity1Stage)
  refreshAfterChanges(ctx, entity2, entity2Stage)
}

function handleUndergroundFlippedBack(
  ctx: UndergroundBeltContext,
  entity: UndergroundBeltProjectEntity,
  worldEntity: LuaEntity,
  stage: StageNumber,
  targetDirection: defines.direction,
  pair: UndergroundBeltProjectEntity | nil,
): EntityUpdateResult {
  if (!pair) {
    ctx.transactions.markDirty(entity, stage)
    return EntityUpdateResult.NoChange
  }
  if (pair.direction == targetDirection) {
    ctx.transactions.markDirty(entity, entity.firstStage)
    ctx.transactions.markDirty(pair, pair.firstStage)
    return EntityUpdateResult.NoChange
  }
  const rotateAllowed = stage == entity.firstStage || pair.firstStage == stage
  if (!rotateAllowed) {
    // This entity now matches the content, so its pair does not, and resetting that flips both back.
    ctx.transactions.markDirty(pair, stage)
    return EntityUpdateResult.CannotRotate
  }
  const oppositeType = worldEntity.belt_to_ground_type == "input" ? "output" : "input"
  ctx.transactions.transaction(() => {
    ctx.content.setEntityDirection(pair, worldEntity.direction)
    ctx.content.setTypeProperty(pair, oppositeType)
  })
  updatePair(ctx, entity, entity.firstStage, pair, pair.firstStage)
  return EntityUpdateResult.Updated
}

function doUndergroundBeltUpdate(
  ctx: UndergroundBeltContext,
  thisUg: UndergroundBeltProjectEntity,
  worldEntity: LuaEntity,
  pair: UndergroundBeltProjectEntity | nil,
  stage: StageNumber,
  targetDirection: defines.direction | nil,
  targetUpgrade: NameAndQuality,
): EntityUpdateResult {
  const rotated = targetDirection && targetDirection != thisUg.direction

  const oldUpgrade = thisUg.getUpgradeAtStage(stage)
  const upgraded = targetUpgrade.name != oldUpgrade.name || targetUpgrade.quality != oldUpgrade.quality

  if (!rotated && !upgraded) {
    if (!targetDirection) return EntityUpdateResult.NoChange
    return handleUndergroundFlippedBack(ctx, thisUg, worldEntity, stage, targetDirection, pair)
  }

  const isSelfOrPairFirstStage = stage == thisUg.firstStage || (pair && pair.firstStage == stage)

  if (rotated) {
    const rotateAllowed = isSelfOrPairFirstStage
    if (!rotateAllowed) {
      ctx.transactions.markDirty(thisUg, stage)
      return EntityUpdateResult.CannotRotate
    }

    const oldType = thisUg.firstValue.type
    const newType = oldType == "input" ? "output" : "input"
    ctx.transactions.transaction(() => {
      ctx.content.setEntityDirection(thisUg, targetDirection)
      ctx.content.setTypeProperty(thisUg, newType)
      if (pair) {
        ctx.content.setEntityDirection(pair, targetDirection)
        ctx.content.setTypeProperty(pair, oldType)
      }
    })
  }

  const applyStage = isSelfOrPairFirstStage ? thisUg.firstStage : stage
  const pairApplyStage = pair && isSelfOrPairFirstStage ? pair.firstStage : stage
  let cannotUpgradeChangedPair = false
  let newPair: UndergroundBeltProjectEntity | nil = nil
  if (upgraded) {
    ctx.content.applyEntityUpgrade(thisUg, applyStage, targetUpgrade)
    newPair = findUndergroundPair(ctx.content, thisUg, stage, targetUpgrade.name)
    if (pair == nil) {
      if (newPair != nil) {
        const pairPair = findUndergroundPair(ctx.content, newPair, stage, nil, thisUg)
        cannotUpgradeChangedPair = pairPair != nil && pairPair != thisUg
      }
    } else {
      cannotUpgradeChangedPair = newPair != nil && newPair != pair
    }
    if (cannotUpgradeChangedPair) {
      ctx.content.applyEntityUpgrade(thisUg, stage, oldUpgrade)
    } else if (pair) {
      if (undergroundCanReach(thisUg, pair, targetUpgrade.name)) {
        ctx.content.applyEntityUpgrade(pair, pairApplyStage, targetUpgrade)
      } else {
        pair = nil
      }
    }
  }

  if (cannotUpgradeChangedPair && !rotated) {
    ctx.transactions.markDirty(thisUg, stage)
    if (pair) ctx.transactions.markDirty(pair, stage)
  } else if (!pair) {
    refreshAfterChanges(ctx, thisUg, applyStage)
  } else {
    updatePair(ctx, thisUg, applyStage, pair, pairApplyStage)
  }
  return cannotUpgradeChangedPair ? EntityUpdateResult.CannotUpgradeChangedPair : EntityUpdateResult.Updated
}

export function handleUndergroundBeltUpdate(
  ctx: UndergroundBeltContext,
  entity: UndergroundBeltProjectEntity,
  worldEntity: LuaEntity,
  stage: StageNumber,
  targetDirection: defines.direction | nil,
  targetUpgrade: NameAndQuality,
): EntityUpdateResult {
  const pair = findUndergroundPair(ctx.content, entity, stage)
  const updateResult = doUndergroundBeltUpdate(ctx, entity, worldEntity, pair, stage, targetDirection, targetUpgrade)

  ctx.transactions.flush()
  const newWorldEntity = ctx.worldPresenter.getWorldEntity(entity, stage)
  if (newWorldEntity) {
    const worldPair = newWorldEntity.underground_belt_neighbour
    if (worldPair && (!pair || ctx.worldPresenter.getWorldEntity(pair, stage) != worldPair)) {
      const worldPairEntity = ctx.content.findCompatibleWithLuaEntity(worldPair, nil, stage)
      if (worldPairEntity) ctx.worldPresenter.refreshEntity(worldPairEntity, stage)
    }
  }

  return updateResult
}

export function handleUndergroundBeltValueSet(
  ctx: UndergroundBeltContext,
  entity: UndergroundBeltProjectEntity,
  oldStageDiffs: StageDiffs | nil,
  stageDiffs: StageDiffs | nil,
): void {
  const possiblyUpdatedStages = newLuaSet<StageNumber>()
  if (oldStageDiffs) {
    for (const [stage] of pairs(oldStageDiffs)) possiblyUpdatedStages.add(stage)
  }
  if (stageDiffs) {
    for (const [stage] of pairs(stageDiffs)) possiblyUpdatedStages.add(stage)
  }
  const ugPairs = newLuaSet<UndergroundBeltProjectEntity>()
  for (const stage of possiblyUpdatedStages) {
    const pair = findUndergroundPair(ctx.content, entity, stage)
    if (pair) ugPairs.add(pair)
  }
  for (const pair of ugPairs) {
    ctx.worldPresenter.refreshEntity(pair, pair.firstStage)
  }
}

export function fixNewUndergroundBelt(
  content: MutableProjectContent,
  projectEntity: InternalProjectEntity,
  entity: LuaEntity,
  stage: StageNumber,
): void {
  if (entity.type != "underground-belt") return
  assume<InternalUndergroundBeltProjectEntity>(projectEntity)
  const pair = findUndergroundPair(content, projectEntity, stage)
  if (!pair) return
  const expectedType = pair.firstValue.type == "output" ? "input" : "output"
  if (expectedType != projectEntity.firstValue.type) {
    projectEntity.setTypeProperty(expectedType)
    projectEntity.direction = pair.direction
  }
}
