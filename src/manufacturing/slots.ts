import type { FitType, JointType, SlotSpec } from '../types/project.ts'

export function computeSlotSpec(input: {
  gridPitchMm: number
  boardThicknessMm: number
  jointType: JointType
  clearanceMm: number
}): SlotSpec {
  const tongueLayerCount = input.jointType === 'double' ? 2 : 1
  const tongueActualThicknessMm = input.boardThicknessMm * tongueLayerCount
  const needed = tongueActualThicknessMm + Math.max(0, input.clearanceMm)
  const slotWidthCells = Math.max(1, Math.ceil(needed / input.gridPitchMm - 1e-9))
  const slotActualWidthMm = slotWidthCells * input.gridPitchMm
  const gap = slotActualWidthMm - tongueActualThicknessMm
  let fitType: FitType = 'untested'
  if (input.jointType === 'glue') fitType = 'adhesive-assisted'
  else if (gap > input.gridPitchMm * 0.55) fitType = 'loose'
  else if (gap >= 0 && gap <= input.clearanceMm + 0.4) fitType = 'friction'
  return {
    gridPitchMm: input.gridPitchMm,
    slotWidthCells,
    slotActualWidthMm,
    singlePanelThicknessMm: input.boardThicknessMm,
    tongueLayerCount,
    tongueActualThicknessMm,
    clearanceMm: input.clearanceMm,
    fitType,
    jointType: input.jointType,
    unverified: true,
  }
}

export function calibrationSlotWidths(base: SlotSpec): number[] {
  const w = base.slotWidthCells
  return [...new Set([Math.max(1, w - 1), w, w + 1, w + 2])]
}
