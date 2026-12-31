import type { Rgb, Triangle, Vec3 } from './types.ts'

export function v(x: number, y: number, z: number): Vec3 {
  return { x, y, z }
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

export function tri(a: Vec3, b: Vec3, c: Vec3, color: Rgb | null): Triangle {
  return { a, b, c, color }
}

export function bboxOf(triangles: Triangle[]): { min: Vec3; max: Vec3; size: Vec3 } {
  const min = { x: Infinity, y: Infinity, z: Infinity }
  const max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const triangle of triangles) {
    for (const p of [triangle.a, triangle.b, triangle.c]) {
      min.x = Math.min(min.x, p.x)
      min.y = Math.min(min.y, p.y)
      min.z = Math.min(min.z, p.z)
      max.x = Math.max(max.x, p.x)
      max.y = Math.max(max.y, p.y)
      max.z = Math.max(max.z, p.z)
    }
  }
  if (!triangles.length) {
    return { min: v(0, 0, 0), max: v(0, 0, 0), size: v(0, 0, 0) }
  }
  return { min, max, size: v(max.x - min.x, max.y - min.y, max.z - min.z) }
}

export function boxTriangles(min: Vec3, max: Vec3, color: Rgb | null, inward = false): Triangle[] {
  const p = [
    v(min.x, min.y, min.z),
    v(max.x, min.y, min.z),
    v(max.x, max.y, min.z),
    v(min.x, max.y, min.z),
    v(min.x, min.y, max.z),
    v(max.x, min.y, max.z),
    v(max.x, max.y, max.z),
    v(min.x, max.y, max.z),
  ]
  const faces: Array<[number, number, number, number]> = [
    [0, 1, 2, 3],
    [5, 4, 7, 6],
    [4, 0, 3, 7],
    [1, 5, 6, 2],
    [3, 2, 6, 7],
    [4, 5, 1, 0],
  ]
  const out: Triangle[] = []
  for (const [a, b, c, d] of faces) {
    if (inward) {
      out.push(tri(p[a], p[c], p[b], color), tri(p[a], p[d], p[c], color))
    } else {
      out.push(tri(p[a], p[b], p[c], color), tri(p[a], p[c], p[d], color))
    }
  }
  return out
}

function pointKey(p: Vec3): string {
  return `${p.x.toFixed(5)},${p.y.toFixed(5)},${p.z.toFixed(5)}`
}

export function edgeKey(a: Vec3, b: Vec3): string {
  const ka = pointKey(a)
  const kb = pointKey(b)
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}

export function directedEdgeKey(a: Vec3, b: Vec3): string {
  return `${pointKey(a)}>${pointKey(b)}`
}
