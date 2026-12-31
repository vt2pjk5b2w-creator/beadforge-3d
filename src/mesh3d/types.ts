export type Vec3 = { x: number; y: number; z: number }
export type Rgb = { r: number; g: number; b: number }
export type VerticalAxis = 'x' | 'y' | 'z'
export type FillMode = 'solid' | 'shell'
export type ColorSource = 'texture' | 'material' | 'vertex' | 'none' | 'user'

export interface Triangle {
  a: Vec3
  b: Vec3
  c: Vec3
  color: Rgb | null
}

export interface MeshModel {
  name: string
  format: 'glb' | 'gltf' | 'obj' | 'stl' | 'benchmark'
  triangles: Triangle[]
  colorSource: ColorSource
}

export interface MeshHealthReport {
  triangleCount: number
  vertexCount: number
  closed: boolean
  watertight: boolean
  boundaryEdges: number
  nonManifoldEdges: number
  inconsistentNormalEdges: number
  selfIntersectionPairs: number
  selfIntersectionChecked: boolean
  bbox: { min: Vec3; max: Vec3; size: Vec3 }
  notes: string[]
  notesEn: string[]
}

export interface VoxelCoord {
  x: number
  y: number
  z: number
}

export interface ManufacturingVoxel {
  x: number
  y: number
  z: number
  colorId: string
  layer: number
  source: 'MODEL'
}

export interface LayerSlice {
  layer: number
  width: number
  height: number
  grid: Array<Array<string | null>>
  beadCount: number
  colorCounts: Record<string, number>
}

export interface ColorMatchReport {
  paletteId: string
  paletteName: string
  paletteBrand: string
  paletteVerified: boolean
  mardChartLoaded: boolean
  exactMatchClaimed: boolean
  meanDeltaE: number
  maxDeltaE: number
  meanRgbDistance: number
  maxRgbDistance: number
  sampledBeads: number
  note: string
  noteEn: string
}

export interface ReassemblyReport {
  missing: VoxelCoord[]
  extra: VoxelCoord[]
  duplicate: VoxelCoord[]
  colorMismatch: Array<VoxelCoord & { expectedColorId: string; actualColorId: string | null }>
  layerMismatch: Array<VoxelCoord & { expectedLayer: number; actualLayer: number | null }>
  bomMismatch: number
  bodyBeads: number
  reassembledBeads: number
  passed: boolean
}

export interface ManufacturabilityIssue {
  kind: 'low-contact' | 'isolated' | 'single-point' | 'floating-layer' | 'unsupported-bead'
  layer: number
  x: number
  y: number
  detail: string
  detailEn: string
}

export interface ManufacturabilityReport {
  issues: ManufacturabilityIssue[]
  layerContact: Array<{ layer: number; beads: number; supported: number; contactRatio: number }>
  passed: boolean
}

export interface MeshPipelineParams {
  longestEdgeBeads: number
  verticalAxis: VerticalAxis
  fillMode: FillMode
  fallbackColor: Rgb
  allowShellForOpenMesh: boolean
}

export interface MeshPipelineResult {
  modelName: string
  health: MeshHealthReport
  params: MeshPipelineParams
  voxelSize: number
  gridSize: VoxelCoord
  occupancyRule: string
  occupancyRuleEn: string
  materialCount: number
  cavityCount: number
  exteriorCount: number
  thinWallWarning: boolean
  thinWallDetail: string
  thinWallDetailEn: string
  color: ColorMatchReport
  layers: LayerSlice[]
  bodyVoxels: ManufacturingVoxel[]
  engineeredVoxels: ManufacturingVoxel[]
  reassembly: ReassemblyReport
  manufacturability: ManufacturabilityReport
  warnings: string[]
}
