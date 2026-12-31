import { idx } from '../types/project.ts'

export function distanceTransform(mask: Uint8Array, width: number, height: number): Float32Array {
  const inf = 1e6
  const dist = new Float32Array(width * height)
  for (let i = 0; i < dist.length; i++) dist[i] = mask[i] ? inf : 0

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = idx(x, y, width)
      if (!mask[i]) continue
      let d = dist[i]
      if (x > 0) d = Math.min(d, dist[idx(x - 1, y, width)] + 1)
      if (y > 0) d = Math.min(d, dist[idx(x, y - 1, width)] + 1)
      if (x > 0 && y > 0) d = Math.min(d, dist[idx(x - 1, y - 1, width)] + 1.414)
      if (x + 1 < width && y > 0) d = Math.min(d, dist[idx(x + 1, y - 1, width)] + 1.414)
      dist[i] = d
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = idx(x, y, width)
      if (!mask[i]) continue
      let d = dist[i]
      if (x + 1 < width) d = Math.min(d, dist[idx(x + 1, y, width)] + 1)
      if (y + 1 < height) d = Math.min(d, dist[idx(x, y + 1, width)] + 1)
      if (x + 1 < width && y + 1 < height) d = Math.min(d, dist[idx(x + 1, y + 1, width)] + 1.414)
      if (x > 0 && y + 1 < height) d = Math.min(d, dist[idx(x - 1, y + 1, width)] + 1.414)
      dist[i] = d
    }
  }
  return dist
}

export function normalizeField(field: Float32Array, mask: Uint8Array): Float32Array {
  let max = 0
  for (let i = 0; i < field.length; i++) if (mask[i]) max = Math.max(max, field[i])
  const out = new Float32Array(field.length)
  if (max <= 0) return out
  for (let i = 0; i < field.length; i++) out[i] = mask[i] ? field[i] / max : 0
  return out
}
