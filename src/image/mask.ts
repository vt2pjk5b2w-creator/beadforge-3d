import type { Raster } from '../types/project.ts'
import { idx } from '../types/project.ts'

function colorDist(data: Uint8ClampedArray, i: number, r: number, g: number, b: number): number {
  const dr = data[i] - r
  const dg = data[i + 1] - g
  const db = data[i + 2] - b
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

function luminanceAt(data: Uint8ClampedArray, i: number): number {
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
}

function hasUsefulAlpha(raster: Raster): boolean {
  let transparent = 0
  let opaque = 0
  for (let i = 3; i < raster.data.length; i += 4) {
    if (raster.data[i] < 16) transparent++
    else if (raster.data[i] > 240) opaque++
  }
  const n = raster.width * raster.height
  return transparent > n * 0.02 && opaque > n * 0.05
}

function borderClusters(raster: Raster): Array<{ r: number; g: number; b: number }> {
  const { width, height, data } = raster
  const clusters: Array<{ r: number; g: number; b: number; n: number }> = []
  const consider = (x: number, y: number) => {
    const i = (y * width + x) * 4
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const hit = clusters.find((c) => colorDist(data, i, c.r, c.g, c.b) < 26)
    if (hit) {
      hit.r = (hit.r * hit.n + r) / (hit.n + 1)
      hit.g = (hit.g * hit.n + g) / (hit.n + 1)
      hit.b = (hit.b * hit.n + b) / (hit.n + 1)
      hit.n++
    } else if (clusters.length < 10) {
      clusters.push({ r, g, b, n: 1 })
    }
  }
  for (let x = 0; x < width; x += 2) {
    consider(x, 0)
    consider(x, height - 1)
  }
  for (let y = 0; y < height; y += 2) {
    consider(0, y)
    consider(width - 1, y)
  }
  const ranked = clusters.slice().sort((a, b) => b.n - a.n)
  // Keep every border color that occupies a real stretch of the frame.
  // A few subject beads touching the crop edge must not become background seeds.
  const kept = ranked.filter((c, i) => i === 0 || c.n >= 8)
  return kept.map(({ r, g, b }) => ({ r, g, b }))
}

function nearAny(data: Uint8ClampedArray, i: number, clusters: Array<{ r: number; g: number; b: number }>, threshold: number): boolean {
  return clusters.some((c) => colorDist(data, i, c.r, c.g, c.b) <= threshold)
}

function gradientAt(raster: Raster, x: number, y: number): number {
  const { width, height, data } = raster
  const i = (y * width + x) * 4
  const lum = luminanceAt(data, i)
  let max = 0
  const neigh = [
    [x + 1, y],
    [x - 1, y],
    [x, y + 1],
    [x, y - 1],
  ]
  for (const [nx, ny] of neigh) {
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
    const ni = (ny * width + nx) * 4
    max = Math.max(max, Math.abs(luminanceAt(data, ni) - lum))
  }
  return max
}

function floodFromBorders(raster: Raster, threshold: number, blocked?: Uint8Array): Uint8Array {
  const { width, height, data } = raster
  const clusters = borderClusters(raster)
  const bgMask = new Uint8Array(width * height)
  const stack: number[] = []
  const seed = (x: number, y: number) => {
    const p = idx(x, y, width)
    if (bgMask[p]) return
    const i = p * 4
    // Only border pixels that match the border background start the flood.
    // Subject beads that touch the crop edge stay foreground.
    if (blocked?.[p]) return
    if (data[i + 3] >= 16 && clusters.length && !nearAny(data, i, clusters, threshold + 18)) return
    bgMask[p] = 1
    stack.push(p)
  }
  for (let x = 0; x < width; x++) {
    seed(x, 0)
    seed(x, height - 1)
  }
  for (let y = 0; y < height; y++) {
    seed(0, y)
    seed(width - 1, y)
  }
  while (stack.length) {
    const p = stack.pop()!
    const x = p % width
    const y = Math.floor(p / width)
    const i = p * 4
    const neigh = [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ]
    for (const [nx, ny] of neigh) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
      const np = idx(nx, ny, width)
      if (bgMask[np] || blocked?.[np]) continue
      const ni = np * 4
      if (data[ni + 3] < 16) {
        bgMask[np] = 1
        stack.push(np)
        continue
      }
      const local = colorDist(data, ni, data[i], data[i + 1], data[i + 2])
      const matchesBorder = nearAny(data, ni, clusters, threshold + 16)
      const edge = gradientAt(raster, nx, ny)
      // Stay on the border-connected background. Strong edges stop the flood so
      // interior beads are not treated as background just because they are unsaturated.
      if (matchesBorder && local <= threshold + 10 && edge < 40) {
        bgMask[np] = 1
        stack.push(np)
      }
    }
  }
  return bgMask
}

