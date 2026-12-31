import { nearestColor, preparePalette } from '../color/quantize.ts'
import { hexToRgb } from '../color/lab.ts'
import type { Palette } from '../types/project.ts'
import type { ColorMatchReport, LayerSlice, ManufacturingVoxel, Rgb, VerticalAxis } from './types.ts'
import { voxelIndex, type VoxelGrid } from './voxelize.ts'

function layerCount(grid: VoxelGrid, axis: VerticalAxis): number {
  return grid.size[axis]
}

function layerCoord(x: number, y: number, z: number, axis: VerticalAxis): number {
  return axis === 'x' ? x : axis === 'y' ? y : z
}

export function sliceAxes(axis: VerticalAxis): { col: 'x' | 'y' | 'z'; row: 'x' | 'y' | 'z' } {
  if (axis === 'y') return { col: 'x', row: 'z' }
  if (axis === 'z') return { col: 'x', row: 'y' }
  return { col: 'z', row: 'y' }
}

export function quantizeVoxelColors(
  grid: VoxelGrid,
  palette: Palette,
  fallback: Rgb,
): { codes: Array<string | null>; report: ColorMatchReport } {
  const prepared = preparePalette(palette)
  const codes: Array<string | null> = Array.from({ length: grid.material.length }, () => null)
  let sumE = 0
  let maxE = 0
  let sumRgb = 0
  let maxRgb = 0
  let sampled = 0
  let exact = 0
  for (let i = 0; i < grid.material.length; i++) {
    if (!grid.material[i]) continue
    const rgb = grid.colors[i] ?? fallback
    const match = nearestColor(rgb.r, rgb.g, rgb.b, prepared)
    codes[i] = match.color.code
    const hex = hexToRgb(match.color.hex)
    const rgbDistance = Math.hypot(rgb.r - hex.r, rgb.g - hex.g, rgb.b - hex.b)
    sumE += match.deltaE
    maxE = Math.max(maxE, match.deltaE)
    sumRgb += rgbDistance
    maxRgb = Math.max(maxRgb, rgbDistance)
    sampled++
    if (match.deltaE < 1e-6 && rgbDistance < 1e-6) exact++
  }
  const mardChartLoaded = /mard/i.test(palette.brand) || /mard/i.test(palette.id) || /mard/i.test(palette.name)
  const communityReference = palette.provenance === 'COMMUNITY_REFERENCE'
  const paletteVerified = palette.verification === 'verified' && mardChartLoaded && !communityReference
  const exactMatchClaimed = paletteVerified && sampled > 0 && exact === sampled
  return {
    codes,
    report: {
      paletteId: palette.id,
      paletteName: palette.name,
      paletteBrand: palette.brand,
      paletteVerified,
      mardChartLoaded,
      exactMatchClaimed,
      meanDeltaE: sampled ? sumE / sampled : 0,
      maxDeltaE: maxE,
      meanRgbDistance: sampled ? sumRgb / sampled : 0,
      maxRgbDistance: maxRgb,
      sampledBeads: sampled,
      note: exactMatchClaimed
        ? '已加载核验 MARD 色板，且全部采样色与色号完全一致。'
        : communityReference
          ? '已映射到 COMMUNITY_REFERENCE MARD 社区参考色板。这不是官方 MARD RGB，不宣称精确匹配。'
          : mardChartLoaded
            ? '已映射到导入的 MARD 色板，但存在色差，不宣称精确匹配。'
            : '当前未加载已核验 MARD 色板。匹配使用现有色板，结果为最近色近似，不得视为精确 MARD 色号。',
      noteEn: exactMatchClaimed
        ? 'A verified MARD chart is loaded and every sampled color matches a code exactly.'
        : communityReference
          ? 'Colors were mapped to the COMMUNITY_REFERENCE MARD table. These are not official MARD RGB values, and the match is not claimed exact.'
          : mardChartLoaded
            ? 'Colors were mapped to the imported MARD chart, but delta remains, so the match is not claimed exact.'
            : 'No verified MARD chart is loaded. Matching uses the active palette as a nearest-color approximation, not an exact MARD code.',
    },
  }
}

export function sliceLayers(grid: VoxelGrid, codes: Array<string | null>, axis: VerticalAxis): { layers: LayerSlice[]; voxels: ManufacturingVoxel[] } {
  const axes = sliceAxes(axis)
  const width = grid.size[axes.col]
  const height = grid.size[axes.row]
  const layers: LayerSlice[] = []
  const voxels: ManufacturingVoxel[] = []
  const count = layerCount(grid, axis)
  for (let layerIndex = 0; layerIndex < count; layerIndex++) {
    const sheet: Array<Array<string | null>> = Array.from({ length: height }, () => Array.from({ length: width }, () => null))
    const colorCounts: Record<string, number> = {}
    let beadCount = 0
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const coord = { x: 0, y: 0, z: 0 }
        coord[axis] = layerIndex
        coord[axes.col] = col
        coord[axes.row] = row
        const i = voxelIndex(coord.x, coord.y, coord.z, grid.size)
        if (!grid.material[i] || !codes[i]) continue
        sheet[row][col] = codes[i]
        beadCount++
        colorCounts[codes[i]!] = (colorCounts[codes[i]!] ?? 0) + 1
        voxels.push({ x: coord.x, y: coord.y, z: coord.z, colorId: codes[i]!, layer: layerIndex + 1, source: 'MODEL' })
      }
    }
    layers.push({ layer: layerIndex + 1, width, height, grid: sheet, beadCount, colorCounts })
  }
  return { layers, voxels }
}

export function voxelKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`
}

export { layerCoord }
