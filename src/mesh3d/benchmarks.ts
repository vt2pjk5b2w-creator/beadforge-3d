import { boxTriangles, tri, v } from './geometry.ts'
import type { MeshModel, Rgb, Triangle } from './types.ts'

const RED: Rgb = { r: 209, g: 50, b: 44 }
const BLUE: Rgb = { r: 58, g: 126, b: 190 }
const GREEN: Rgb = { r: 94, g: 154, b: 58 }
const GOLD: Rgb = { r: 224, g: 176, b: 58 }
const IVORY: Rgb = { r: 244, g: 239, b: 228 }
const CHAR: Rgb = { r: 58, g: 54, b: 50 }

function paintFaces(triangles: Triangle[], colors: Rgb[]): Triangle[] {
  return triangles.map((triangle, index) => ({ ...triangle, color: colors[Math.floor(index / 2) % colors.length] }))
}

export function benchmarkColoredCube(): MeshModel {
  const triangles = paintFaces(boxTriangles(v(0, 0, 0), v(1, 1, 1), RED), [RED, BLUE, GREEN, GOLD, IVORY, CHAR])
  return { name: 'closed-colored-cube', format: 'benchmark', triangles, colorSource: 'material' }
}

export function benchmarkHollowBox(): MeshModel {
  const outer = boxTriangles(v(0, 0, 0), v(1, 1, 1), BLUE)
  const inner = boxTriangles(v(0.25, 0.25, 0.25), v(0.75, 0.75, 0.75), IVORY, true)
  return { name: 'hollow-cavity-box', format: 'benchmark', triangles: [...outer, ...inner], colorSource: 'material' }
}

export function benchmarkThinShell(): MeshModel {
  const outer = boxTriangles(v(0, 0, 0), v(1, 1, 1), GREEN)
  const inner = boxTriangles(v(0.03, 0.03, 0.03), v(0.97, 0.97, 0.97), GREEN, true)
  return { name: 'thin-wall-shell', format: 'benchmark', triangles: [...outer, ...inner], colorSource: 'material' }
}

function extrudeProfile(profile: Array<{ x: number; y: number }>, z0: number, z1: number, color: Rgb): Triangle[] {
  const triangles: Triangle[] = []
  const n = profile.length
  for (let i = 1; i < n - 1; i++) {
    triangles.push(tri(v(profile[0].x, profile[0].y, z0), v(profile[i + 1].x, profile[i + 1].y, z0), v(profile[i].x, profile[i].y, z0), color))
    triangles.push(tri(v(profile[0].x, profile[0].y, z1), v(profile[i].x, profile[i].y, z1), v(profile[i + 1].x, profile[i + 1].y, z1), color))
  }
  for (let i = 0; i < n; i++) {
    const a = profile[i]
    const b = profile[(i + 1) % n]
    triangles.push(tri(v(a.x, a.y, z0), v(b.x, b.y, z0), v(b.x, b.y, z1), color))
    triangles.push(tri(v(a.x, a.y, z0), v(b.x, b.y, z1), v(a.x, a.y, z1), color))
  }
  return triangles
}

export function benchmarkCantilever(): MeshModel {
  const profile = [
    { x: 0, y: 0 },
    { x: 0.4, y: 0 },
    { x: 0.4, y: 0.45 },
    { x: 1, y: 0.45 },
    { x: 1, y: 0.62 },
    { x: 0, y: 0.62 },
  ]
  return {
    name: 'floating-cantilever',
    format: 'benchmark',
    triangles: extrudeProfile(profile, 0, 0.4, GOLD),
    colorSource: 'material',
  }
}

export const MESH_BENCHMARKS = [
  { id: 'cube', name: '封闭彩色立方体', nameEn: 'Closed colored cube', build: benchmarkColoredCube },
  { id: 'cavity', name: '带内部空腔模型', nameEn: 'Hollow cavity box', build: benchmarkHollowBox },
  { id: 'thin', name: '薄壁模型', nameEn: 'Thin-wall shell', build: benchmarkThinShell },
  { id: 'cantilever', name: '悬空结构模型', nameEn: 'Floating cantilever', build: benchmarkCantilever },
] as const
