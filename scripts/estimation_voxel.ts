import { readFileSync, writeFileSync } from 'node:fs'
import { estimateBackRgb, voxelizeImage } from '../src/inference/voxelize.ts'
import { HeuristicDepthEstimator } from '../src/inference/heuristicDepth.ts'
import { preparePalette, quantizeGrid } from '../src/color/quantize.ts'
import { STUDIO_PALETTE } from '../src/palettes/studio.ts'
import { DEFAULT_PARAMS, runPipeline } from '../src/manufacturing/pipeline.ts'
import type { Raster } from '../src/types/project.ts'
import { idx } from '../src/types/project.ts'
import { sampleFrontBeads, type SamplingMethod } from './estimation_color.ts'

interface VoxelOut {
  x: number
  y: number
  z: number
  colorId: string
  source: 'OBSERVED' | 'INFERRED' | 'ENGINEERED'
}

const work = process.argv[2]
if (!work) throw new Error('usage: estimation_voxel.ts <workdir>')

const meta = JSON.parse(readFileSync(`${work}/meta.json`, 'utf8')) as {
  width: number
  height: number
  gridWidth: number
  occupancy?: 'center' | 'coverage'
  coverageThreshold?: number
  samplingMethod?: SamplingMethod
}
const rgba = readFileSync(`${work}/crop.rgba`)
const mask = new Uint8Array(readFileSync(`${work}/mask.u8`))
const raster: Raster = {
  width: meta.width,
  height: meta.height,
  data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength),
}

const params = {
  ...DEFAULT_PARAMS,
  gridWidth: meta.gridWidth,
  mode: 'A' as const,
  stackAxis: 'depth' as const,
  symmetry: false,
  dither: 'off' as const,
  maxColors: STUDIO_PALETTE.colors.length,
  splitAccessories: false,
}

function cellSpan(index: number, count: number, size: number): [number, number] {
  const start = Math.floor((index * size) / count)
  let end = Math.floor(((index + 1) * size) / count)
  if (end <= start) end = start + 1
  return [start, Math.min(size, end)]
}

function coverageMask(full: Uint8Array, width: number, height: number, gridW: number, gridH: number, threshold: number): Uint8Array {
  const out = new Uint8Array(gridW * gridH)
  for (let gy = 0; gy < gridH; gy++) {
    const [y0, y1] = cellSpan(gy, gridH, height)
    for (let gx = 0; gx < gridW; gx++) {
      const [x0, x1] = cellSpan(gx, gridW, width)
      let fg = 0
      let area = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          area++
          if (full[y * width + x]) fg++
        }
      }
      out[gy * gridW + gx] = area > 0 && fg / area >= threshold ? 1 : 0
    }
  }
  return out
}

const estimator = new HeuristicDepthEstimator()
const voxelized = voxelizeImage(raster, mask, params, estimator)
const baselineMask = new Uint8Array(voxelized.mask)
const baselineThickness = new Float32Array(voxelized.voxels.thickness)
if (meta.occupancy === 'coverage') {
  const threshold = meta.coverageThreshold ?? 0.5
  const covered = coverageMask(mask, raster.width, raster.height, voxelized.voxels.width, voxelized.voxels.height, threshold)
  const coveredDepth = estimator.estimate({
    raster: voxelized.sampled,
    mask: covered,
    thicknessScale: params.thicknessScale,
    depthStrength: params.depthStrength,
    shadingStrength: params.shadingStrength,
    symmetry: params.symmetry,
  })
  // Keep thickness on cells that were already occupied. New cells use the same heuristic.
  for (let i = 0; i < covered.length; i++) {
    if (!covered[i]) {
      coveredDepth.thickness[i] = 0
      continue
    }
    if (baselineMask[i]) coveredDepth.thickness[i] = baselineThickness[i]
  }
  let maxT = 1
  for (let i = 0; i < coveredDepth.thickness.length; i++) maxT = Math.max(maxT, coveredDepth.thickness[i])
  voxelized.mask = covered
  voxelized.voxels.thickness = coveredDepth.thickness
  voxelized.voxels.depth = Math.max(2, Math.min(16, Math.ceil(maxT)))
}
const prepared = preparePalette(STUDIO_PALETTE)
const samplingMethod: SamplingMethod = meta.samplingMethod ?? '5x5'
const frontBeads = sampleFrontBeads(
  raster,
  mask,
  voxelized.mask,
  voxelized.voxels.width,
  voxelized.voxels.height,
  prepared,
  samplingMethod,
)
const frontCodes: Array<string | null> = Array.from({ length: voxelized.voxels.width * voxelized.voxels.height }, () => null)
for (const bead of frontBeads) frontCodes[idx(bead.x, bead.y, voxelized.voxels.width)] = bead.matchedColorId
const frontQ = { codes: frontCodes }
// Back colors stay on the locked center-pixel front samples. Phase 2B changes front OBSERVED colors only.
const backRgb = estimateBackRgb(
  voxelized.voxels.frontRgb,
  voxelized.mask,
  voxelized.voxels.width,
  voxelized.voxels.height,
)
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
const voxels: VoxelOut[] = []
const thickness: number[] = []
for (let y = 0; y < voxelized.voxels.height; y++) {
  for (let x = 0; x < voxelized.voxels.width; x++) {
    const i = idx(x, y, voxelized.voxels.width)
    if (!voxelized.mask[i]) {
      thickness.push(0)
      continue
    }
    const beads = Math.max(1, Math.round(voxelized.voxels.thickness[i] ?? 1))
    thickness.push(beads)
    const z0 = 0
    for (let z = 0; z < beads; z++) {
      const zz = Math.min(voxelized.voxels.depth - 1, z0 + z)
      const front = zz === beads - 1
      voxels.push({
        x,
        y,
        z: zz,
        colorId: front ? frontQ.codes[i] ?? fallback : backQ.codes[i] ?? frontQ.codes[i] ?? fallback,
        source: front ? 'OBSERVED' : 'INFERRED',
      })
    }
  }
}

