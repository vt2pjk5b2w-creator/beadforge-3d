import { cloneGrid, fallbackColor, occupiedMask, refreshPartCounts } from './grid.ts'
import type { Part } from '../types/project.ts'

export interface Component {
  cells: Array<{ x: number; y: number }>
}

export function findComponents(mask: Uint8Array, width: number, height: number, diagonal = false): Component[] {
  const seen = new Uint8Array(mask.length)
  const comps: Component[] = []
  const neigh = diagonal
    ? [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ]
    : [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!mask[i] || seen[i]) continue
      const cells: Array<{ x: number; y: number }> = []
      const stack = [{ x, y }]
      seen[i] = 1
      while (stack.length) {
        const c = stack.pop()!
        cells.push(c)
        for (const [dx, dy] of neigh) {
          const nx = c.x + dx
          const ny = c.y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          const ni = ny * width + nx
          if (!mask[ni] || seen[ni]) continue
          seen[ni] = 1
          stack.push({ x: nx, y: ny })
        }
      }
      comps.push({ cells })
    }
  }
  return comps.sort((a, b) => b.cells.length - a.cells.length)
}

export function isConnected(grid: Array<Array<string | null>>): boolean {
  const h = grid.length
  const w = grid[0]?.length ?? 0
  const mask = occupiedMask(grid)
  const comps = findComponents(mask, w, h, false)
  return comps.length <= 1
}

function nearestPair(
  a: Array<{ x: number; y: number }>,
  b: Array<{ x: number; y: number }>,
): { from: { x: number; y: number }; to: { x: number; y: number } } {
  let best = Number.POSITIVE_INFINITY
  let from = a[0]
  let to = b[0]
  for (const p of a) {
    for (const q of b) {
      const d = Math.abs(p.x - q.x) + Math.abs(p.y - q.y)
      if (d < best) {
        best = d
        from = p
        to = q
      }
    }
  }
  return { from, to }
}

export function repairGridConnectivity(
  grid: Array<Array<string | null>>,
  maxFloater = 18,
): {
  grid: Array<Array<string | null>>
  repairs: number
  remainingFloaters: number
} {
  const next = cloneGrid(grid)
  const h = next.length
  const w = next[0]?.length ?? 0
  let repairs = 0
  for (let iter = 0; iter < 48; iter++) {
    const mask = occupiedMask(next)
    const comps = findComponents(mask, w, h, false)
    if (comps.length <= 1) break
    const main = comps[0]
    const floater = comps[comps.length - 1]
    if (floater.cells.length > maxFloater) break
    const { from, to } = nearestPair(floater.cells, main.cells)
    const color = next[from.y][from.x] ?? fallbackColor(next)
    let x = from.x
    let y = from.y
    while (x !== to.x || y !== to.y) {
      if (x !== to.x) x += to.x > x ? 1 : -1
      else if (y !== to.y) y += to.y > y ? 1 : -1
      if (!next[y][x]) {
        next[y][x] = color
        repairs++
      }
    }
  }
  const remaining = findComponents(occupiedMask(next), w, h, false).length
  return { grid: next, repairs, remainingFloaters: Math.max(0, remaining - 1) }
}

export function repairPart(
  part: Part,
  maxFloater = 18,
): { part: Part; repairs: number; remainingFloaters: number } {
  if (part.beadCount === 0) return { part, repairs: 0, remainingFloaters: 0 }
  const result = repairGridConnectivity(part.grid, maxFloater)
  return { part: refreshPartCounts({ ...part, grid: result.grid }), repairs: result.repairs, remainingFloaters: result.remainingFloaters }
}

export function forceConnectPart(part: Part): Part {
  return repairPart(part, Number.POSITIVE_INFINITY).part
}

export function splitDisconnectedParts(part: Part, minKeep = 4): Part[] {
  const h = part.grid.length
  const w = part.grid[0]?.length ?? 0
  const comps = findComponents(occupiedMask(part.grid), w, h, false).filter((c) => c.cells.length >= minKeep)
  if (comps.length <= 1) return [part]
  return comps.map((comp, i) => {
    const grid = part.grid.map((row) => row.map(() => null as string | null))
    for (const cell of comp.cells) grid[cell.y][cell.x] = part.grid[cell.y][cell.x]
    return refreshPartCounts({
      ...part,
      id: `${part.id}-${i + 1}`,
      name: `${part.name} · 分件${i + 1}`,
      nameEn: `${part.nameEn} · piece ${i + 1}`,
      grid,
    })
  })
}
