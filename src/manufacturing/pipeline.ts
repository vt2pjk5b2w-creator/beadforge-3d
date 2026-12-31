import { countInteriorHoles, extractForegroundMask, maskTouchesBorder } from '../image/mask.ts'
import { cropRaster } from '../image/raster.ts'
import { defaultCrop } from '../image/crop.ts'
import { estimateBackRgb, voxelizeImage } from '../inference/voxelize.ts'
import { preparePalette, quantizeGrid } from '../color/quantize.ts'
import { STUDIO_PALETTE } from '../palettes/studio.ts'
import {
  MINI_MIDI_DRY_FIT_ZH,
  PHOTO_FACE_PARENT_MISSING_ZH,
  PHOTO_HEIGHT_FACE_ALIGN_ZH,
  buildFaceRefinePlate,
  selectPhotoFaceParent,
} from './faceRefine.ts'
import { generateModeA } from './modeA.ts'
import { generateModeB } from './modeB.ts'
import { decomposeModeADepth } from './decompose.ts'
import { buildManufacturingVoxelMap } from './voxels.ts'
import { validateManufacturing } from './validation.ts'
import { forceConnectPart, repairPart, splitDisconnectedParts } from './connectivity.ts'
import { refreshPartCounts } from './grid.ts'
import { assignStableIds } from './registry.ts'
import { applyAssembly } from './mate.ts'
import { buildBom } from './bom.ts'
import { verifyCompleteness } from './completeness.ts'
import { DEFAULT_BUILD_BEADS } from '../mesh3d/buildPresets.ts'
import type {
  CropRect,
  InferenceParams,
  Palette,
  PipelineResult,
  QualitySnapshot,
  Raster,
} from '../types/project.ts'

export const DEFAULT_PARAMS: InferenceParams = {
  gridWidth: DEFAULT_BUILD_BEADS,
  layerCount: 4,
  beadSize: 'midi',
  thicknessScale: 0.7,
  depthStrength: 0.75,
  shadingStrength: 0.28,
  symmetry: false,
  maxColors: 12,
  dither: 'off',
  mode: 'A',
  stackAxis: 'depth',
  splitAccessories: true,
  boardThicknessMm: 2,
  jointType: 'single',
  clearanceMm: 0.3,
  includeCalibration: true,
  spareRatio: 0.08,
  paletteId: 'mard-221-community',
  faceRefine: false,
}