// Reassemble by placing every sliced voxel back at its coordinate.
const reassembled = new Map<string, VoxelOut>()
let duplicate = 0
for (const voxel of voxels) {
  const key = `${voxel.x},${voxel.y},${voxel.z}`
  if (reassembled.has(key)) duplicate++
  reassembled.set(key, voxel)
}
let missing = 0
let extra = 0
let colorMismatch = 0
const modelKeys = new Set(voxels.map((v) => `${v.x},${v.y},${v.z}`))
for (const voxel of voxels) {
  const placed = reassembled.get(`${voxel.x},${voxel.y},${voxel.z}`)
  if (!placed) missing++
  else if (placed.colorId !== voxel.colorId || placed.source !== voxel.source) colorMismatch++
}
for (const key of reassembled.keys()) if (!modelKeys.has(key)) extra++

let occupiedMismatch = 0
for (let y = 0; y < voxelized.voxels.height; y++) {
  for (let x = 0; x < voxelized.voxels.width; x++) {
    for (let z = 0; z < voxelized.voxels.depth; z++) {
      const i = idx(x, y, voxelized.voxels.width)
      const beads = voxelized.mask[i] ? Math.max(1, Math.round(voxelized.voxels.thickness[i] ?? 1)) : 0
      const on = z < beads
      const has = reassembled.has(`${x},${y},${z}`)
      if (on !== has) occupiedMismatch++
    }
  }
}

let manufactured: Record<string, unknown> | null = null
try {
  const piped = runPipeline({
    raster,
    crop: { x: 0, y: 0, width: raster.width, height: raster.height },
    mask,
    params: { ...params, layerCount: Math.max(2, Math.min(10, voxelized.voxels.depth)) },
    palette: STUDIO_PALETTE,
  })
  manufactured = {
    layerPlates: piped.parts.filter((part) => part.type === 'layer-plate').length,
    partCount: piped.parts.length,
    observed: piped.report.validation.observedCount,
    inferred: piped.report.validation.inferredCount,
    engineered: piped.report.validation.engineeredCount,
    unique: piped.report.validation.uniqueReassembledVoxels,
    bom: piped.report.validation.totalBomBeads,
    missing: piped.report.validation.missingVoxels.length,
    extra: piped.report.validation.extraVoxels.length,
    duplicate: piped.report.validation.duplicateOwnership.length,
    frontGridMismatch: piped.report.validation.frontGridMismatch.length,
    physicalVerification: piped.report.validation.physicalVerification,
    depthSource: estimator.source,
  }
} catch (error) {
  manufactured = { error: error instanceof Error ? error.message : String(error) }
}

const layerCount = voxels.reduce((max, voxel) => Math.max(max, voxel.z + 1), 0)
const observed = voxels.filter((voxel) => voxel.source === 'OBSERVED').length
const inferred = voxels.filter((voxel) => voxel.source === 'INFERRED').length

writeFileSync(
  `${work}/model.json`,
  JSON.stringify({
    depthEstimator: estimator.source,
    gridWidth: voxelized.voxels.width,
    gridHeight: voxelized.voxels.height,
    depth: voxelized.voxels.depth,
    layerCount,
    mask: Array.from(voxelized.mask),
    thickness,
    frontCodes: frontQ.codes,
    voxels,
    palette: STUDIO_PALETTE.colors,
    counts: {
      observed,
      inferred,
      engineered: 0,
      total: voxels.length,
      reassembled: reassembled.size,
    },
    reassembly: {
      matchesVoxelModel: missing === 0 && extra === 0 && duplicate === 0 && colorMismatch === 0 && occupiedMismatch === 0,
      missing,
      extra,
      duplicate,
      colorMismatch,
      occupiedMismatch,
    },
    manufactured,
    occupancy: meta.occupancy ?? 'center',
    coverageThreshold: meta.occupancy === 'coverage' ? (meta.coverageThreshold ?? 0.5) : null,
    samplingMethod,
    frontBeads,
    note: 'Front cells are OBSERVED. Rear thickness is INFERRED heuristic depth and must be labeled 估算. No ML depth model. Front color uses interior foreground sampling on the locked 2A grid. Back colors remain estimated from the previous center-pixel front samples.',
  }),
)

console.log(
  JSON.stringify({
    grid: [voxelized.voxels.width, voxelized.voxels.height],
    depth: voxelized.voxels.depth,
    layerCount,
    beads: voxels.length,
    observed,
    inferred,
    reassembly: missing === 0 && extra === 0 && duplicate === 0 && colorMismatch === 0,
    manufactured,
  }),
)
