import type { MeshModel } from './types.ts'
import { benchmarkColoredCube } from './benchmarks.ts'

function cubeCorners(): Array<[number, number, number]> {
  return [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
  ]
}

const CUBE_FACES: Array<[number, number, number]> = [
  [0, 1, 2], [0, 2, 3],
  [4, 6, 5], [4, 7, 6],
  [0, 4, 5], [0, 5, 1],
  [3, 2, 6], [3, 6, 7],
  [0, 3, 7], [0, 7, 4],
  [1, 5, 6], [1, 6, 2],
]

export function cubeObjText(): string {
  const lines = ['# p0 colored cube', 'o cube']
  for (const [x, y, z] of cubeCorners()) lines.push(`v ${x} ${y} ${z} 0.82 0.20 0.17`)
  for (const [a, b, c] of CUBE_FACES) lines.push(`f ${a + 1} ${b + 1} ${c + 1}`)
  return lines.join('\n')
}

export function cubeStlBuffer(): ArrayBuffer {
  const model = benchmarkColoredCube()
  const buffer = new ArrayBuffer(84 + model.triangles.length * 50)
  const view = new DataView(buffer)
  view.setUint32(80, model.triangles.length, true)
  let offset = 84
  for (const triangle of model.triangles) {
    offset += 12
    for (const p of [triangle.a, triangle.b, triangle.c]) {
      view.setFloat32(offset, p.x, true)
      view.setFloat32(offset + 4, p.y, true)
      view.setFloat32(offset + 8, p.z, true)
      offset += 12
    }
    offset += 2
  }
  return buffer
}

function pad4(bytes: Uint8Array, pad: number): Uint8Array {
  const extra = (4 - (bytes.length % 4)) % 4
  if (!extra) return bytes
  const out = new Uint8Array(bytes.length + extra)
  out.set(bytes)
  out.fill(pad, bytes.length)
  return out
}

export function cubeGlbBuffer(): ArrayBuffer {
  const positions = new Float32Array(cubeCorners().flat())
  const indices = new Uint16Array(CUBE_FACES.flat())
  const bin = new Uint8Array(positions.byteLength + indices.byteLength)
  bin.set(new Uint8Array(positions.buffer), 0)
  bin.set(new Uint8Array(indices.buffer), positions.byteLength)
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.82, 0.2, 0.17, 1], metallicFactor: 0, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' },
    ],
  }
  const jsonBytes = pad4(new TextEncoder().encode(JSON.stringify(json)), 0x20)
  const binBytes = pad4(bin, 0)
  const total = 12 + 8 + jsonBytes.length + 8 + binBytes.length
  const out = new ArrayBuffer(total)
  const view = new DataView(out)
  const bytes = new Uint8Array(out)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonBytes.length, true)
  view.setUint32(16, 0x4e4f534a, true)
  bytes.set(jsonBytes, 20)
  const binHeader = 20 + jsonBytes.length
  view.setUint32(binHeader, binBytes.length, true)
  view.setUint32(binHeader + 4, 0x004e4942, true)
  bytes.set(binBytes, binHeader + 8)
  return out
}

export function cubeMeshModel(): MeshModel {
  return benchmarkColoredCube()
}
