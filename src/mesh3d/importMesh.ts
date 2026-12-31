import type { ColorSource, MeshModel, Rgb, Triangle, Vec3 } from './types.ts'

function rgb(r: number, g: number, b: number): Rgb {
  return { r, g, b }
}

export function parseStl(buffer: ArrayBuffer, name: string): MeshModel {
  const bytes = new Uint8Array(buffer)
  const asText = new TextDecoder().decode(bytes.slice(0, Math.min(bytes.length, 80))).trim().toLowerCase()
  const looksAscii = asText.startsWith('solid') && !isBinaryStl(bytes)
  const triangles = looksAscii ? parseAsciiStl(new TextDecoder().decode(bytes)) : parseBinaryStl(bytes)
  return { name, format: 'stl', triangles, colorSource: 'none' }
}

function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.length < 84) return false
  const count = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true)
  return 84 + count * 50 === bytes.length
}

function parseBinaryStl(bytes: Uint8Array): Triangle[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(80, true)
  const triangles: Triangle[] = []
  let offset = 84
  for (let i = 0; i < count; i++) {
    offset += 12
    const pts: Vec3[] = []
    for (let k = 0; k < 3; k++) {
      pts.push({ x: view.getFloat32(offset, true), y: view.getFloat32(offset + 4, true), z: view.getFloat32(offset + 8, true) })
      offset += 12
    }
    offset += 2
    triangles.push({ a: pts[0], b: pts[1], c: pts[2], color: null })
  }
  return triangles
}

function parseAsciiStl(text: string): Triangle[] {
  const triangles: Triangle[] = []
  const verts: Vec3[] = []
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts[0] !== 'vertex') continue
    verts.push({ x: Number(parts[1]), y: Number(parts[2]), z: Number(parts[3]) })
    if (verts.length === 3) {
      triangles.push({ a: verts[0], b: verts[1], c: verts[2], color: null })
      verts.length = 0
    }
  }
  return triangles
}

export function parseObj(text: string, name: string): MeshModel {
  const positions: Vec3[] = []
  const colors: Array<Rgb | null> = []
  const triangles: Triangle[] = []
  let colorSource: ColorSource = 'none'
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/\s+/)
    if (parts[0] === 'v') {
      positions.push({ x: Number(parts[1]), y: Number(parts[2]), z: Number(parts[3]) })
      if (parts.length >= 7) {
        colors.push(rgb(Math.round(Number(parts[4]) * 255), Math.round(Number(parts[5]) * 255), Math.round(Number(parts[6]) * 255)))
        colorSource = 'vertex'
      } else colors.push(null)
    } else if (parts[0] === 'f') {
      const idx = parts.slice(1).map((token) => {
        const n = Number(token.split('/')[0])
        return n < 0 ? positions.length + n : n - 1
      })
      for (let i = 1; i < idx.length - 1; i++) {
        const ia = idx[0]
        const ib = idx[i]
        const ic = idx[i + 1]
        const ca = colors[ia]
        const cb = colors[ib]
        const cc = colors[ic]
        const color = ca && cb && cc ? rgb((ca.r + cb.r + cc.r) / 3, (ca.g + cb.g + cc.g) / 3, (ca.b + cb.b + cc.b) / 3) : ca ?? cb ?? cc
        triangles.push({ a: positions[ia], b: positions[ib], c: positions[ic], color })
      }
    }
  }
  return { name, format: 'obj', triangles, colorSource }
}

export function meshFromTriangles(name: string, format: MeshModel['format'], triangles: Triangle[], colorSource: ColorSource): MeshModel {
  return { name, format, triangles, colorSource }
}
