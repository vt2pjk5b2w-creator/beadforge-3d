import { nearestColor, preparePalette, type PreparedColor } from '../color/quantize.ts'
import type { Palette } from '../types/project.ts'
import type { UnifiedVoxelModel } from '../mesh3d/unifiedVoxel.ts'

export type ColorCapMode = 'full' | 'top37' | 'top25'

export function colorCapLimit(mode: ColorCapMode, paletteSize: number): number {
  if (mode === 'top25') return Math.min(25, paletteSize)
  if (mode === 'top37') return Math.min(37, paletteSize)
  return paletteSize
}

export function selectCoveragePalette(palette: PreparedColor[], usedCodes: string[], maxColors: number): PreparedColor[] {
  if (maxColors <= 0 || maxColors >= palette.length) return palette
  const counts = new Map<string, number>()
  for (const code of usedCodes) counts.set(code, (counts.get(code) ?? 0) + 1)
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const keep = new Set(ranked.slice(0, maxColors).map(([code]) => code))
  const selected = palette.filter((color) => keep.has(color.code))
  return selected.length > 0 ? selected : palette.slice(0, maxColors)
}

export function mapUnifiedToPalette(
  model: UnifiedVoxelModel,
  palette: Palette,
  cap: ColorCapMode = 'full',
): UnifiedVoxelModel {
  const prepared = preparePalette(palette)
  const occupied = model.voxels.filter((voxel) => voxel.occupied)
  const firstPass = occupied.map((voxel) => nearestColor(voxel.rgb[0], voxel.rgb[1], voxel.rgb[2], prepared).color.code)
  const active = selectCoveragePalette(prepared, firstPass, colorCapLimit(cap, prepared.length))
  const voxels = model.voxels.map((voxel) => {
    if (!voxel.occupied) return voxel
    const match = nearestColor(voxel.rgb[0], voxel.rgb[1], voxel.rgb[2], active)
    return { ...voxel, colorId: match.color.code }
  })
  return { metadata: { ...model.metadata }, voxels }
}