function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const tmp = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    let run = 0
    for (let x = 0; x < width; x++) {
      if (mask[idx(x, y, width)]) run = radius + 1
      tmp[idx(x, y, width)] = run > 0 ? 1 : 0
      if (run > 0) run--
    }
    run = 0
    for (let x = width - 1; x >= 0; x--) {
      if (mask[idx(x, y, width)]) run = radius + 1
      if (run > 0) tmp[idx(x, y, width)] = 1
      if (run > 0) run--
    }
  }
  const out = new Uint8Array(mask.length)
  for (let x = 0; x < width; x++) {
    let run = 0
    for (let y = 0; y < height; y++) {
      if (tmp[idx(x, y, width)]) run = radius + 1
      out[idx(x, y, width)] = run > 0 ? 1 : 0
      if (run > 0) run--
    }
    run = 0
    for (let y = height - 1; y >= 0; y--) {
      if (tmp[idx(x, y, width)]) run = radius + 1
      if (run > 0) out[idx(x, y, width)] = 1
      if (run > 0) run--
    }
  }
  return out
}

function keepLargeComponents(mask: Uint8Array, width: number, seeds?: Uint8Array): Uint8Array {
  const seen = new Uint8Array(mask.length)
  let best: number[] = []
  const dirs = [1, -1, width, -width]
  const walk = (start: number): number[] => {
    const cells: number[] = []
    const stack = [start]
    seen[start] = 1
    while (stack.length) {
      const p = stack.pop()!
      cells.push(p)
      const x = p % width
      for (const d of dirs) {
        const n = p + d
        if (n < 0 || n >= mask.length) continue
        if ((d === 1 && x === width - 1) || (d === -1 && x === 0)) continue
        if (!mask[n] || seen[n]) continue
        seen[n] = 1
        stack.push(n)
      }
    }
    return cells
  }
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue
    const cells = walk(i)
    if (cells.length > best.length) best = cells
  }
  const out = new Uint8Array(mask.length)
  for (const p of best) out[p] = 1
  let mainMinX = width
  let mainMaxX = 0
  let mainMinY = Number.POSITIVE_INFINITY
  let mainMaxY = 0
  for (const p of best) {
    const x = p % width
    const y = Math.floor(p / width)
    mainMinX = Math.min(mainMinX, x)
    mainMaxX = Math.max(mainMaxX, x)
    mainMinY = Math.min(mainMinY, y)
    mainMaxY = Math.max(mainMaxY, y)
  }
  seen.fill(0)
  const minKeep = Math.max(8, Math.floor(best.length * 0.015))
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i] || out[i]) continue
    const cells = walk(i)
    const seedCount = seeds ? cells.reduce((s, p) => s + (seeds[p] ? 1 : 0), 0) : cells.length
    let minX = width
    let maxX = 0
    let minY = Number.POSITIVE_INFINITY
    let maxY = 0
    for (const p of cells) {
      const x = p % width
      const y = Math.floor(p / width)
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
    const bw = maxX - minX + 1
    const bh = maxY - minY + 1
    const thinShelf = bh <= 3 && bw > bh * 8
    const gapX = minX > mainMaxX ? minX - mainMaxX : mainMinX > maxX ? mainMinX - maxX : 0
    const gapY = minY > mainMaxY ? minY - mainMaxY : mainMinY > maxY ? mainMinY - maxY : 0
    const separated = gapX > 8 || gapY > 8
    if (!thinShelf && !separated && cells.length >= minKeep && seedCount >= Math.max(8, Math.floor(cells.length * 0.08))) {
      for (const p of cells) out[p] = 1
    }
  }
  return out
}

