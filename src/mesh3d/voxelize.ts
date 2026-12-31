import { cross, dot, sub } from './geometry.ts'
import type { FillMode, MeshModel, Rgb, Triangle, Vec3, VoxelCoord } from './types.ts'

export const OCCUPANCY_RULE =
  '实体模式：三角面-体素相交的格子记为材料；其余格子用广义绕数与六向射线投票判定内外。内部空腔保持为空，不把包围盒填满。表面壳层模式只保留与三角面相交的格子。'
export const OCCUPANCY_RULE_EN =
  'Solid mode: voxels intersecting triangles are material; other voxels use generalized winding plus six-axis ray votes. Internal cavities stay empty and the bounding box is not filled. Surface shell mode keeps only triangle-intersecting voxels.'

export interface VoxelGrid {
  origin: Vec3
  voxelSize: number
  size: VoxelCoord
  material: Uint8Array
  cavity: Uint8Array
  surface: Uint8Array
  colors: Array<Rgb | null>
}

function indexOf(x: number, y: number, z: number, size: VoxelCoord): number {
  return (z * size.y + y) * size.x + x
}

function triangleNormal(triangle: Triangle): Vec3 {
  return cross(sub(triangle.b, triangle.a), sub(triangle.c, triangle.a))
}

function rayTriangle(origin: Vec3, dir: Vec3, triangle: Triangle): number | null {
  const eps = 1e-8
  const e1 = sub(triangle.b, triangle.a)
  const e2 = sub(triangle.c, triangle.a)
  const p = cross(dir, e2)
  const det = dot(e1, p)
  if (Math.abs(det) < eps) return null
  const inv = 1 / det
  const tvec = sub(origin, triangle.a)
  const u = dot(tvec, p) * inv
  if (u < 0 || u > 1) return null
  const q = cross(tvec, e1)
  const v = dot(dir, q) * inv
  if (v < 0 || u + v > 1) return null
  const t = dot(e2, q) * inv
  return t > eps ? t : null
}

function solidAngle(point: Vec3, triangle: Triangle): number {
  const a = sub(triangle.a, point)
  const b = sub(triangle.b, point)
  const c = sub(triangle.c, point)
  const la = Math.hypot(a.x, a.y, a.z)
  const lb = Math.hypot(b.x, b.y, b.z)
  const lc = Math.hypot(c.x, c.y, c.z)
  if (la < 1e-12 || lb < 1e-12 || lc < 1e-12) return 0
  const numerator = dot(a, cross(b, c))
  const denominator = la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb
  return 2 * Math.atan2(numerator, denominator)
}

function windingNumber(point: Vec3, triangles: Triangle[]): number {
  let sum = 0
  for (const triangle of triangles) sum += solidAngle(point, triangle)
  return sum / (4 * Math.PI)
}

function rayVotesInside(point: Vec3, triangles: Triangle[]): boolean {
  const dirs: Vec3[] = [
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: -1, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: -1 },
  ]
  let insideVotes = 0
  for (const dir of dirs) {
    let hits = 0
    for (const triangle of triangles) {
      if (rayTriangle(point, dir, triangle) !== null) hits++
    }
    if (hits % 2 === 1) insideVotes++
  }
  return insideVotes >= 4
}

function axisOverlap(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 <= b1 && a1 >= b0
}

function triangleHitsBox(triangle: Triangle, min: Vec3, max: Vec3): boolean {
  const tmin = {
    x: Math.min(triangle.a.x, triangle.b.x, triangle.c.x),
    y: Math.min(triangle.a.y, triangle.b.y, triangle.c.y),
    z: Math.min(triangle.a.z, triangle.b.z, triangle.c.z),
  }
  const tmax = {
    x: Math.max(triangle.a.x, triangle.b.x, triangle.c.x),
    y: Math.max(triangle.a.y, triangle.b.y, triangle.c.y),
    z: Math.max(triangle.a.z, triangle.b.z, triangle.c.z),
  }
  if (!axisOverlap(tmin.x, tmax.x, min.x, max.x) || !axisOverlap(tmin.y, tmax.y, min.y, max.y) || !axisOverlap(tmin.z, tmax.z, min.z, max.z)) {
    return false
  }
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 }
  const half = { x: (max.x - min.x) / 2, y: (max.y - min.y) / 2, z: (max.z - min.z) / 2 }
  const verts = [triangle.a, triangle.b, triangle.c].map((p) => sub(p, center))
  const edges = [sub(verts[1], verts[0]), sub(verts[2], verts[1]), sub(verts[0], verts[2])]
  const axes: Vec3[] = [
    { x: 1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 1 },
    triangleNormal(triangle),
  ]
  for (const edge of edges) {
    axes.push(cross(edge, { x: 1, y: 0, z: 0 }), cross(edge, { x: 0, y: 1, z: 0 }), cross(edge, { x: 0, y: 0, z: 1 }))
  }
  for (const axis of axes) {
    if (Math.hypot(axis.x, axis.y, axis.z) < 1e-12) continue
    const projections = verts.map((p) => dot(p, axis))
    const triMin = Math.min(...projections)
    const triMax = Math.max(...projections)
    const radius = half.x * Math.abs(axis.x) + half.y * Math.abs(axis.y) + half.z * Math.abs(axis.z)
    if (triMin > radius || triMax < -radius) return false
  }
  return true
}

