import { bboxOf } from './geometry.ts'
import { inspectMesh } from './inspect.ts'
import type { MeshModel, Triangle, Vec3 } from './types.ts'

export interface MeshStats {
  format: MeshModel['format']
  vertexCount: number
  faceCount: number
  boundingDimensions: Vec3
}

export interface NormalizedMesh {
  model: MeshModel
  stats: MeshStats
  originalBounds: { min: Vec3; max: Vec3; size: Vec3 }
  normalizedBounds: { min: Vec3; max: Vec3; size: Vec3 }
  scale: number
}

function mapPoint(point: Vec3, center: Vec3, minY: number, scale: number): Vec3 {
  return {
    x: (point.x - center.x) * scale,
    y: (point.y - minY) * scale,
    z: (point.z - center.z) * scale,
  }
}

export function meshStats(model: MeshModel): MeshStats {
  const health = inspectMesh(model)
  return {
    format: model.format,
    vertexCount: health.vertexCount,
    faceCount: health.triangleCount,
    boundingDimensions: health.bbox.size,
  }
}

/** Center X/Z, stand the mesh on Y=0, and scale the longest axis to 2. */
export function normalizeMesh(model: MeshModel, targetLongest = 2): NormalizedMesh {
  const originalBounds = bboxOf(model.triangles)
  const longest = Math.max(originalBounds.size.x, originalBounds.size.y, originalBounds.size.z, 1e-6)
  const scale = targetLongest / longest
  const center = {
    x: (originalBounds.min.x + originalBounds.max.x) / 2,
    y: (originalBounds.min.y + originalBounds.max.y) / 2,
    z: (originalBounds.min.z + originalBounds.max.z) / 2,
  }
  const triangles: Triangle[] = model.triangles.map((triangle) => ({
    a: mapPoint(triangle.a, center, originalBounds.min.y, scale),
    b: mapPoint(triangle.b, center, originalBounds.min.y, scale),
    c: mapPoint(triangle.c, center, originalBounds.min.y, scale),
    color: triangle.color,
  }))
  const normalized: MeshModel = { ...model, triangles }
  return {
    model: normalized,
    stats: meshStats(model),
    originalBounds,
    normalizedBounds: bboxOf(triangles),
    scale,
  }
}