export function fillHoles(mask: Uint8Array, width: number, height: number): Uint8Array {
  const bg = new Uint8Array(mask.length)
  const stack: number[] = []
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const p = idx(x, y, width)
    if (mask[p] || bg[p]) return
    bg[p] = 1
    stack.push(p)
  }
  for (let x = 0; x < width; x++) {
    push(x, 0)
    push(x, height - 1)
  }
  for (let y = 0; y < height; y++) {
    push(0, y)
    push(width - 1, y)
  }
  while (stack.length) {
    const p = stack.pop()!
    const x = p % width
    const y = Math.floor(p / width)
    push(x + 1, y)
    push(x - 1, y)
    push(x, y + 1)
    push(x, y - 1)
  }
  const out = new Uint8Array(mask)
  for (let i = 0; i < out.length; i++) if (!bg[i]) out[i] = 1
  return out
}

export function countInteriorHoles(mask: Uint8Array, width: number, height: number): number {
  const filled = fillHoles(mask, width, height)
  let holes = 0
  for (let i = 0; i < mask.length; i++) if (filled[i] && !mask[i]) holes++
  return holes
}

export function maskTouchesBorder(mask: Uint8Array, width: number, height: number): boolean {
  for (let x = 0; x < width; x++) {
    if (mask[idx(x, 0, width)] || mask[idx(x, height - 1, width)]) return true
  }
  for (let y = 0; y < height; y++) {
    if (mask[idx(0, y, width)] || mask[idx(width - 1, y, width)]) return true
  }
  return false
}

export function extractForegroundMask(raster: Raster, threshold = 34): Uint8Array {
  const { width, height, data } = raster
  const mask = new Uint8Array(width * height)
  if (hasUsefulAlpha(raster)) {
    for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 24 ? 1 : 0
    return keepLargeComponents(fillHoles(mask, width, height), width)
  }

  const clusters = borderClusters(raster)
  const unlikeBackground = new Uint8Array(width * height)
  for (let i = 0; i < unlikeBackground.length; i++) {
    const o = i * 4
    if (data[o + 3] < 16) continue
    if (!nearAny(data, o, clusters, threshold + 18)) unlikeBackground[i] = 1
  }
  // Grow the unlike-background seeds just far enough to cover attached black hair,
  // glasses, and white beads. The blurry photo edge is too soft for gradient alone.
  const radius = Math.max(3, Math.round(Math.min(width, height) * 0.02))
  const protectedFg = dilate(unlikeBackground, width, height, radius)
  const bgMask = floodFromBorders(raster, threshold, protectedFg)
  for (let i = 0; i < mask.length; i++) mask[i] = protectedFg[i] || !bgMask[i] ? 1 : 0
  const filled = fillHoles(mask, width, height)
  const peeled = peelBackgroundHalo(filled, unlikeBackground, raster, clusters, threshold + 18, radius)
  // Fill enclosed holes so face/interior beads stay inside the silhouette.
  // Do not morphologically erode: crop-edge foreground must remain intact.
  const kept = keepLargeComponents(fillHoles(peeled, width, height), width, unlikeBackground)
  // Light beads can match a light border cluster and get flooded away even when a
  // darker gap separates them from the frame. Recover those attached highlights.
  const recovered = recoverAttachedHighlights(kept, raster)
  return peelBorderHalo(recovered, raster, clusters)
}

function peelBorderHalo(
  mask: Uint8Array,
  raster: Raster,
  clusters: Array<{ r: number; g: number; b: number }>,
): Uint8Array {
  const { width, height, data } = raster
  let current = new Uint8Array(mask)
  for (let iter = 0; iter < 8; iter++) {
    const next = new Uint8Array(current)
    let changed = false
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const p = idx(x, y, width)
        if (!current[p]) continue
        const edge =
          !current[idx(x - 1, y, width)] ||
          !current[idx(x + 1, y, width)] ||
          !current[idx(x, y - 1, width)] ||
          !current[idx(x, y + 1, width)]
        if (!edge) continue
        const i = p * 4
        const lum = luminanceAt(data, i)
        // Bright wing and foot beads stay. Only the gray fringe that matches the floor is peeled.
        if (lum >= 205) continue
        if (!nearAny(data, i, clusters, 36)) continue
        next[p] = 0
        changed = true
      }
    }
    current = next
    if (!changed) break
  }
  return keepLargeComponents(fillHoles(current, width, height), width)
}

