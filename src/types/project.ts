export type BeadSize = 'mini' | 'mini26' | 'midi'
export type BuildMode = 'A' | 'B'
export type StackAxis = 'depth' | 'height'
export type JointType = 'single' | 'double' | 'glue'
export type FitType = 'loose' | 'friction' | 'adhesive-assisted' | 'untested'
export type PaletteVerification = 'verified' | 'approximate' | 'unverified'
export type PaletteProvenance = 'ORIGINAL' | 'COMMUNITY_REFERENCE' | 'USER_IMPORT' | 'OFFICIAL'
export type DitherMode = 'off' | 'light' | 'detail'
export type PartType =
  | 'layer-plate'
  | 'front-plate'
  | 'back-plate'
  | 'accessory'
  | 'positioning-peg'
  | 'side-stop'
  | 'bottom-support'
  | 'internal-brace'
  | 'internal-support'
  | 'side-brace'
  | 'base-plate'
  | 'connector'
  | 'calibration'

export type Orientation = 'front' | 'back' | 'top' | 'side' | 'bottom'
export type AttachMethod = '插接' | '卡槽' | '正面叠粘'

export interface Pose {
  x: number
  y: number
  z: number
}

export interface PlacedBead {
  partId: string
  x: number
  y: number
  z: number
  code: string
}

export interface AssembledModel {
  beads: PlacedBead[]
  beadCount: number
}

export interface Raster {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface CropRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PaletteColor {
  code: string
  name: string
  hex: string
}

export interface Palette {
  id: string
  name: string
  brand: string
  verification: PaletteVerification
  provenance?: PaletteProvenance
  source: string
  license: string
  colors: PaletteColor[]
}

export interface Lab {
  L: number
  a: number
  b: number
}

export interface Marker {
  kind: 'slot' | 'tab' | 'align' | 'peg' | 'label'
  x: number
  y: number
  w: number
  h: number
  label: string
}

export interface Connection {
  targetId: string
  type: 'stack' | 'slot-tab' | 'glue' | 'peg' | 'brace' | 'support'
  cells: Array<{ x: number; y: number }>
  jointId?: string
}

export interface Part {
  id: string
  name: string
  nameEn: string
  type: PartType
  mode: BuildMode
  width: number
  height: number
  thickness: number
  beadCount: number
  grid: Array<Array<string | null>>
  markers: Marker[]
  colorCounts: Record<string, number>
  connections: Connection[]
  required: boolean
  generated: boolean
  exported: boolean
  calibration: boolean
  orientation: Orientation
  notes: string
  notesEn: string
  unverified: boolean
  layerIndex?: number
  accessoryKind?: string
  originX?: number
  originY?: number
  overlay?: boolean
  pose: Pose
  method: AttachMethod
}

export interface SlotSpec {
  gridPitchMm: number
  slotWidthCells: number
  slotActualWidthMm: number
  singlePanelThicknessMm: number
  tongueLayerCount: number
  tongueActualThicknessMm: number
  clearanceMm: number
  fitType: FitType
  jointType: JointType
  unverified: true
}

export interface BomLine {
  code: string
  name: string
  hex: string
  count: number
  spare: number
}

export interface Bom {
  lines: BomLine[]
  modelBeads: number
  calibrationBeads: number
  spareBeads: number
  totalWithSpare: number
  perPart: Record<string, number>
}

export interface CheckItem {
  id: string
  ok: boolean
  detail: string
  detailEn: string
}

export interface QualitySnapshot {
  maskWidth: number
  maskHeight: number
  interiorHoles: number
  clippedSilhouette: boolean
  gridMask: number[]
  gridWidth: number
  gridHeight: number
}

export interface PartAssemblyCheck {
  id: string
  ok: boolean
  beads: number
  collisions: number
  neighbors: string[]
  detail: string
  detailEn: string
}

export type VoxelSource = 'OBSERVED' | 'INFERRED' | 'ENGINEERED'

export interface VoxelCoord {
  x: number
  y: number
  z: number
}

export interface VoxelRecord {
  x: number
  y: number
  z: number
  colorId: string
  source: VoxelSource
  partId: string
}

export interface FrontGridMismatch {
  x: number
  y: number
  expectedColorId: string
  actualColorId: string | null
}

export interface ValidationReport {
  missingVoxels: VoxelCoord[]
  extraVoxels: VoxelCoord[]
  duplicateOwnership: VoxelCoord[]
  bomMismatch: number
  frontGridMismatch: FrontGridMismatch[]
  physicalVerification: 'PENDING' | 'PASSED' | 'FAILED'
  observedCount: number
  inferredCount: number
  engineeredCount: number
  uniqueReassembledVoxels: number
  totalBomBeads: number
}

export interface CompletenessReport {
  validation: ValidationReport
  registration: CheckItem[]
  connectivity: CheckItem[]
  blueprints: CheckItem[]
  exportInclusion: CheckItem[]
  bom: CheckItem[]
  silhouette: CheckItem[]
  assembly: CheckItem[]
  assemblyParts: PartAssemblyCheck[]
  requiredCount: number
  exportedRequiredCount: number
  coverage: number
  blueprintCoverage: number
  exportCoverage: number
  silhouetteFidelity: number
  reassemblyPassed: boolean
  complete: boolean
  integrityPassed: boolean
  exportVerified: boolean
  manufacturingWarnings: string[]
  physicalVerificationPending: true
}

export interface VoxelModel {
  width: number
  height: number
  depth: number
  occupied: Uint8Array
  colors: Array<string | null>
  thickness: Float32Array
  frontRgb: Uint8ClampedArray
}

export interface InferenceParams {
  gridWidth: number
  layerCount: number
  beadSize: BeadSize
  thicknessScale: number
  depthStrength: number
  shadingStrength: number
  symmetry: boolean
  maxColors: number
  dither: DitherMode
  mode: BuildMode
  stackAxis: StackAxis
  splitAccessories: boolean
  boardThicknessMm: number
  jointType: JointType
  clearanceMm: number
  includeCalibration: boolean
  spareRatio: number
  paletteId: string
  faceRefine: boolean
}

export interface DepthField {
  width: number
  height: number
  thickness: Float32Array
  source: 'heuristic' | 'ml'
}

export interface PipelineResult {
  params: InferenceParams
  palette: Palette
  mask: Uint8Array
  crop: CropRect
  voxels: VoxelModel
  parts: Part[]
  slot: SlotSpec | null
  bom: Bom
  assembled: AssembledModel
  manufacturingVoxels: VoxelRecord[]
  observedFront: Array<string | null>
  report: CompletenessReport
  quality: QualitySnapshot
  colorError: { meanDeltaE: number; maxDeltaE: number }
  warnings: string[]
  recommendedMode: BuildMode
  faceRefine: import('../manufacturing/faceRefine.ts').FaceRefinePlate | null
}

export const BEAD_PITCH_MM: Record<BeadSize, number> = {
  mini: 2.6,
  mini26: 2.6,
  midi: 5,
}

export function beadPitchMm(size: BeadSize): number {
  return size === 'midi' ? 5 : 2.6
}

export function idx(x: number, y: number, w: number): number {
  return y * w + x
}

export function voxelIndex(x: number, y: number, z: number, w: number, h: number): number {
  return (z * h + y) * w + x
}