function voxelBounds(grid: VoxelGrid, x: number, y: number, z: number): { min: Vec3; max: Vec3; center: Vec3 } {
  const min = {
    x: grid.origin.x + x * grid.voxelSize,
    y: grid.origin.y + y * grid.voxelSize,
    z: grid.origin.z + z * grid.voxelSize,
  }
  const max = { x: min.x + grid.voxelSize, y: min.y + grid.voxelSize, z: min.z + grid.voxelSize }
  return { min, max, center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 } }
}

export function buildVoxelGrid(model: MeshModel, longestEdgeBeads: number, fillMode: FillMode, bbox: { min: Vec3; size: Vec3 }): VoxelGrid {
  const longest = Math.max(bbox.size.x, bbox.size.y, bbox.size.z, 1e-6)
  const beads = Math.max(4, Math.min(64, Math.round(longestEdgeBeads)))
  const voxelSize = longest / beads
  const size = {
    x: Math.max(1, Math.ceil(bbox.size.x / voxelSize - 1e-9)),
    y: Math.max(1, Math.ceil(bbox.size.y / voxelSize - 1e-9)),
    z: Math.max(1, Math.ceil(bbox.size.z / voxelSize - 1e-9)),
  }
  const count = size.x * size.y * size.z
  const grid: VoxelGrid = {
    origin: { ...bbox.min },
    voxelSize,
    size,
    material: new Uint8Array(count),
    cavity: new Uint8Array(count),
    surface: new Uint8Array(count),
    colors: Array.from({ length: count }, () => null),
  }

  const buckets = new Map<string, Triangle[]>()
  for (const triangle of model.triangles) {
    const tmin = {
      x: Math.min(triangle.a.x, triangle.b.x, triangle.c.x),
      y: Math.min(triangle.a.y, triangle.b.y, triangle.c.y),
      z: Math.min(triangle.a.z, triangle.b.z, triangle.c.z),
    }
    const tmax = {
      x: Math.max(triangle.a.x, triangle.b.x, triangle.c.x),
      y: Math.max(triangle.a.y, triangle.b.y, triangle.c.y),
      z: Math.max(triangle.a.z, triangle.b.z, triangle.c.z),
    }
    const x0 = Math.max(0, Math.floor((tmin.x - grid.origin.x) / voxelSize))
    const y0 = Math.max(0, Math.floor((tmin.y - grid.origin.y) / voxelSize))
    const z0 = Math.max(0, Math.floor((tmin.z - grid.origin.z) / voxelSize))
    const x1 = Math.min(size.x - 1, Math.floor((tmax.x - grid.origin.x) / voxelSize))
    const y1 = Math.min(size.y - 1, Math.floor((tmax.y - grid.origin.y) / voxelSize))
    const z1 = Math.min(size.z - 1, Math.floor((tmax.z - grid.origin.z) / voxelSize))
    for (let z = z0; z <= z1; z++) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const bounds = voxelBounds(grid, x, y, z)
          if (!triangleHitsBox(triangle, bounds.min, bounds.max)) continue
          const i = indexOf(x, y, z, size)
          grid.material[i] = 1
          grid.surface[i] = 1
          if (triangle.color) {
            const prev = grid.colors[i]
            grid.colors[i] = prev
              ? { r: (prev.r + triangle.color.r) / 2, g: (prev.g + triangle.color.g) / 2, b: (prev.b + triangle.color.b) / 2 }
              : { ...triangle.color }
          }
          const key = `${x},${y},${z}`
          const list = buckets.get(key) ?? []
          list.push(triangle)
          buckets.set(key, list)
        }
      }
    }
  }

  if (fillMode === 'shell') return grid

  for (let z = 0; z < size.z; z++) {
    for (let y = 0; y < size.y; y++) {
      for (let x = 0; x < size.x; x++) {
        const i = indexOf(x, y, z, size)
        if (grid.material[i]) continue
        const center = voxelBounds(grid, x, y, z).center
        const winding = windingNumber(center, model.triangles)
        const rays = rayVotesInside(center, model.triangles)
        if (Math.abs(winding) > 0.5 || rays) grid.material[i] = 1
      }
    }
  }

  const exterior = new Uint8Array(count)
  const stack: number[] = []
  const push = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= size.x || y >= size.y || z >= size.z) return
    const i = indexOf(x, y, z, size)
    if (grid.material[i] || exterior[i]) return
    exterior[i] = 1
    stack.push(i)
  }
  for (let z = 0; z < size.z; z++) {
    for (let y = 0; y < size.y; y++) {
      push(0, y, z)
      push(size.x - 1, y, z)
    }
  }
  for (let z = 0; z < size.z; z++) {
    for (let x = 0; x < size.x; x++) {
      push(x, 0, z)
      push(x, size.y - 1, z)
    }
  }
  for (let y = 0; y < size.y; y++) {
    for (let x = 0; x < size.x; x++) {
      push(x, y, 0)
      push(x, y, size.z - 1)
    }
  }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % size.x
    const y = Math.floor(i / size.x) % size.y
    const z = Math.floor(i / (size.x * size.y))
    push(x + 1, y, z)
    push(x - 1, y, z)
    push(x, y + 1, z)
    push(x, y - 1, z)
    push(x, y, z + 1)
    push(x, y, z - 1)
  }
  for (let i = 0; i < count; i++) {
    if (!grid.material[i] && !exterior[i]) grid.cavity[i] = 1
  }

  for (let z = 0; z < size.z; z++) {
    for (let y = 0; y < size.y; y++) {
      for (let x = 0; x < size.x; x++) {
        const i = indexOf(x, y, z, size)
        if (!grid.material[i] || grid.colors[i]) continue
        const nearby = buckets.get(`${x},${y},${z}`)
        const sample = nearby?.[0]?.color ?? nearestTriangleColor(voxelBounds(grid, x, y, z).center, model.triangles)
        grid.colors[i] = sample
      }
    }
  }
  return grid
}

