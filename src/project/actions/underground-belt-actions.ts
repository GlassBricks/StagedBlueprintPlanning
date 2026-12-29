import { LuaEntity } from "factorio:runtime"
import { MutableProjectContent } from "../../entity/ProjectContent"
import {
  InternalProjectEntity,
  InternalUndergroundBeltProjectEntity,
  NameAndQuality,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../../entity/ProjectEntity"
import { findUndergroundPair, undergroundCanReach } from "../../entity/underground-belt"
import { ProjectTransactions } from "../ProjectTransactions"
import { EntityUpdateResult } from "./ProjectActions"

interface UndergroundBeltContext {
  readonly content: MutableProjectContent
  readonly transactions: ProjectTransactions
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
  return EntityUpdateResult.Updated
}

export function handleUndergroundBeltUpdate(
  ctx: UndergroundBeltContext,
  thisUg: UndergroundBeltProjectEntity,
  worldEntity: LuaEntity,
  stage: StageNumber,
  targetDirection: defines.direction | nil,
  targetUpgrade: NameAndQuality,
): EntityUpdateResult {
  const pair = findUndergroundPair(ctx.content, thisUg, stage)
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
    } else if (pair && undergroundCanReach(thisUg, pair, targetUpgrade.name)) {
      ctx.content.applyEntityUpgrade(pair, pairApplyStage, targetUpgrade)
    }
  }

  if (cannotUpgradeChangedPair && !rotated) {
    ctx.transactions.markDirty(thisUg, stage)
    if (pair) ctx.transactions.markDirty(pair, stage)
  }
  return cannotUpgradeChangedPair ? EntityUpdateResult.CannotUpgradeChangedPair : EntityUpdateResult.Updated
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
