import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { sampleChibiFigurine } from '../src/inference/samples.ts'
import { extractForegroundMask, ensureForegroundMargin, maskBounds } from '../src/image/mask.ts'
import { extractTrimmedRaster, suggestSubjectCrop } from '../src/image/crop.ts'
import { cropMask, cropRaster } from '../src/image/raster.ts'
import { runPipeline } from '../src/manufacturing/pipeline.ts'
import { placePart } from '../src/manufacturing/assembly3d.ts'
import { voxelKey, voxelsFromParts } from '../src/manufacturing/voxels.ts'
import { completenessText } from '../src/export/files.ts'
import type { Raster } from '../src/types/project.ts'
import { decodeJpegFile } from './helpers/decodeJpeg.ts'

function chibi() {
  const raster = sampleChibiFigurine()
  return runPipeline({
    raster,
    mask: extractForegroundMask(raster),
    params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis: 'depth' },
  })
}

const CROP_FIXTURE = 'fixtures/q_figurine_crop.jpg'
const PHONE_FIXTURE = 'fixtures/phone_screenshot_figurine.jpg'

function fixtureRaster(path: string): Raster {
  return decodeJpegFile(path)
}

function runFixtureGates(raster: Raster) {
  const extracted = extractTrimmedRaster(raster)
  const previewMask = extractForegroundMask(extracted.raster)
  const bounds = maskBounds(previewMask, extracted.raster.width, extracted.raster.height)
  const crop = suggestSubjectCrop(extracted.raster.width, extracted.raster.height, bounds)
  const cropped = cropRaster(extracted.raster, crop)
  const padded = ensureForegroundMargin(
    cropped,
    cropMask(previewMask, extracted.raster.width, crop),
    Math.max(8, Math.round(Math.min(cropped.width, cropped.height) * 0.04)),
  )
  return runPipeline({
    raster: padded.raster,
    mask: padded.mask,
    params: { mode: 'A', layerCount: 4, gridWidth: 32, splitAccessories: true, stackAxis: 'depth' },
  })
}

function expectFixtureGates(result: ReturnType<typeof runPipeline>) {
  expect(result.report.validation.missingVoxels).toEqual([])
  expect(result.report.validation.extraVoxels).toEqual([])
  expect(result.report.validation.duplicateOwnership).toEqual([])
  expect(result.report.validation.bomMismatch).toBe(0)
  expect(result.report.validation.frontGridMismatch).toEqual([])
  expect(result.report.validation.physicalVerification).toBe('PENDING')
  expect(result.bom.modelBeads).toBe(result.report.validation.uniqueReassembledVoxels)
}

describe('voxel source of truth, decomposition, and front verification', () => {
  it('keeps part voxels disjoint and BOM equal to the unique reassembled voxel count', () => {
    const result = chibi()
    const records = voxelsFromParts(result.parts)
    const owners = new Map<string, string>()
    for (const record of records) {
      const key = voxelKey(record.x, record.y, record.z)
      expect(owners.has(key)).toBe(false)
      owners.set(key, record.partId)
    }
    expect(result.bom.modelBeads).toBe(owners.size)
    expect(result.report.validation.bomMismatch).toBe(0)
    expect(result.report.validation.missingVoxels).toEqual([])
    expect(result.report.validation.extraVoxels).toEqual([])
    expect(result.report.validation.duplicateOwnership).toEqual([])
    expect(result.bom.modelBeads).toBe(result.report.validation.uniqueReassembledVoxels)

    const peg = result.parts.find((part) => part.type === 'positioning-peg')
    const layers = result.parts.filter((part) => part.type === 'layer-plate')
    expect(peg).toBeTruthy()
    const pegKeys = new Set(placePart(peg!).map((bead) => voxelKey(bead.x, bead.y, bead.z)))
    for (const layer of layers) {
      for (const bead of placePart(layer)) {
        expect(pegKeys.has(voxelKey(bead.x, bead.y, bead.z))).toBe(false)
      }
    }
  })

  it('decomposes layers algorithmically and leaves the front observed grid uncut', () => {
    const result = chibi()
    const layers = result.parts.filter((part) => part.type === 'layer-plate')
    expect(layers.length).toBeGreaterThanOrEqual(2)
    const front = layers[layers.length - 1]
    const peg = front.markers.find((marker) => marker.label === 'PEG')
    expect(peg).toBeTruthy()
    expect(front.grid[peg!.y][peg!.x]).toBeTruthy()
    expect(result.parts.some((part) => part.type === 'bottom-support')).toBe(true)
    expect(result.report.validation.observedCount).toBeGreaterThan(0)
    expect(result.report.validation.inferredCount).toBeGreaterThan(0)
    expect(result.report.validation.engineeredCount).toBeGreaterThan(0)
  })

  it('matches the quantized front grid cell by cell and keeps physical verification pending', () => {
    const result = chibi()
    expect(result.report.validation.frontGridMismatch).toEqual([])
    expect(result.report.validation.physicalVerification).toBe('PENDING')
    const text = completenessText(result.report, 'zh')
    expect(text).toContain('数字体素与 BOM 100% 一致')
    expect(text).toContain('正面量化网格内部核对（不是原照片还原）')
    expect(text).toContain('未实物验证 / PENDING')
    expect(text).toContain('bomMismatch=0')
    expect(text).toContain('frontGridMismatch=0')
  })

  it('passes voxel, BOM, and front-grid gates on the cropped figurine fixture without ffmpeg', () => {
    const raster = fixtureRaster(CROP_FIXTURE)
    expect(raster.width).toBeGreaterThan(0)
    expect(raster.height).toBeGreaterThan(0)
    expect(raster.data.length).toBe(raster.width * raster.height * 4)
    expectFixtureGates(runFixtureGates(raster))
  }, 120000)

  it.skipIf(!fs.existsSync(PHONE_FIXTURE))('passes voxel, BOM, and front-grid gates on the optional phone screenshot fixture', () => {
    const raster = fixtureRaster(PHONE_FIXTURE)
    expect(raster.width).toBeGreaterThan(0)
    expect(raster.height).toBeGreaterThan(0)
    expect(raster.data.length).toBe(raster.width * raster.height * 4)
    expectFixtureGates(runFixtureGates(raster))
  }, 120000)
})
