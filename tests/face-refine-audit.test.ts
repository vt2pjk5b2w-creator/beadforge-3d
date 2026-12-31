import { describe, expect, it } from 'vitest'
import { extractForegroundMask } from '../src/image/mask.ts'
import { sampleChibiFigurine } from '../src/inference/samples.ts'
import {
  MESH_NO_FRONT_SLAB_ZH,
  MINI_MIDI_DRY_FIT_ZH,
  PHOTO_HEIGHT_FACE_ALIGN_ZH,
  buildMeshFaceRefinePlate,
  projectMeshFrontGrid,
  selectMeshFaceParent,
  selectPhotoFaceParent,
} from '../src/manufacturing/faceRefine.ts'
import { runPipeline } from '../src/manufacturing/pipeline.ts'
import { benchmarkColoredCube } from '../src/mesh3d/benchmarks.ts'
import { splitUnifiedToAssembly } from '../src/mesh3d/panelSplit.ts'
import { voxelizeMeshToUnified } from '../src/mesh3d/unifiedVoxel.ts'
import { MARD_221_PALETTE } from '../src/palettes/mard221.ts'
import { orderAssemblyPieces, partsToGuidePieces } from '../src/render/assemblyGuide.ts'
import { collectMeshFaceOverlay, collectOverlayAlignments } from '../src/render/overlayChart.ts'

function photoResult(stackAxis: 'depth' | 'height') {
  const raster = sampleChibiFigurine()
  return runPipeline({
    raster,
    mask: extractForegroundMask(raster),
    palette: MARD_221_PALETTE,
    params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis, faceRefine: true },
  })
}

describe('face-refine parent alignment and dry-fit warning', () => {
  it('keeps the Chinese 2.6 mm versus 5 mm dry-fit reminder', () => {
    expect(MINI_MIDI_DRY_FIT_ZH).toContain('2.6mm')
    expect(MINI_MIDI_DRY_FIT_ZH).toContain('5.2mm')
    expect(MINI_MIDI_DRY_FIT_ZH).toContain('5.0mm')
    expect(MINI_MIDI_DRY_FIT_ZH).toContain('4%')
    expect(MINI_MIDI_DRY_FIT_ZH).toContain('3.8mm')
    expect(MINI_MIDI_DRY_FIT_ZH).toContain('干排试装')
  })

  it('attaches photo face refine to a front plate that contains the face region', () => {
    const result = photoResult('depth')
    expect(result.faceRefine).not.toBeNull()
    const face = result.faceRefine!
    const parent = result.parts.find((part) => part.id === face.parentPartId)
    expect(parent).toBeTruthy()
    expect(parent!.orientation).toBe('front')
    expect(selectPhotoFaceParent(result.parts, face.region)?.id).toBe(face.parentPartId)
    const originX = parent!.originX ?? parent!.pose.x
    const originY = parent!.originY ?? parent!.pose.y
    expect(face.region.x).toBeGreaterThanOrEqual(originX)
    expect(face.region.y).toBeGreaterThanOrEqual(originY)
    expect(face.region.x + face.region.width).toBeLessThanOrEqual(originX + parent!.width)
    expect(face.region.y + face.region.height).toBeLessThanOrEqual(originY + parent!.height)
    expect(collectOverlayAlignments(result.parts, face).some((item) => item.pieceId === 'FACE' && item.underlayId === parent!.id)).toBe(true)
    expect(result.warnings).toContain(MINI_MIDI_DRY_FIT_ZH)
  })

  it('does not attach photo face refine to a thin horizontal top slice', () => {
    const result = photoResult('height')
    expect(result.faceRefine).not.toBeNull()
    const face = result.faceRefine!
    expect(result.parts.every((part) => part.orientation !== 'front' || part.type !== 'layer-plate')).toBe(true)
    expect(face.parentPartId).toBe('')
    expect(selectPhotoFaceParent(result.parts, face.region)).toBeNull()
    expect(result.warnings).toContain(PHOTO_HEIGHT_FACE_ALIGN_ZH)
    expect(result.warnings).toContain(MINI_MIDI_DRY_FIT_ZH)
    const topSlice = [...result.parts].reverse().find((part) => part.type === 'layer-plate')
    expect(topSlice?.orientation).toBe('top')
    expect(collectOverlayAlignments(result.parts, face).some((item) => item.pieceId === 'FACE')).toBe(false)
    const guide = partsToGuidePieces(result.parts, face)
    expect(guide.some((piece) => piece.id === 'FACE')).toBe(false)
    expect(orderAssemblyPieces(guide).some((piece) => piece.dependsOn.includes(topSlice!.id) && piece.id === 'FACE')).toBe(false)
  })

  it('does not attach mesh face refine to a missing FRONT part on bottom-to-top slices', () => {
    const unified = voxelizeMeshToUnified(benchmarkColoredCube(), 28, MARD_221_PALETTE)
    const front = projectMeshFrontGrid(unified)
    const assembly = splitUnifiedToAssembly(unified, 'y')
    const face = buildMeshFaceRefinePlate(front.grid, '')
    expect(face).not.toBeNull()
    expect(assembly.parts.some((part) => part.id === 'FRONT')).toBe(false)
    expect(assembly.parts.every((part) => part.axis === 'y')).toBe(true)
    expect(selectMeshFaceParent(assembly.parts, face!.region, unified.metadata.dimensions[1])).toBeNull()
    expect(MESH_NO_FRONT_SLAB_ZH).toContain('Z 从前到后')
    expect(face!.parentPartId).toBe('')
  })

  it('attaches mesh face refine to a real front-facing Z slab', () => {
    const unified = voxelizeMeshToUnified(benchmarkColoredCube(), 28, MARD_221_PALETTE)
    const front = projectMeshFrontGrid(unified)
    const assembly = splitUnifiedToAssembly(unified, 'z')
    const draft = buildMeshFaceRefinePlate(front.grid, '')
    expect(draft).not.toBeNull()
    const parent = selectMeshFaceParent(assembly.parts, draft!.region, unified.metadata.dimensions[1])
    expect(parent).not.toBeNull()
    expect(parent!.part.id).not.toBe('FRONT')
    expect(assembly.parts.some((part) => part.id === parent!.part.id)).toBe(true)
    expect(parent!.part.axis).toBe('z')
    expect(parent!.part.cells.every((cell) => cell.z === Math.max(...assembly.parts.flatMap((part) => part.cells.map((cell) => cell.z))))).toBe(true)
    const face = { ...draft!, parentPartId: parent!.part.id }
    const overlay = collectMeshFaceOverlay(face, parent!.underlay)
    if (face.region.width < parent!.underlay.width || face.region.height < parent!.underlay.height) {
      expect(overlay?.underlayId).toBe(parent!.part.id)
      expect(overlay?.leftColumn).toBe(face.region.x - parent!.underlay.originX + 1)
      expect(overlay?.topRow).toBe(face.region.y - parent!.underlay.originY + 1)
    }
  })
})
