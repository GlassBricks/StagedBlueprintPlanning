import { LuaEntity } from "factorio:runtime"
import { NameAndQuality } from "../../entity/Entity"
import { ContentMutator } from "../content/ContentMutator"
import { ProjectContent } from "../content/ProjectContent"
import {
  InternalProjectEntity,
  InternalUndergroundBeltProjectEntity,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../content/ProjectEntity"
import { findUndergroundPair, undergroundCanReach } from "../content/underground-belt"
import { ProjectTransactions } from "../world/ProjectTransactions"
import { EntityUpdateResult } from "./entity-update-result"

interface UndergroundBeltContext {
  readonly content: ProjectContent
  readonly mutator: ContentMutator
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
    ctx.mutator.setEntityDirection(pair, worldEntity.direction)
    ctx.mutator.setTypeProperty(pair, oppositeType)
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
      ctx.mutator.setEntityDirection(thisUg, targetDirection)
      ctx.mutator.setTypeProperty(thisUg, newType)
      if (pair) {
        ctx.mutator.setEntityDirection(pair, targetDirection)
        ctx.mutator.setTypeProperty(pair, oldType)
      }
    })
  }

  if (!upgraded) return EntityUpdateResult.Updated

  if (wouldChangePair(ctx.content, thisUg, pair, stage, targetUpgrade.name)) {
    if (!rotated) {
      ctx.transactions.markDirty(thisUg, stage)
      if (pair) ctx.transactions.markDirty(pair, stage)
    }
    return EntityUpdateResult.CannotUpgradeChangedPair
  }

  ctx.transactions.transaction(() => {
    ctx.mutator.applyEntityUpgrade(thisUg, isSelfOrPairFirstStage ? thisUg.firstStage : stage, targetUpgrade)
    if (pair && undergroundCanReach(thisUg, pair, targetUpgrade.name)) {
      const pairStage = isSelfOrPairFirstStage ? pair.firstStage : math.max(stage, pair.firstStage)
      ctx.mutator.applyEntityUpgrade(pair, pairStage, targetUpgrade)
    }
  })
  return EntityUpdateResult.Updated
}

/** Whether upgrading `entity` to `upgradeName` would connect it to another belt than `pair`, or break up another pair. */
function wouldChangePair(
  content: ProjectContent,
  entity: UndergroundBeltProjectEntity,
  pair: UndergroundBeltProjectEntity | nil,
  stage: StageNumber,
  upgradeName: string,
): boolean {
  const newPair = findUndergroundPair(content, entity, stage, upgradeName)
  if (!newPair || newPair == pair) return false
  return pair != nil || findUndergroundPair(content, newPair, stage, nil, entity) != nil
}

/** Returns whether the entity was flipped to match its pair. */
export function fixNewUndergroundBelt(
  content: ProjectContent,
  projectEntity: InternalProjectEntity,
  entity: LuaEntity,
  stage: StageNumber,
): boolean {
  if (entity.type != "underground-belt") return false
  assume<InternalUndergroundBeltProjectEntity>(projectEntity)
  const pair = findUndergroundPair(content, projectEntity, stage)
  if (!pair) return false
  const expectedType = pair.firstValue.type == "output" ? "input" : "output"
  if (expectedType == projectEntity.firstValue.type) return false
  projectEntity.setTypeProperty(expectedType)
  projectEntity.direction = pair.direction
  return true
}