export function recommendMode(raster: Raster, mask: Uint8Array): 'A' | 'B' {
  let minX = raster.width
  let maxX = 0
  let minY = raster.height
  let maxY = 0
  let n = 0
  for (let y = 0; y < raster.height; y++) {
    for (let x = 0; x < raster.width; x++) {
      if (!mask[y * raster.width + x]) continue
      n++
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
  }
  if (!n) return 'A'
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  const fill = n / (bw * bh)
  // Compact filled figurines prefer stacked layers; tall thin standees prefer interlocking plates.
  if (bh > bw * 1.35 && fill < 0.55) return 'B'
  return 'A'
}

export function runPipeline(input: {
  raster: Raster
  crop?: CropRect
  mask?: Uint8Array
  params?: Partial<InferenceParams>
  palette?: Palette
}): PipelineResult {
  const params: InferenceParams = { ...DEFAULT_PARAMS, ...input.params }
  const palette = input.palette ?? STUDIO_PALETTE
  const crop = input.crop ?? defaultCrop(input.raster)
  const cropped = cropRaster(input.raster, crop)
  let maskFull = input.mask ?? extractForegroundMask(cropped)
  if (maskFull.length !== cropped.width * cropped.height) {
    maskFull = extractForegroundMask(cropped)
  }
  const recommendedMode = recommendMode(cropped, maskFull)
  const voxelized = voxelizeImage(cropped, maskFull, params)
  const prepared = preparePalette(palette)
  const frontQ = quantizeGrid(
    voxelized.voxels.frontRgb,
    voxelized.mask,
    voxelized.voxels.width,
    voxelized.voxels.height,
    prepared,
    params.maxColors,
    params.dither,
  )
  const backRgb = estimateBackRgb(voxelized.voxels.frontRgb, voxelized.mask, voxelized.voxels.width, voxelized.voxels.height)
  const backQ = quantizeGrid(
    backRgb,
    voxelized.mask,
    voxelized.voxels.width,
    voxelized.voxels.height,
    prepared,
    params.maxColors,
    'off',
  )

  const fallback = prepared[0]?.code ?? 'BF06'
  const warnings: string[] = [
    '单图背面、侧面和厚度为估算，不是实测。背面、遮挡与内部结构由单张图片推断，必须人工核对。',
    '数字回装、碰撞与重心投影可检查；熨烫公差、插槽配合与真实载荷/防倾倒未实物验证。',
  ]

  let parts
  let slot = null
  if (params.mode === 'A' && params.stackAxis === 'depth') {
    const gen = decomposeModeADepth(voxelized.voxels, voxelized.mask, frontQ.codes, backQ.codes, params, fallback)
    parts = gen.parts
    warnings.push(...gen.warnings)
  } else if (params.mode === 'A') {
    const gen = generateModeA(voxelized.voxels, frontQ.codes, params, fallback)
    parts = gen.parts
    warnings.push(...gen.warnings)
  } else {
    const gen = generateModeB(voxelized.voxels, frontQ.codes, backQ.codes, voxelized.mask, params, fallback)
    parts = gen.parts
    slot = gen.slot
    warnings.push(...gen.warnings)
  }

  parts = parts.flatMap((part) => {
    if (part.type === 'layer-plate') {
      // Keep core plates as generated. Long bridges would hide a shattered cross-section.
      const repaired = repairPart(part, 2)
      return [refreshPartCounts({ ...repaired.part, grid: repaired.part.grid })]
    }
    const repaired = repairPart(part)
    if (repaired.remainingFloaters > 0 && part.type !== 'front-plate' && part.type !== 'back-plate') {
      warnings.push(`${part.id} 仍有分离连通块，已拆成独立零件`)
      return splitDisconnectedParts(repaired.part, 3).map((piece, i) => ({
        ...piece,
        name: i === 0 ? piece.name.replace(/ · 分件\d+$/, '') : `${part.name} · 未分类配件`,
        nameEn: i === 0 ? piece.nameEn.replace(/ · piece \d+$/, '') : `${part.nameEn} · unclassified piece`,
      }))
    }
    if (repaired.remainingFloaters > 0) return [forceConnectPart(repaired.part)]
    return [repaired.part]
  })
  parts = assignStableIds(parts)
  const assembledBuild = applyAssembly(parts, voxelized.voxels, params)
  parts = assembledBuild.parts
  const bom = buildBom(parts, palette, params.spareRatio)
  const quality: QualitySnapshot = {
    maskWidth: cropped.width,
    maskHeight: cropped.height,
    interiorHoles: countInteriorHoles(maskFull, cropped.width, cropped.height),
    clippedSilhouette: maskTouchesBorder(maskFull, cropped.width, cropped.height),
    gridMask: Array.from(voxelized.mask),
    gridWidth: voxelized.voxels.width,
    gridHeight: voxelized.voxels.height,
  }
  const manufacturingVoxels = [...buildManufacturingVoxelMap(parts).values()]
  const validation = validateManufacturing({
    parts,
    target: manufacturingVoxels,
    bom,
    expectedFront: frontQ.codes,
    mask: voxelized.mask,
    width: voxelized.voxels.width,
    height: voxelized.voxels.height,
  })
  const report = verifyCompleteness(parts, bom, null, quality, assembledBuild.assembled, validation)
  let faceRefine = params.faceRefine
    ? buildFaceRefinePlate({
        raster: cropped,
        mask: voxelized.mask,
        frontCodes: frontQ.codes,
        width: voxelized.voxels.width,
        height: voxelized.voxels.height,
        palette,
        parentPartId: '',
        parentPitchMm: params.beadSize === 'midi' ? 5 : 2.6,
      })
    : null
  if (params.faceRefine) warnings.push(MINI_MIDI_DRY_FIT_ZH)
  if (faceRefine) {
    const parent = selectPhotoFaceParent(parts, faceRefine.region)
    if (parent) {
      faceRefine = { ...faceRefine, parentPartId: parent.id }
    } else {
      warnings.push(params.stackAxis === 'height' ? PHOTO_HEIGHT_FACE_ALIGN_ZH : PHOTO_FACE_PARENT_MISSING_ZH)
    }
  }

  return {
    params,
    palette,
    mask: voxelized.mask,
    crop,
    voxels: voxelized.voxels,
    parts,
    slot,
    bom,
    assembled: assembledBuild.assembled,
    manufacturingVoxels,
    observedFront: frontQ.codes,
    report,
    quality,
    colorError: { meanDeltaE: frontQ.meanDeltaE, maxDeltaE: frontQ.maxDeltaE },
    warnings,
    recommendedMode,
    faceRefine,
  }
}