function nearestTriangleColor(point: Vec3, triangles: Triangle[]): Rgb | null {
  let best: Rgb | null = null
  let bestD = Infinity
  for (const triangle of triangles) {
    if (!triangle.color) continue
    const cx = (triangle.a.x + triangle.b.x + triangle.c.x) / 3
    const cy = (triangle.a.y + triangle.b.y + triangle.c.y) / 3
    const cz = (triangle.a.z + triangle.b.z + triangle.c.z) / 3
    const d = (cx - point.x) ** 2 + (cy - point.y) ** 2 + (cz - point.z) ** 2
    if (d < bestD) {
      bestD = d
      best = triangle.color
    }
  }
  return best
}

export function countOccupancy(grid: VoxelGrid): { material: number; cavity: number; exterior: number } {
  let material = 0
  let cavity = 0
  for (let i = 0; i < grid.material.length; i++) {
    if (grid.material[i]) material++
    else if (grid.cavity[i]) cavity++
  }
  return { material, cavity, exterior: grid.material.length - material - cavity }
}

export function detectThinWalls(grid: VoxelGrid): { thin: boolean; detail: string; detailEn: string } {
  let thinCells = 0
  const { size } = grid
  for (let z = 0; z < size.z; z++) {
    for (let y = 0; y < size.y; y++) {
      for (let x = 0; x < size.x; x++) {
        const i = indexOf(x, y, z, size)
        if (!grid.material[i]) continue
        const empty = (nx: number, ny: number, nz: number) => {
          if (nx < 0 || ny < 0 || nz < 0 || nx >= size.x || ny >= size.y || nz >= size.z) return true
          return !grid.material[indexOf(nx, ny, nz, size)]
        }
        const thinX = empty(x - 1, y, z) && empty(x + 1, y, z)
        const thinY = empty(x, y - 1, z) && empty(x, y + 1, z)
        const thinZ = empty(x, y, z - 1) && empty(x, y, z + 1)
        if (thinX || thinY || thinZ) thinCells++
      }
    }
  }
  const thin = thinCells > 0
  return {
    thin,
    detail: thin
      ? `薄壁提示：${thinCells} 个材料格在某一轴上两侧皆空，局部壁厚不足或等于 1 颗豆格。可提高最长边豆数，或接受简化。`
      : '未发现单格薄壁。',
    detailEn: thin
      ? `Thin-wall warning: ${thinCells} material voxels are empty on both sides of one axis, so local thickness is at most one bead. Raise the longest-edge bead count or accept simplification.`
      : 'No one-bead thin walls detected.',
  }
}

export function voxelIndex(x: number, y: number, z: number, size: VoxelCoord): number {
  return indexOf(x, y, z, size)
}