function recoverAttachedHighlights(core: Uint8Array, raster: Raster): Uint8Array {
  const { width, height, data } = raster
  const lumAt = (x: number, y: number) => luminanceAt(data, (y * width + x) * 4)
  let borderSum = 0
  let borderN = 0
  for (let x = 0; x < width; x += 3) {
    borderSum += lumAt(x, 0) + lumAt(x, height - 1)
    borderN += 2
  }
  for (let y = 0; y < height; y += 3) {
    borderSum += lumAt(0, y) + lumAt(width - 1, y)
    borderN += 2
  }
  const minLum = Math.max(190, borderSum / Math.max(1, borderN) + 70)
  const nearCore = dilate(core, width, height, 28)
  let coreX = 0
  let coreY = 0
  let coreN = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!core[idx(x, y, width)]) continue
      coreX += x
      coreY += y
      coreN++
    }
  }
  const cx = coreN ? coreX / coreN : width / 2
  const cy = coreN ? coreY / coreN : height / 2
  const bright = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = idx(x, y, width)
      if (!core[p] && lumAt(x, y) >= minLum) bright[p] = 1
    }
  }

  const seen = new Uint8Array(bright.length)
  const out = new Uint8Array(core)
  for (let i = 0; i < bright.length; i++) {
    if (!bright[i] || seen[i]) continue
    const cells: number[] = []
    const stack = [i]
    seen[i] = 1
    let touchesBorder = false
    let near = false
    while (stack.length) {
      const p = stack.pop()!
      cells.push(p)
      const x = p % width
      const y = Math.floor(p / width)
      if (x <= 1 || y <= 1 || x >= width - 2 || y >= height - 2) touchesBorder = true
      if (nearCore[p]) near = true
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
        const n = idx(nx, ny, width)
        if (!bright[n] || seen[n]) continue
        seen[n] = 1
        stack.push(n)
      }
    }
    if (!touchesBorder && near && cells.length >= 40) {
      for (const p of cells) out[p] = 1
    }
  }

  const contrastsBackground = (x: number, y: number, minLumLocal: number) => {
    const lum = lumAt(x, y)
    if (lum < minLumLocal) return false
    let wall = 255
    let seenWall = false
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
      if (out[idx(nx, ny, width)]) continue
      wall = Math.min(wall, lumAt(nx, ny))
      seenWall = true
    }
    return seenWall && lum >= wall + 22
  }

  const grow = (minLumLocal: number, steps: number, inwardOnly: boolean) => {
    const queue: number[] = []
    const queued = new Uint8Array(out.length)
    const pushNeighbors = (p: number) => {
      const x = p % width
      const y = Math.floor(p / width)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 2 || ny < 2 || nx >= width - 2 || ny >= height - 2) continue
        const n = idx(nx, ny, width)
        if (out[n] || queued[n]) continue
        queued[n] = 1
        queue.push(n)
      }
    }
    for (let p = 0; p < out.length; p++) if (out[p]) pushNeighbors(p)
    for (let step = 0; step < steps && queue.length; step++) {
      const batch = queue.splice(0, queue.length)
      for (const p of batch) {
        queued[p] = 0
        if (out[p]) continue
        const x = p % width
        const y = Math.floor(p / width)
        if (!contrastsBackground(x, y, minLumLocal)) continue
        if (inwardOnly) {
          const dist = Math.hypot(x - cx, y - cy)
          let inward = false
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx
            const ny = y + dy
            if (!out[idx(nx, ny, width)]) continue
            if (dist <= Math.hypot(nx - cx, ny - cy) + 0.75) inward = true
          }
          if (!inward) continue
        }
        out[p] = 1
        pushNeighbors(p)
      }
    }
  }

  // Bridge inward toward the body only. Outward growth reattached dim background objects.
  grow(148, 40, true)
  grow(160, 4, false)

  // Grow a bright corridor from recovered highlights into the body.
  // A single-pixel look-ahead cannot cross the soft gap beside a white wing.
  let hx0 = width
  let hy0 = height
  let hx1 = 0
  let hy1 = 0
  let highlightN = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = idx(x, y, width)
      if (!out[p] || core[p]) continue
      highlightN++
      hx0 = Math.min(hx0, x)
      hy0 = Math.min(hy0, y)
      hx1 = Math.max(hx1, x)
      hy1 = Math.max(hy1, y)
    }
  }
  if (highlightN > 0) {
    const pad = 28
    const x0 = Math.max(2, hx0 - pad)
    const y0 = Math.max(2, hy0 - pad)
    const x1 = Math.min(width - 3, hx1 + pad)
    const y1 = Math.min(height - 3, hy1 + pad)
    const queue: number[] = []
    const queued = new Uint8Array(out.length)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = idx(x, y, width)
        if (!out[p] || core[p]) continue
        queued[p] = 1
        queue.push(p)
      }
    }
    while (queue.length) {
      const p = queue.pop()!
      const x = p % width
      const y = Math.floor(p / width)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx
        const ny = y + dy
        if (nx < x0 || ny < y0 || nx > x1 || ny > y1) continue
        const n = idx(nx, ny, width)
        if (queued[n] || out[n]) continue
        if (lumAt(nx, ny) < 150) continue
        // Only step toward the body. Outward steps leak into the light floor.
        const here = Math.hypot(x - cx, y - cy)
        const next = Math.hypot(nx - cx, ny - cy)
        if (next > here + 0.5) continue
        out[n] = 1
        queued[n] = 1
        queue.push(n)
      }
    }
  }
  return keepLargeComponents(fillHoles(out, width, height), width)
}

