import { readFileSync, writeFileSync } from 'node:fs'
import { preparePalette } from '../src/color/quantize.ts'
import { STUDIO_PALETTE } from '../src/palettes/studio.ts'
import type { Raster } from '../src/types/project.ts'
import { sampleFrontBeads, type SamplingMethod } from './estimation_color.ts'

const work = process.argv[2]
const method = (process.argv[3] ?? '5x5') as SamplingMethod
const maskPath = process.argv[4]
const outPath = process.argv[5]
if (!work || !maskPath || !outPath) throw new Error('usage: estimation_sample_front.ts <workdir> <method> <mask.json> <out.json>')

const meta = JSON.parse(readFileSync(`${work}/meta.json`, 'utf8')) as { width: number; height: number; gridWidth: number }
const rgba = readFileSync(`${work}/crop.rgba`)
const mask = new Uint8Array(readFileSync(`${work}/mask.u8`))
const occupied = Uint8Array.from(JSON.parse(readFileSync(maskPath, 'utf8')) as number[])
const raster: Raster = {
  width: meta.width,
  height: meta.height,
  data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength),
}
const gridH = Math.max(16, Math.round(meta.gridWidth * (raster.height / raster.width)))
const beads = sampleFrontBeads(raster, mask, occupied, meta.gridWidth, gridH, preparePalette(STUDIO_PALETTE), method)
writeFileSync(outPath, JSON.stringify({ method, gridWidth: meta.gridWidth, gridHeight: gridH, beads }))
console.log(JSON.stringify({ method, beads: beads.length, confident: beads.filter((b) => b.confident).length }))
