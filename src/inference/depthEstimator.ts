import type { DepthField, Raster } from '../types/project.ts'

export interface DepthInput {
  raster: Raster
  mask: Uint8Array
  thicknessScale: number
  depthStrength: number
  shadingStrength: number
  symmetry: boolean
}

export interface DepthEstimator {
  source: 'heuristic' | 'ml'
  estimate(input: DepthInput): DepthField
}

export class MlDepthEstimatorPlaceholder implements DepthEstimator {
  source = 'ml' as const
  estimate(_input: DepthInput): DepthField {
    throw new Error('ONNX / transformers.js depth models are reserved for phase 2. MVP uses the heuristic estimator.')
  }
}
