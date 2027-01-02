import { LuaEntity } from "factorio:runtime"
import { NameAndQuality } from "../../entity/Entity"
import { ProjectContent } from "../content/ProjectContent"
import {
  InternalProjectEntity,
  InternalUndergroundBeltProjectEntity,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../content/ProjectEntity"
import { findUndergroundPair, undergroundCanReach } from "../content/underground-belt"
import { ProjectMutator } from "../world/ProjectMutator"
import { EntityUpdateResult } from "./entity-update-result"

function handleUndergroundFlippedBack(
  mutator: ProjectMutator,
  entity: UndergroundBeltProjectEntity,
  worldEntity: LuaEntity,
  stage: StageNumber,
  targetDirection: defines.direction,
  pair: UndergroundBeltProjectEntity | nil,
): EntityUpdateResult {
  if (!pair) {
    mutator.markDirty(entity, stage)
    return EntityUpdateResult.NoChange
  }
  if (pair.direction == targetDirection) {
    mutator.markDirty(entity, entity.firstStage)
    mutator.markDirty(pair, pair.firstStage)
    return EntityUpdateResult.NoChange
  }
  const rotateAllowed = stage == entity.firstStage || pair.firstStage == stage
  if (!rotateAllowed) {
    // This entity now matches the content, so its pair does not, and resetting that flips both back.
    mutator.markDirty(pair, stage)
    return EntityUpdateResult.CannotRotate
  }
  const oppositeType = worldEntity.belt_to_ground_type == "input" ? "output" : "input"
  mutator.transaction(() => {
    mutator.setEntityDirection(pair, worldEntity.direction)
    mutator.setTypeProperty(pair, oppositeType)
  })
  return EntityUpdateResult.Updated
}

export function handleUndergroundBeltUpdate(
  mutator: ProjectMutator,
  thisUg: UndergroundBeltProjectEntity,
  worldEntity: LuaEntity,
  stage: StageNumber,
  targetDirection: defines.direction | nil,
  targetUpgrade: NameAndQuality,
): EntityUpdateResult {
  const pair = findUndergroundPair(mutator.content, thisUg, stage)
  const rotated = targetDirection && targetDirection != thisUg.direction

  const oldUpgrade = thisUg.getUpgradeAtStage(stage)
  const upgraded = targetUpgrade.name != oldUpgrade.name || targetUpgrade.quality != oldUpgrade.quality

  if (!rotated && !upgraded) {
    if (!targetDirection) return EntityUpdateResult.NoChange
    return handleUndergroundFlippedBack(mutator, thisUg, worldEntity, stage, targetDirection, pair)
  }

  const isSelfOrPairFirstStage = stage == thisUg.firstStage || (pair && pair.firstStage == stage)

  if (rotated) {
    const rotateAllowed = isSelfOrPairFirstStage
    if (!rotateAllowed) {
      mutator.markDirty(thisUg, stage)
      return EntityUpdateResult.CannotRotate
    }

    const oldType = thisUg.firstValue.type
    const newType = oldType == "input" ? "output" : "input"
    mutator.transaction(() => {
      mutator.setEntityDirection(thisUg, targetDirection)
      mutator.setTypeProperty(thisUg, newType)
      if (pair) {
        mutator.setEntityDirection(pair, targetDirection)
        mutator.setTypeProperty(pair, oldType)
      }
    })
  }

  if (!upgraded) return EntityUpdateResult.Updated

  if (wouldChangePair(mutator.content, thisUg, pair, stage, targetUpgrade.name)) {
    if (!rotated) {
      mutator.markDirty(thisUg, stage)
      if (pair) mutator.markDirty(pair, stage)
    }
    return EntityUpdateResult.CannotUpgradeChangedPair
  }

  mutator.transaction(() => {
    mutator.applyEntityUpgrade(thisUg, isSelfOrPairFirstStage ? thisUg.firstStage : stage, targetUpgrade)
    if (pair && undergroundCanReach(thisUg, pair, targetUpgrade.name)) {
      const pairStage = isSelfOrPairFirstStage ? pair.firstStage : math.max(stage, pair.firstStage)
      mutator.applyEntityUpgrade(pair, pairStage, targetUpgrade)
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
