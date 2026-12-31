import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import type { ColorSource, MeshModel, Rgb, Triangle, Vec3 } from './types.ts'

export type ImportFormat = 'glb' | 'stl' | 'obj'

function toRgb(color: THREE.Color): Rgb {
  return { r: Math.round(color.r * 255), g: Math.round(color.g * 255), b: Math.round(color.b * 255) }
}

function sampleTexture(texture: THREE.Texture, u: number, v: number): Rgb | null {
  const image = texture.image as CanvasImageSource | undefined
  if (!image || typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const width = (image as HTMLImageElement).width || 1
  const height = (image as HTMLImageElement).height || 1
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(image, 0, 0)
  const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)))
  const y = Math.min(height - 1, Math.max(0, Math.floor((1 - v) * height)))
  const pixel = ctx.getImageData(x, y, 1, 1).data
  return { r: pixel[0], g: pixel[1], b: pixel[2] }
}

function materialColor(material: THREE.Material | THREE.Material[] | undefined): { color: Rgb | null; source: ColorSource; map: THREE.Texture | null } {
  const mat = Array.isArray(material) ? material[0] : material
  if (!mat) return { color: null, source: 'none', map: null }
  const std = mat as THREE.MeshStandardMaterial
  if (std.map) return { color: std.color ? toRgb(std.color) : null, source: 'texture', map: std.map }
  if (std.color) return { color: toRgb(std.color), source: 'material', map: null }
  return { color: null, source: 'none', map: null }
}

export function meshTriangles(root: THREE.Object3D): { triangles: Triangle[]; colorSource: ColorSource } {
  const triangles: Triangle[] = []
  let colorSource: ColorSource = 'none'
  root.updateMatrixWorld(true)
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry
    const position = geometry.getAttribute('position')
    const uv = geometry.getAttribute('uv')
    const colorAttr = geometry.getAttribute('color')
    const info = materialColor(mesh.material)
    if (info.source !== 'none') colorSource = info.source
    if (colorAttr) colorSource = 'vertex'
    for (let i = 0; i < position.count; i += 3) {
      const pts: Vec3[] = []
      for (let k = 0; k < 3; k++) {
        const p = new THREE.Vector3(position.getX(i + k), position.getY(i + k), position.getZ(i + k)).applyMatrix4(mesh.matrixWorld)
        pts.push({ x: p.x, y: p.y, z: p.z })
      }
      let color: Rgb | null = info.color
      if (colorAttr) {
        color = {
          r: Math.round(((colorAttr.getX(i) + colorAttr.getX(i + 1) + colorAttr.getX(i + 2)) / 3) * 255),
          g: Math.round(((colorAttr.getY(i) + colorAttr.getY(i + 1) + colorAttr.getY(i + 2)) / 3) * 255),
          b: Math.round(((colorAttr.getZ(i) + colorAttr.getZ(i + 1) + colorAttr.getZ(i + 2)) / 3) * 255),
        }
      } else if (info.map && uv) {
        const u = (uv.getX(i) + uv.getX(i + 1) + uv.getX(i + 2)) / 3
        const v = (uv.getY(i) + uv.getY(i + 1) + uv.getY(i + 2)) / 3
        color = sampleTexture(info.map, u, v) ?? info.color
      }
      triangles.push({ a: pts[0], b: pts[1], c: pts[2], color })
    }
  })
  return { triangles, colorSource }
}

export function formatFromName(name: string): ImportFormat | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.glb')) return 'glb'
  if (lower.endsWith('.stl')) return 'stl'
  if (lower.endsWith('.obj')) return 'obj'
  return null
}

export async function importMeshBytes(name: string, data: ArrayBuffer | string): Promise<MeshModel> {
  const format = formatFromName(name)
  if (!format) throw new Error('仅支持 .glb / .stl / .obj')
  if (format === 'obj') {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
    const extracted = meshTriangles(new OBJLoader().parse(text))
    return { name, format, triangles: extracted.triangles, colorSource: extracted.colorSource }
  }
  const buffer = typeof data === 'string' ? new TextEncoder().encode(data).buffer : data
  if (format === 'stl') {
    const geometry = new STLLoader().parse(buffer)
    const extracted = meshTriangles(new THREE.Mesh(geometry))
    const hasVertex = Boolean(geometry.getAttribute('color'))
    return {
      name,
      format,
      triangles: hasVertex ? extracted.triangles : extracted.triangles.map((triangle) => ({ ...triangle, color: null })),
      colorSource: hasVertex ? 'vertex' : 'none',
    }
  }
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  const extracted = meshTriangles(gltf.scene)
  return { name, format, triangles: extracted.triangles, colorSource: extracted.colorSource }
}