function peelBackgroundHalo(
  mask: Uint8Array,
  seeds: Uint8Array,
  raster: Raster,
  clusters: Array<{ r: number; g: number; b: number }>,
  threshold: number,
  radius: number,
): Uint8Array {
  const { width, height, data } = raster
  let current = new Uint8Array(mask)
  for (let iter = 0; iter < radius; iter++) {
    const next = new Uint8Array(current)
    let changed = false
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = idx(x, y, width)
        if (!current[p] || seeds[p]) continue
        if (!nearAny(data, p * 4, clusters, threshold)) continue
        const touchesBg =
          x === 0 ||
          y === 0 ||
          x === width - 1 ||
          y === height - 1 ||
          !current[idx(x - 1, y, width)] ||
          !current[idx(x + 1, y, width)] ||
          !current[idx(x, y - 1, width)] ||
          !current[idx(x, y + 1, width)]
        if (!touchesBg) continue
        next[p] = 0
        changed = true
      }
    }
    current = next
    if (!changed) break
  }
  return current
}

export function applyBrush(
  mask: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  value: 0 | 1,
): Uint8Array {
  const out = new Uint8Array(mask)
  const r2 = radius * radius
  for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x++) {
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy <= r2) out[idx(x, y, width)] = value
    }
  }
  return out
}

export function maskBounds(mask: Uint8Array, width: number, height: number): { x: number; y: number; w: number; h: number } {
  let minX = width
  let minY = height
  let maxX = 0
  let maxY = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[idx(x, y, width)]) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  if (maxX < minX) return { x: 0, y: 0, w: width, h: height }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

export function ensureForegroundMargin(
  raster: Raster,
  mask: Uint8Array,
  pad: number,
): { raster: Raster; mask: Uint8Array } {
  const { width, height, data } = raster
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[idx(x, y, width)]) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  if (maxX < 0) return { raster, mask }
  const needL = Math.max(0, pad - minX)
  const needT = Math.max(0, pad - minY)
  const needR = Math.max(0, pad - (width - 1 - maxX))
  const needB = Math.max(0, pad - (height - 1 - maxY))
  if (!needL && !needT && !needR && !needB) return { raster, mask }

  const nextW = width + needL + needR
  const nextH = height + needT + needB
  const next = new Uint8ClampedArray(nextW * nextH * 4)
  const nextMask = new Uint8Array(nextW * nextH)
  const br = data[0]
  const bg = data[1]
  const bb = data[2]
  for (let y = 0; y < nextH; y++) {
    for (let x = 0; x < nextW; x++) {
      const di = (y * nextW + x) * 4
      const sx = x - needL
      const sy = y - needT
      if (sx >= 0 && sy >= 0 && sx < width && sy < height) {
        const si = (sy * width + sx) * 4
        next[di] = data[si]
        next[di + 1] = data[si + 1]
        next[di + 2] = data[si + 2]
        next[di + 3] = data[si + 3]
        nextMask[y * nextW + x] = mask[sy * width + sx]
      } else {
        next[di] = br
        next[di + 1] = bg
        next[di + 2] = bb
        next[di + 3] = 255
      }
    }
  }
  return { raster: { width: nextW, height: nextH, data: next }, mask: nextMask }
}
