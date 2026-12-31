import type { CropRect, Raster } from '../types/project.ts'

export function createRaster(width: number, height: number, fill = 0): Raster {
  const data = new Uint8ClampedArray(width * height * 4)
  if (fill) data.fill(fill)
  return { width, height, data }
}

export function cloneRaster(src: Raster): Raster {
  return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) }
}

export function cropRaster(src: Raster, rect: CropRect): Raster {
  const x0 = Math.max(0, Math.floor(rect.x))
  const y0 = Math.max(0, Math.floor(rect.y))
  const x1 = Math.min(src.width, Math.ceil(rect.x + rect.width))
  const y1 = Math.min(src.height, Math.ceil(rect.y + rect.height))
  const width = Math.max(1, x1 - x0)
  const height = Math.max(1, y1 - y0)
  const out = createRaster(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = ((y0 + y) * src.width + (x0 + x)) * 4
      const di = (y * width + x) * 4
      out.data[di] = src.data[si]
      out.data[di + 1] = src.data[si + 1]
      out.data[di + 2] = src.data[si + 2]
      out.data[di + 3] = src.data[si + 3]
    }
  }
  return out
}

export function cropMask(mask: Uint8Array, srcWidth: number, rect: CropRect): Uint8Array {
  const x0 = Math.max(0, Math.floor(rect.x))
  const y0 = Math.max(0, Math.floor(rect.y))
  const x1 = Math.min(srcWidth, Math.ceil(rect.x + rect.width))
  const y1 = Math.min(Math.floor(mask.length / srcWidth), Math.ceil(rect.y + rect.height))
  const width = Math.max(1, x1 - x0)
  const height = Math.max(1, y1 - y0)
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] = mask[(y0 + y) * srcWidth + (x0 + x)] ?? 0
    }
  }
  return out
}

export function sampleRaster(src: Raster, width: number, height: number): Raster {
  const out = createRaster(width, height)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(src.height - 1, Math.floor(((y + 0.5) * src.height) / height))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(src.width - 1, Math.floor(((x + 0.5) * src.width) / width))
      const si = (sy * src.width + sx) * 4
      const di = (y * width + x) * 4
      out.data[di] = src.data[si]
      out.data[di + 1] = src.data[si + 1]
      out.data[di + 2] = src.data[si + 2]
      out.data[di + 3] = src.data[si + 3]
    }
  }
  return out
}

export function rasterFromImageData(image: ImageData): Raster {
  return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }
}

export function rasterToImageData(raster: Raster): ImageData {
  return new ImageData(new Uint8ClampedArray(raster.data), raster.width, raster.height)
}
