import { bboxOf, cross, directedEdgeKey, dot, edgeKey, sub } from './geometry.ts'
import type { MeshHealthReport, MeshModel, Triangle, Vec3 } from './types.ts'

function normalOf(triangle: Triangle): Vec3 {
  return cross(sub(triangle.b, triangle.a), sub(triangle.c, triangle.a))
}

function aabbOverlap(a: Triangle, b: Triangle): boolean {
  const amin = {
    x: Math.min(a.a.x, a.b.x, a.c.x),
    y: Math.min(a.a.y, a.b.y, a.c.y),
    z: Math.min(a.a.z, a.b.z, a.c.z),
  }
  const amax = {
    x: Math.max(a.a.x, a.b.x, a.c.x),
    y: Math.max(a.a.y, a.b.y, a.c.y),
    z: Math.max(a.a.z, a.b.z, a.c.z),
  }
  const bmin = {
    x: Math.min(b.a.x, b.b.x, b.c.x),
    y: Math.min(b.a.y, b.b.y, b.c.y),
    z: Math.min(b.a.z, b.b.z, b.c.z),
  }
  const bmax = {
    x: Math.max(b.a.x, b.b.x, b.c.x),
    y: Math.max(b.a.y, b.b.y, b.c.y),
    z: Math.max(b.a.z, b.b.z, b.c.z),
  }
  return amin.x <= bmax.x && amax.x >= bmin.x && amin.y <= bmax.y && amax.y >= bmin.y && amin.z <= bmax.z && amax.z >= bmin.z
}

function sharesVertex(a: Triangle, b: Triangle): boolean {
  const keys = new Set([a.a, a.b, a.c].map((p) => `${p.x},${p.y},${p.z}`))
  return [b.a, b.b, b.c].some((p) => keys.has(`${p.x},${p.y},${p.z}`))
}

function orient(a: Vec3, b: Vec3, c: Vec3): number {
  return dot(cross(sub(b, a), sub(c, a)), sub(c, a)) === 0 ? 0 : Math.sign(dot(cross(sub(b, a), sub(c, a)), { x: 1, y: 1, z: 1 }) || 1)
}

function segmentsIntersect(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): boolean {
  const d1 = sub(q1, p1)
  const d2 = sub(q2, p2)
  const r = sub(p2, p1)
  const a = dot(d1, d1)
  const e = dot(d2, d2)
  const f = dot(d2, r)
  const c = dot(d1, r)
  const b = dot(d1, d2)
  const denom = a * e - b * b
  let s = 0
  let t = 0
  if (denom !== 0) s = Math.min(1, Math.max(0, (b * f - c * e) / denom))
  t = e === 0 ? 0 : (b * s + f) / e
  if (t < 0) {
    t = 0
    s = Math.min(1, Math.max(0, -c / (a || 1)))
  } else if (t > 1) {
    t = 1
    s = Math.min(1, Math.max(0, (b - c) / (a || 1)))
  }
  const c1 = { x: p1.x + d1.x * s, y: p1.y + d1.y * s, z: p1.z + d1.z * s }
  const c2 = { x: p2.x + d2.x * t, y: p2.y + d2.y * t, z: p2.z + d2.z * t }
  const dx = c1.x - c2.x
  const dy = c1.y - c2.y
  const dz = c1.z - c2.z
  return dx * dx + dy * dy + dz * dz < 1e-10
}

function trianglesIntersect(a: Triangle, b: Triangle): boolean {
  if (!aabbOverlap(a, b) || sharesVertex(a, b)) return false
  const edgesA: Array<[Vec3, Vec3]> = [
    [a.a, a.b],
    [a.b, a.c],
    [a.c, a.a],
  ]
  const edgesB: Array<[Vec3, Vec3]> = [
    [b.a, b.b],
    [b.b, b.c],
    [b.c, b.a],
  ]
  for (const [p, q] of edgesA) {
    for (const [r, s] of edgesB) {
      if (segmentsIntersect(p, q, r, s)) return true
    }
  }
  void orient
  return false
}

