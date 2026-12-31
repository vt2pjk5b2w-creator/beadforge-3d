import { rasterFromImageData } from './raster.ts'
import type { Raster } from '../types/project.ts'

export async function fileToRaster(file: File): Promise<Raster> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0)
  return rasterFromImageData(ctx.getImageData(0, 0, canvas.width, canvas.height))
}

export function rasterToCanvas(raster: Raster): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = raster.width
  canvas.height = raster.height
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height), 0, 0)
  return canvas
}

export function drawRaster(canvas: HTMLCanvasElement, raster: Raster) {
  canvas.width = raster.width
  canvas.height = raster.height
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height), 0, 0)
}
