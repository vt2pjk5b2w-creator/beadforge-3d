import { runPipeline } from '../manufacturing/pipeline.ts'
import type { CropRect, InferenceParams, Palette, Raster } from '../types/project.ts'

export interface WorkerRequest {
  raster: Raster
  crop?: CropRect
  mask?: Uint8Array
  params?: Partial<InferenceParams>
  palette?: Palette
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const result = runPipeline(event.data)
    self.postMessage({ ok: true, result })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    self.postMessage({ ok: false, error: message })
  }
}
