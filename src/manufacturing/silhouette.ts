import type { Part } from '../types/project.ts'

const PROJECTED_TYPES = new Set(['layer-plate', 'front-plate', 'accessory', 'positioning-peg', 'side-stop', 'internal-brace'])

export function projectFrontSilhouette(parts: Part[], width: number, height: number): Uint8Array {
  const proj = new Uint8Array(width * height)
  for (const part of parts) {
    if (!PROJECTED_TYPES.has(part.type)) continue
    const ox = part.originX ?? 0
    const oy = part.originY ?? 0
    const tabCells = new Set(
      part.markers
        .filter((marker) => marker.kind === 'tab')
        .flatMap((marker) => {
          const cells: string[] = []
          for (let y = marker.y; y < marker.y + marker.h; y++) {
            for (let x = marker.x; x < marker.x + marker.w; x++) cells.push(`${x},${y}`)
          }
          return cells
        }),
    )
    for (let y = 0; y < part.grid.length; y++) {
      for (let x = 0; x < (part.grid[y]?.length ?? 0); x++) {
        if (!part.grid[y][x] || tabCells.has(`${x},${y}`)) continue
        const gx = ox + x
        const gy = oy + y
        if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue
        proj[gy * width + gx] = 1
      }
    }
  }
  return proj
}

export function silhouetteFidelity(projected: Uint8Array, mask: Uint8Array): {
  fidelity: number
  recall: number
  precision: number
  missing: number
  extra: number
} {
  let inter = 0
  let maskCount = 0
  let projCount = 0
  let missing = 0
  let extra = 0
  const n = Math.min(projected.length, mask.length)
  for (let i = 0; i < n; i++) {
    if (mask[i]) maskCount++
    if (projected[i]) projCount++
    if (mask[i] && projected[i]) inter++
    if (mask[i] && !projected[i]) missing++
    if (!mask[i] && projected[i]) extra++
  }
  const union = maskCount + projCount - inter
  return {
    fidelity: union ? inter / union : 0,
    recall: maskCount ? inter / maskCount : 0,
    precision: projCount ? inter / projCount : 0,
    missing,
    extra,
  }
}
