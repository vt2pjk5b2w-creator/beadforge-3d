import fs from 'node:fs'
import jpeg from 'jpeg-js'
import type { Raster } from '../../src/types/project.ts'

export function decodeJpegFile(path: string): Raster {
  const decoded = jpeg.decode(fs.readFileSync(path), { useTArray: true, formatAsRGBA: true })
  return {
    width: decoded.width,
    height: decoded.height,
    data: new Uint8ClampedArray(decoded.data),
  }
}
