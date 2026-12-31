import { describe, expect, it } from 'vitest'
import { extractForegroundMask } from '../src/image/mask.ts'
import { sampleChibiFigurine } from '../src/inference/samples.ts'
import {
  buildFaceRefinePlate,
  buildMeshFaceRefinePlate,
  detectFaceRegion,
  faceOverlayGrid,
  projectMeshFrontGrid,
} from '../src/manufacturing/faceRefine.ts'
import { runPipeline } from '../src/manufacturing/pipeline.ts'
import { benchmarkColoredCube } from '../src/mesh3d/benchmarks.ts'
import { voxelizeMeshToUnified } from '../src/mesh3d/unifiedVoxel.ts'
import { MARD_221_PALETTE } from '../src/palettes/mard221.ts'
import { orderAssemblyPieces, partsToGuidePieces } from '../src/render/assemblyGuide.ts'
import { contrastInk, isMajorGridLine, legendEntries } from '../src/render/mardBlueprint.ts'
import { collectMeshFaceOverlay, collectOverlayAlignments, overlayOffset } from '../src/render/overlayChart.ts'
import type { Part } from '../src/types/project.ts'

function stubPart(partial: Partial<Part> & Pick<Part, 'id' | 'width' | 'height' | 'grid'>): Part {
  return {
    name: partial.id,
    nameEn: partial.id,
    type: 'layer-plate',
    mode: 'A',
    thickness: 1,
    beadCount: partial.grid.flat().filter(Boolean).length,
    markers: [],
    colorCounts: {},
    connections: [],
    required: true,
    generated: true,
    exported: false,
    calibration: false,
    orientation: 'front',
    notes: '',
    notesEn: '',
    unverified: true,
    originX: 0,
    originY: 0,
    pose: { x: 0, y: 0, z: 0 },
    method: '正面叠粘',
    ...partial,
  }
}

describe('v7 blueprint upgrades', () => {
  it('marks every fifth grid line as a bold 5×5 divider and keeps contrasting in-cell labels', () => {
    expect(isMajorGridLine(0)).toBe(true)
    expect(isMajorGridLine(5)).toBe(true)
    expect(isMajorGridLine(4)).toBe(false)
    expect(contrastInk('#FAF5CD')).toBe('#1a1816')
    expect(contrastInk('#1a1816')).toBe('#f7f3ea')
    const legend = legendEntries({ A1: 4, H7: 2 }, MARD_221_PALETTE)
    expect(legend.map((entry) => entry.code)).toEqual(['A1', 'H7'])
    expect(legend.reduce((sum, entry) => sum + entry.count, 0)).toBe(6)
  })

  it('builds a 2× mini-bead face plate without introducing extra palette colors', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      palette: MARD_221_PALETTE,
      params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis: 'depth', faceRefine: true },
    })
    expect(result.faceRefine).not.toBeNull()
    const face = result.faceRefine!
    const region = detectFaceRegion(result.mask, result.quality.gridWidth, result.quality.gridHeight)
    expect(region).not.toBeNull()
    expect(face.width).toBe(region!.width * 2)
    expect(face.height).toBe(region!.height * 2)
    expect(face.pitchMm).toBe(2.6)
    expect(face.parentPitchMm).toBe(5)
    expect(face.beadCount).toBeGreaterThan(0)
    const allowed = new Set(face.allowedCodes)
    expect(Object.keys(face.colorCounts).every((code) => allowed.has(code))).toBe(true)
    expect(faceOverlayGrid(face).length).toBe(region!.height)
    expect(result.report.integrityPassed).toBe(true)
    expect(result.parts.some((part) => part.id === 'FACE')).toBe(false)
  })

  it('keeps mesh face refinement on the existing 2.6 mm palette and crops the front-face region', () => {
    const unified = voxelizeMeshToUnified(benchmarkColoredCube(), 28, MARD_221_PALETTE)
    const front = projectMeshFrontGrid(unified)
    const face = buildMeshFaceRefinePlate(front.grid, '')
    expect(face).not.toBeNull()
    expect(face!.pitchMm).toBe(2.6)
    expect(face!.parentPitchMm).toBe(2.6)
    expect(face!.width).toBe(face!.region.width)
    expect(Object.keys(face!.colorCounts).every((code) => face!.allowedCodes.includes(code))).toBe(true)
    const overlay = collectMeshFaceOverlay(face!, { id: 'front-projection', width: front.width, height: front.height })
    if (face!.region.width < front.width || face!.region.height < front.height) {
      expect(overlay?.leftColumn).toBe(face!.region.x + 1)
      expect(overlay?.topRow).toBe(face!.region.y + 1)
    }
  })

  it('orders dependent pieces after their supporting neighbors and records overlay offsets', () => {
    const base = stubPart({
      id: 'P01',
      width: 6,
      height: 6,
      grid: Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => 'A1')),
      originX: 1,
      originY: 1,
      pose: { x: 1, y: 1, z: 0 },
      method: '插接',
    })
    const face = stubPart({
      id: 'P02',
      width: 3,
      height: 2,
      grid: [
        ['H7', 'H7', null],
        ['H7', null, null],
      ],
      originX: 3,
      originY: 2,
      pose: { x: 3, y: 2, z: 1 },
      type: 'accessory',
      overlay: true,
      method: '正面叠粘',
      connections: [{ targetId: 'P01', type: 'glue', cells: [{ x: 0, y: 0 }] }],
    })
    const ordered = orderAssemblyPieces(partsToGuidePieces([face, base]))
    expect(ordered.map((piece) => piece.id)).toEqual(['P01', 'P02'])
    const alignment = overlayOffset(
      { id: 'P02', width: 3, height: 2, originX: 3, originY: 2 },
      { id: 'P01', width: 6, height: 6, originX: 1, originY: 1 },
    )
    expect(alignment.leftColumn).toBe(3)
    expect(alignment.topRow).toBe(2)
    expect(collectOverlayAlignments([base, face]).some((item) => item.pieceId === 'P02' && item.underlayId === 'P01')).toBe(true)
  })

  it('keeps overlay offsets on the underlay and places supports after their body layers', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      palette: MARD_221_PALETTE,
      params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis: 'depth', faceRefine: true },
    })
    const overlays = collectOverlayAlignments(result.parts, result.faceRefine)
    expect(overlays.every((item) => item.leftColumn >= 1 && item.topRow >= 1)).toBe(true)
    expect(overlays.some((item) => item.pieceId === 'FACE')).toBe(true)
    const order = orderAssemblyPieces(partsToGuidePieces(result.parts, result.faceRefine)).map((piece) => piece.id)
    const layers = result.parts.filter((part) => part.type === 'layer-plate').map((part) => part.id)
    const support = result.parts.find((part) => part.type === 'bottom-support')
    expect(order.indexOf(layers[0]!)).toBeLessThan(order.indexOf(layers[layers.length - 1]!))
    if (support) expect(order.indexOf(support.id)).toBeGreaterThan(order.indexOf(layers[layers.length - 1]!))
    expect(order.indexOf('FACE')).toBeGreaterThan(order.indexOf(result.faceRefine!.parentPartId))
  })

  it('does not emit a face plate when face refinement is off', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      params: { mode: 'A', faceRefine: false },
    })
    expect(result.faceRefine).toBeNull()
    expect(buildFaceRefinePlate({
      raster,
      mask: result.mask,
      frontCodes: result.observedFront,
      width: result.quality.gridWidth,
      height: result.quality.gridHeight,
      palette: result.palette,
      parentPartId: result.parts[0]!.id,
    })).not.toBeNull()
  })
})