export function inspectMesh(model: MeshModel): MeshHealthReport {
  const triangles = model.triangles
  const bbox = bboxOf(triangles)
  const edgeFaces = new Map<string, number>()
  const directed = new Map<string, number>()
  const vertices = new Set<string>()
  for (const triangle of triangles) {
    for (const p of [triangle.a, triangle.b, triangle.c]) vertices.add(`${p.x},${p.y},${p.z}`)
    const edges: Array<[Vec3, Vec3]> = [
      [triangle.a, triangle.b],
      [triangle.b, triangle.c],
      [triangle.c, triangle.a],
    ]
    for (const [a, b] of edges) {
      const key = edgeKey(a, b)
      edgeFaces.set(key, (edgeFaces.get(key) ?? 0) + 1)
      const directedKey = directedEdgeKey(a, b)
      directed.set(directedKey, (directed.get(directedKey) ?? 0) + 1)
    }
  }

  let boundaryEdges = 0
  let nonManifoldEdges = 0
  let inconsistentNormalEdges = 0
  for (const [key, count] of edgeFaces) {
    if (count === 1) boundaryEdges++
    if (count > 2) nonManifoldEdges++
    if (count === 2) {
      const [left, right] = key.split('|')
      const sameDirection = (directed.get(`${left}>${right}`) ?? 0) + (directed.get(`${right}>${left}`) ?? 0)
      if (sameDirection !== 2 || ((directed.get(`${left}>${right}`) ?? 0) === 2 || (directed.get(`${right}>${left}`) ?? 0) === 2)) {
        inconsistentNormalEdges++
      }
    }
  }

  let selfIntersectionPairs = 0
  const selfIntersectionChecked = triangles.length <= 2500
  if (selfIntersectionChecked) {
    for (let i = 0; i < triangles.length; i++) {
      for (let j = i + 1; j < triangles.length; j++) {
        if (trianglesIntersect(triangles[i], triangles[j])) selfIntersectionPairs++
      }
    }
  }

  const closed = triangles.length > 0 && boundaryEdges === 0 && nonManifoldEdges === 0
  const watertight = closed && inconsistentNormalEdges === 0
  const notes: string[] = []
  const notesEn: string[] = []
  if (!triangles.length) {
    notes.push('网格没有三角面。')
    notesEn.push('The mesh has no triangles.')
  }
  if (boundaryEdges) {
    notes.push(`非封闭：发现 ${boundaryEdges} 条边界边。默认拒绝实体填充。可显式勾选表面壳层模式，仅按三角面-体素相交生成空心壳体。`)
    notesEn.push(`Open mesh: ${boundaryEdges} boundary edges. Solid fill is refused by default. Enable Surface Shell to keep a hollow triangle-voxel shell.`)
  }
  if (nonManifoldEdges) {
    notes.push(`非流形边 ${nonManifoldEdges} 条，需要先修复网格。`)
    notesEn.push(`${nonManifoldEdges} non-manifold edges need repair before solid voxelization.`)
  }
  if (inconsistentNormalEdges) {
    notes.push(`法线方向不一致的边 ${inconsistentNormalEdges} 条。`)
    notesEn.push(`${inconsistentNormalEdges} edges have inconsistent face winding.`)
  }
  if (!selfIntersectionChecked) {
    notes.push('三角面过多，自交检查未完整执行，结果仅供提示。')
    notesEn.push('Too many triangles for a full self-intersection check; treat this as a hint only.')
  } else if (selfIntersectionPairs) {
    notes.push(`自交提示：${selfIntersectionPairs} 对非邻接三角面相交。`)
    notesEn.push(`Self-intersection hint: ${selfIntersectionPairs} non-adjacent triangle pairs intersect.`)
  }
  if (watertight && !selfIntersectionPairs) {
    notes.push('网格封闭，边界边为 0。')
    notesEn.push('Mesh is closed with no boundary edges.')
  }

  let degenerate = 0
  for (const triangle of triangles) {
    const n = normalOf(triangle)
    if (dot(n, n) < 1e-16) degenerate++
  }
  if (degenerate) {
    notes.push(`退化三角面 ${degenerate} 个。`)
    notesEn.push(`${degenerate} degenerate triangles.`)
  }

  return {
    triangleCount: triangles.length,
    vertexCount: vertices.size,
    closed,
    watertight,
    boundaryEdges,
    nonManifoldEdges,
    inconsistentNormalEdges,
    selfIntersectionPairs,
    selfIntersectionChecked,
    bbox,
    notes,
    notesEn,
  }
}
