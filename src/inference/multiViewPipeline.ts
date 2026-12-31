import { applyInterlockingTeethToModel } from '../mesh3d/interlockingTeeth.ts'
import { verifyPlanInsertion, type InsertionReport } from '../mesh3d/insertionVerifier.ts'
import { splitUnifiedToAssembly, type AssemblyPlan, type SplitAxis } from '../mesh3d/panelSplit.ts'
import type { UnifiedVoxelModel } from '../mesh3d/unifiedVoxel.ts'
import type { ColorCapMode } from '../palettes/colorCap.ts'
import { MARD_221_PALETTE } from '../palettes/mard221.ts'
import type { Palette, Raster } from '../types/project.ts'
import { carveSilhouettes, type CarveResult, type CarveViewInput } from './silhouetteCarver.ts'
import { colorMultiView } from './multiViewColoring.ts'

export interface MultiViewPhotoInput {
  front: CarveViewInput & { raster: Raster }
  side?: CarveViewInput & { raster: Raster }
  back?: CarveViewInput & { raster: Raster }
  gridWidth?: number
  palette?: Palette
  colorCap?: ColorCapMode
  splitAxis?: SplitAxis
  jointMode?: 'rods' | 'teeth'
  toothWidth?: 1 | 2
}

export interface MultiViewPhotoResult {
  carved: Extract<CarveResult, { mode: 'carved' }>
  model: UnifiedVoxelModel
  plan: AssemblyPlan
  insertion: InsertionReport
}

export function runMultiViewPhoto(input: MultiViewPhotoInput): MultiViewPhotoResult | { mode: 'fallback'; reason: 'front-only' } {
  const carved = carveSilhouettes({
    front: input.front,
    side: input.side,
    back: input.back,
    gridWidth: input.gridWidth,
  })
  if (carved.mode === 'fallback') return carved
  if (carved.voxelCount === 0) {
    throw new Error('multi-view carving produced no voxels; check that the Front, Side, and Back silhouettes overlap')
  }
  if (!input.front.raster) throw new Error('multi-view coloring requires a Front raster')
  const model = colorMultiView({
    width: carved.width,
    height: carved.height,
    depth: carved.depth,
    occupied: carved.occupied,
    front: { raster: input.front.raster, mask: input.front.mask },
    side: input.side,
    back: input.back,
    palette: input.palette ?? MARD_221_PALETTE,
    colorCap: input.colorCap ?? 'full',
  })
  const split = splitUnifiedToAssembly(model, input.splitAxis ?? 'y')
  const plan =
    input.jointMode === 'teeth' ? applyInterlockingTeethToModel(model, split, input.toothWidth ?? 2).plan : split
  return {
    carved,
    model,
    plan,
    insertion: verifyPlanInsertion(plan, model.metadata.dimensions),
  }
}
