import { importMeshBytes } from './importThree.ts'
import type { MeshModel } from './types.ts'

export async function importMeshFile(file: File): Promise<MeshModel> {
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.obj')) return importMeshBytes(file.name, await file.text())
  if (lower.endsWith('.stl') || lower.endsWith('.glb')) return importMeshBytes(file.name, await file.arrayBuffer())
  throw new Error('仅支持 .glb / .stl / .obj')
}
