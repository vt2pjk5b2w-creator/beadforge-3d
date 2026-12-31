import { placePart } from './assembly3d.ts'
import { voxelKey } from './voxels.ts'
import type { Bom, Palette, Part } from '../types/project.ts'

export function buildBom(parts: Part[], palette: Palette, spareRatio: number): Bom {
  const nameOf = new Map(palette.colors.map((c) => [c.code, c]))
  const modelCounts: Record<string, number> = {}
  const perPart: Record<string, number> = {}
  const owned = new Set<string>()
  let modelBeads = 0
  let calibrationBeads = 0

  for (const part of parts) {
    const beads = placePart(part)
    perPart[part.id] = beads.length
    if (part.calibration) {
      calibrationBeads += beads.length
      continue
    }
    for (const bead of beads) {
      const key = voxelKey(bead.x, bead.y, bead.z)
      if (owned.has(key)) continue
      owned.add(key)
      modelBeads++
      modelCounts[bead.code] = (modelCounts[bead.code] ?? 0) + 1
    }
  }

  const lines = Object.entries(modelCounts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([code, count]) => {
      const meta = nameOf.get(code)
      const spare = Math.max(1, Math.ceil(count * spareRatio))
      return {
        code,
        name: meta?.name ?? code,
        hex: meta?.hex ?? '#888888',
        count,
        spare,
      }
    })

  const spareBeads = lines.reduce((s, l) => s + l.spare, 0)
  return {
    lines,
    modelBeads,
    calibrationBeads,
    spareBeads,
    totalWithSpare: modelBeads + spareBeads,
    perPart,
  }
}

export function reconcileBom(parts: Part[], bom: Bom): { ok: boolean; detail: string } {
  const modelParts = parts.filter((p) => !p.calibration)
  const owned = new Set<string>()
  let voxelSum = 0
  for (const part of modelParts) {
    for (const bead of placePart(part)) {
      const key = voxelKey(bead.x, bead.y, bead.z)
      if (owned.has(key)) continue
      owned.add(key)
      voxelSum++
    }
  }
  const sumColors = bom.lines.reduce((s, l) => s + l.count, 0)
  const perPartOk = modelParts.every((p) => bom.perPart[p.id] === placePart(p).length && p.beadCount === placePart(p).length)
  const ok = voxelSum === bom.modelBeads && sumColors === bom.modelBeads && perPartOk
  return {
    ok,
    detail: `voxels=${voxelSum}, colors=${sumColors}, bom=${bom.modelBeads}, calibration=${bom.calibrationBeads}`,
  }
}
