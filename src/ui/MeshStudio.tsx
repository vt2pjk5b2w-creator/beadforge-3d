import { useMemo, useState } from 'react'
import { renderFaceRefineBlueprint, renderPartBlueprint, renderPartsOverview } from '../render/blueprint.ts'
import { renderIronablePartDiagram } from '../render/ironableDiagram.ts'
import { assemblyGuideCaptions, orderAssemblyPieces, renderAssemblyStep, type GuidePiece } from '../render/assemblyGuide.ts'
import { collectIronableOverlayAlignments, collectMeshFaceOverlay, renderOverlayChart } from '../render/overlayChart.ts'
import {
  MESH_NO_FRONT_SLAB_ZH,
  MINI_MIDI_DRY_FIT_ZH,
  buildMeshFaceRefinePlate,
  faceOverlayGrid,
  projectMeshFrontGrid,
  selectMeshFaceParent,
} from '../manufacturing/faceRefine.ts'
import {
  choosePlatesPerPage,
  compactPdfPageCount,
  ironableToCompactPlate,
  packCompactPages,
  projectPartToCompactPlate,
  renderCompactPlatePage,
} from '../render/compactPlateLayout.ts'
import { exportCompactPlatesPdf } from '../export/compactPdf.ts'
import { MESH_BENCHMARKS } from '../mesh3d/benchmarks.ts'
import {
  BUILD_SIZE_MAX,
  BUILD_SIZE_MIN,
  BUILD_SIZE_PRESETS,
  DEFAULT_BUILD_BEADS,
  RECOMMENDED_ASSEMBLY,
  clampBuildBeads,
  presetIdForBeads,
} from '../mesh3d/buildPresets.ts'
import { importMeshFile } from '../mesh3d/importBrowser.ts'
import { inspectMesh } from '../mesh3d/inspect.ts'
import { normalizeMesh, type NormalizedMesh } from '../mesh3d/normalize.ts'
import { layersToParts } from '../mesh3d/parts.ts'
import { applyInterlockingTeethToModel } from '../mesh3d/interlockingTeeth.ts'
import { verifyPlanInsertion } from '../mesh3d/insertionVerifier.ts'
import { bomConserved, splitUnifiedToAssembly, type SplitAxis } from '../mesh3d/panelSplit.ts'
import { splitSolidSubParts, solidPlanConserved, type AxisChoice } from '../mesh3d/solidPartSplitter.ts'
import { DEFAULT_MESH_PARAMS, runMeshPipeline } from '../mesh3d/pipeline.ts'
import { meshBomCsv, meshReportText } from '../mesh3d/report.ts'
import type { FillMode, MeshModel, MeshPipelineParams, MeshPipelineResult, VerticalAxis } from '../mesh3d/types.ts'
import { importUnifiedVoxelJson, voxelizeMeshToUnified, type UnifiedVoxelModel } from '../mesh3d/unifiedVoxel.ts'
import { mapUnifiedToPalette, type ColorCapMode } from '../palettes/colorCap.ts'
import { MARD_221_PALETTE } from '../palettes/mard221.ts'
import { STUDIO_PALETTE } from '../palettes/studio.ts'
import type { Palette } from '../types/project.ts'
import { AssemblyViewport } from './AssemblyViewport.tsx'
import { InspectViewport } from './InspectViewport.tsx'
import { Preview3D } from './Preview3D.tsx'

function downloadText(text: string, filename: string, type: string) {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function MeshStudio({ lang, palette }: { lang: 'zh' | 'en'; palette: Palette }) {
  const [model, setModel] = useState<MeshModel | null>(null)
  const [normalized, setNormalized] = useState<NormalizedMesh | null>(null)
  const [params, setParams] = useState<MeshPipelineParams>(DEFAULT_MESH_PARAMS)
  const [result, setResult] = useState<MeshPipelineResult | null>(null)
  const [p0Resolution, setP0Resolution] = useState(DEFAULT_BUILD_BEADS)
  const [unified, setUnified] = useState<UnifiedVoxelModel | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [explode, setExplode] = useState(0)
  const [selected, setSelected] = useState(0)
  const [activePaletteId, setActivePaletteId] = useState(MARD_221_PALETTE.id)
  const [faceRefineOn, setFaceRefineOn] = useState(false)
  const [guideStep, setGuideStep] = useState(0)
  const [overlayIndex, setOverlayIndex] = useState(0)
  const [colorCap, setColorCap] = useState<ColorCapMode>('full')
  const [splitAxis, setSplitAxis] = useState<SplitAxis>('y')
  const [assemblyMode, setAssemblyMode] = useState<'layers' | 'solid' | 'hollow'>('layers')
  const [solidAxis, setSolidAxis] = useState<AxisChoice>('auto')
  const [allowHollow, setAllowHollow] = useState(false)
  const [jointMode, setJointMode] = useState<'rods' | 'teeth'>('rods')
  const [toothWidth, setToothWidth] = useState<1 | 2>(2)
  const [assemblyExplode, setAssemblyExplode] = useState(0)
  const [selectedIronable, setSelectedIronable] = useState('')
  const [compactPage, setCompactPage] = useState(0)
  const health = useMemo(() => (model ? inspectMesh(model) : null), [model])
  const parts = useMemo(() => (result ? layersToParts(result.layers, result.params.verticalAxis) : []), [result])
  const activePalette = activePaletteId === MARD_221_PALETTE.id ? MARD_221_PALETTE : activePaletteId === STUDIO_PALETTE.id ? STUDIO_PALETTE : palette
  const mappedUnified = useMemo(
    () => (unified ? mapUnifiedToPalette(unified, activePalette, colorCap) : null),
    [unified, activePalette, colorCap],
  )
  const usesSolidSplit = assemblyMode === 'solid' || (assemblyMode === 'hollow' && allowHollow)
  const solidSplit = useMemo(
    () => (mappedUnified && usesSolidSplit ? splitSolidSubParts(mappedUnified, { hollow: allowHollow || assemblyMode === 'hollow', axis: solidAxis }) : null),
    [mappedUnified, usesSolidSplit, allowHollow, assemblyMode, solidAxis],
  )
  const assemblyModel = solidSplit?.model ?? mappedUnified
  const assembly = useMemo(() => {
    if (!mappedUnified) return null
    if (usesSolidSplit) return solidSplit?.plan ?? null
    const split = splitUnifiedToAssembly(mappedUnified, splitAxis)
    const teeth = assemblyMode === 'hollow' || jointMode === 'teeth'
    return teeth ? applyInterlockingTeethToModel(mappedUnified, split, toothWidth).plan : split
  }, [mappedUnified, usesSolidSplit, solidSplit, splitAxis, jointMode, toothWidth, assemblyMode])
  const insertion = useMemo(
    () => (assemblyModel && assembly ? verifyPlanInsertion(assembly, assemblyModel.metadata.dimensions) : null),
    [assemblyModel, assembly],
  )
  const selectedPart = assembly?.parts.find((part) => part.id === selectedIronable) ?? assembly?.parts[0] ?? null
  const usedColorCount = mappedUnified
    ? new Set(mappedUnified.voxels.filter((voxel) => voxel.occupied && voxel.colorId).map((voxel) => voxel.colorId)).size
    : 0

  const loadModel = (next: MeshModel) => {
    setModel(next)
    setNormalized(normalizeMesh(next))
    setResult(null)
    setUnified(null)
    setSelectedIronable('')
    setError('')
  }

  const generate = () => {
    if (!model) return
    setBusy(true)
    setError('')
    try {
      const next = runMeshPipeline(model, params, activePalette)
      setResult(next)
      setSelected(0)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const overviewUrl = useMemo(() => (parts.length ? renderPartsOverview(parts, activePalette, lang).toDataURL('image/png') : ''), [parts, activePalette, lang])
  const blueprintUrl = useMemo(() => {
    const part = parts[selected]
    return part ? renderPartBlueprint(part, activePalette, { lang }).toDataURL('image/png') : ''
  }, [parts, selected, activePalette, lang])
  const ironableDiagramUrl = useMemo(() => {
    if (!selectedPart) return ''
    return renderIronablePartDiagram(selectedPart, activePalette, lang).toDataURL('image/png')
  }, [selectedPart, activePalette, lang])
  const compactPlates = useMemo(() => (assembly ? assembly.parts.map(ironableToCompactPlate) : []), [assembly])
  const platesPerPage = choosePlatesPerPage(compactPlates)
  const compactPages = useMemo(() => packCompactPages(compactPlates, platesPerPage), [compactPlates, platesPerPage])
  const compactPreviewUrl = useMemo(() => {
    const page = compactPages[Math.min(compactPage, Math.max(0, compactPages.length - 1))]
    if (!page?.length) return ''
    return renderCompactPlatePage(page, activePalette, lang, {
      pageIndex: Math.min(compactPage, compactPages.length - 1),
      pageCount: compactPages.length,
      platesPerPage,
    }).toDataURL('image/png')
  }, [compactPages, compactPage, activePalette, lang, platesPerPage])
  const layerCompactPlates = useMemo(() => parts.map((part) => projectPartToCompactPlate(part, lang)), [parts, lang])
  const layerPlatesPerPage = choosePlatesPerPage(layerCompactPlates)
  const layerCompactPages = useMemo(() => packCompactPages(layerCompactPlates, layerPlatesPerPage), [layerCompactPlates, layerPlatesPerPage])
  const meshFront = useMemo(() => (mappedUnified ? projectMeshFrontGrid(mappedUnified) : null), [mappedUnified])
  const meshFaceDraft = useMemo(() => {
    if (!faceRefineOn || !meshFront) return null
    return buildMeshFaceRefinePlate(meshFront.grid, '', 0, 0)
  }, [faceRefineOn, meshFront])
  const meshFaceParent = useMemo(() => {
    if (!meshFaceDraft || !assembly || !mappedUnified) return null
    return selectMeshFaceParent(assembly.parts, meshFaceDraft.region, mappedUnified.metadata.dimensions[1])
  }, [meshFaceDraft, assembly, mappedUnified])
  const meshFace = useMemo(() => {
    if (!meshFaceDraft) return null
    return { ...meshFaceDraft, parentPartId: meshFaceParent?.part.id ?? '' }
  }, [meshFaceDraft, meshFaceParent])
  const meshFaceUrl = useMemo(
    () => (meshFace ? renderFaceRefineBlueprint(meshFace, activePalette, lang).toDataURL('image/png') : ''),
    [meshFace, activePalette, lang],
  )
  const meshOverlays = useMemo(() => {
    if (!assembly) return []
    const charts = collectIronableOverlayAlignments(assembly.parts)
    if (meshFace && meshFaceParent) {
      const faceChart = collectMeshFaceOverlay(meshFace, meshFaceParent.underlay)
      if (faceChart) charts.push(faceChart)
    }
    return charts
  }, [assembly, meshFace, meshFaceParent])
  const meshOverlayUrl = useMemo(() => {
    if (!assembly || !meshOverlays.length) return ''
    const alignment = meshOverlays[Math.min(overlayIndex, meshOverlays.length - 1)]!
    const underlayPart = assembly.parts.find((part) => part.id === alignment.underlayId)
    const piece = assembly.parts.find((part) => part.id === alignment.pieceId)
    const underlayGrid =
      meshFaceParent && alignment.underlayId === meshFaceParent.part.id ? meshFaceParent.underlay.grid : underlayPart?.grid
    const pieceGrid = piece?.grid ?? (meshFace ? faceOverlayGrid(meshFace) : null)
    if (!underlayGrid || !pieceGrid) return ''
    return renderOverlayChart(alignment, underlayGrid, pieceGrid, activePalette, lang).toDataURL('image/png')
  }, [assembly, meshOverlays, overlayIndex, meshFace, meshFaceParent, activePalette, lang])
  const meshGuidePieces = useMemo<GuidePiece[]>(() => {
    if (!assembly) return []
    const byId = new Map(assembly.parts.map((part) => [part.id, part]))
    const orderedIds = assembly.assemblyOrder.length ? assembly.assemblyOrder : assembly.parts.map((part) => part.id)
    const pieces: GuidePiece[] = orderedIds.flatMap((id, index) => {
      const part = byId.get(id)
      if (!part) return []
      return [{
        id: part.id,
        name: part.id,
        nameEn: part.id,
        width: part.width,
        height: part.height,
        grid: part.grid,
        originX: part.originU,
        originY: part.originV,
        z: part.layerIndex,
        method: 'stack' as const,
        dependsOn: index > 0 ? [orderedIds[index - 1]!] : [],
      }]
    })
    if (meshFace?.parentPartId && byId.has(meshFace.parentPartId)) {
      pieces.push({
        id: meshFace.id,
        name: '正面迷你豆脸部细化',
        nameEn: 'Mini-bead face refinement',
        width: meshFace.region.width,
        height: meshFace.region.height,
        grid: faceOverlayGrid(meshFace),
        originX: meshFace.region.x,
        originY: meshFace.region.y,
        z: pieces.length,
        method: 'glue',
        dependsOn: [meshFace.parentPartId],
      })
    }
    return orderAssemblyPieces(pieces)
  }, [assembly, meshFace])
  const meshGuideUrl = useMemo(() => {
    if (!meshGuidePieces.length) return ''
    return renderAssemblyStep(meshGuidePieces, Math.min(guideStep, meshGuidePieces.length - 1), activePalette, lang).toDataURL('image/png')
  }, [meshGuidePieces, guideStep, activePalette, lang])

  return (
    <div>
      <section className="panel">
        <h2>{lang === 'zh' ? '真 3D 模型导入' : 'True 3D model import'}</h2>
        <p className="hint">
          {lang === 'zh'
            ? '主模式：导入封闭网格后按统一立方体素切片。MARD 221 为 COMMUNITY_REFERENCE 社区参考色，不是官方 RGB。'
            : 'Main mode: import a closed mesh and slice it with uniform cubic voxels. MARD 221 is a COMMUNITY_REFERENCE table, not official RGB.'}
        </p>
        <div className="row">
          <label className="file">
            {lang === 'zh' ? '导入 GLB / STL / OBJ' : 'Import GLB / STL / OBJ'}
            <input
              data-testid="mesh-upload"
              type="file"
              accept=".glb,.obj,.stl,model/gltf-binary"
              onChange={async (event) => {
                const file = event.target.files?.[0]
                if (!file) return
                try {
                  loadModel(await importMeshFile(file))
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err))
                }
              }}
            />
          </label>
          <div className="samples">
            <span>{lang === 'zh' ? '基准测试模型' : 'Benchmark models'}</span>
            {MESH_BENCHMARKS.map((item) => (
              <button key={item.id} data-testid={`mesh-benchmark-${item.id}`} onClick={() => loadModel(item.build())}>
                {lang === 'zh' ? item.name : item.nameEn}
              </button>
            ))}
          </div>
          <label className="file">
            {lang === 'zh' ? '导入 voxel_model JSON' : 'Import voxel_model JSON'}
            <input
              data-testid="p0-voxel-json"
              type="file"
              accept=".json,application/json"
              onChange={async (event) => {
                const file = event.target.files?.[0]
                if (!file) return
                try {
                  setUnified(importUnifiedVoxelJson(JSON.parse(await file.text())))
                  setSelectedIronable('')
                  setError('')
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err))
                }
              }}
            />
          </label>
        </div>
        <div className="controls">
          <label>
            {lang === 'zh' ? '色板' : 'Palette'}
            <select
              data-testid="p4-palette"
              value={activePalette.id}
              onChange={(event) => setActivePaletteId(event.target.value)}
            >
              <option value={STUDIO_PALETTE.id}>{STUDIO_PALETTE.name} · ORIGINAL</option>
              <option value={MARD_221_PALETTE.id}>{MARD_221_PALETTE.name} · COMMUNITY_REFERENCE</option>
            </select>
          </label>
          <label>
            {lang === 'zh' ? '实用色数上限' : 'Practical color cap'}
            <select data-testid="p4-color-cap" value={colorCap} onChange={(event) => setColorCap(event.target.value as ColorCapMode)}>
              <option value="full">{lang === 'zh' ? '全色板' : 'Full palette'}</option>
              <option value="top37">Top-37</option>
              <option value="top25">Top-25</option>
            </select>
          </label>
          <label>
            {lang === 'zh' ? '尺寸预设' : 'Size preset'}
            <select
              data-testid="mesh-size-preset"
              value={presetIdForBeads(params.longestEdgeBeads)}
              onChange={(event) => {
                const preset = BUILD_SIZE_PRESETS.find((item) => item.id === event.target.value)
                if (preset) setParams({ ...params, longestEdgeBeads: preset.beads })
              }}
            >
              {BUILD_SIZE_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {lang === 'zh' ? preset.labelZh : preset.labelEn}
                </option>
              ))}
              {presetIdForBeads(params.longestEdgeBeads) === 'custom' && (
                <option value="custom">{lang === 'zh' ? '自定义' : 'Custom'}</option>
              )}
            </select>
          </label>
          <label>
            {lang === 'zh' ? '最长边豆数' : 'Longest-edge beads'}
            <input
              data-testid="mesh-resolution"
              type="number"
              min={16}
              max={BUILD_SIZE_MAX}
              value={params.longestEdgeBeads}
              onChange={(event) => setParams({ ...params, longestEdgeBeads: Number(event.target.value) })}
            />
          </label>
          <label>
            {lang === 'zh' ? '拼装竖直轴' : 'Assembly vertical axis'}
            <select
              data-testid="mesh-axis"
              value={params.verticalAxis}
              onChange={(event) => setParams({ ...params, verticalAxis: event.target.value as VerticalAxis })}
            >
              <option value="y">Y</option>
              <option value="z">Z</option>
              <option value="x">X</option>
            </select>
          </label>
          <label>
            {lang === 'zh' ? '2× 迷你豆脸部细化' : '2× mini-bead face refinement'}
            <input
              data-testid="mesh-face-refine"
              type="checkbox"
              checked={faceRefineOn}
              onChange={(event) => setFaceRefineOn(event.target.checked)}
            />
          </label>
          {faceRefineOn && (
            <p className="hint" data-testid="mesh-face-dry-fit">
              {MINI_MIDI_DRY_FIT_ZH}
            </p>
          )}
          <label>
            {lang === 'zh' ? '填充模式' : 'Fill mode'}
            <select value={params.fillMode} onChange={(event) => setParams({ ...params, fillMode: event.target.value as FillMode })}>
              <option value="solid">{lang === 'zh' ? '实体' : 'Solid'}</option>
              <option value="shell">{lang === 'zh' ? '表面壳层' : 'Surface shell'}</option>
            </select>
          </label>
          <label>
            <span>{lang === 'zh' ? '表面壳层模式（非封闭网格必须显式勾选）' : 'Surface shell for open meshes'}</span>
            <input
              data-testid="mesh-shell"
              type="checkbox"
              checked={params.allowShellForOpenMesh}
              onChange={(event) => setParams({ ...params, allowShellForOpenMesh: event.target.checked, fillMode: event.target.checked ? 'shell' : params.fillMode })}
            />
          </label>
        </div>
        {normalized && (
          <section className="panel" data-testid="p0-import-panel">
            <h2>{lang === 'zh' ? 'P0 网格检查' : 'P0 mesh inspection'}</h2>
            <p className="hint">
              {lang === 'zh'
                ? '导入网格已居中并立在地面上，可旋转、平移、缩放。体素几何是网格离散化，标记为 INFERRED。'
                : 'The imported mesh is centered and stood on the ground. Orbit, pan, and zoom to inspect. Voxel geometry is a mesh discretization and is labeled INFERRED.'}
            </p>
            <pre className="report" data-testid="p0-mesh-stats">
              {[
                `format=${normalized.stats.format}`,
                `vertices=${normalized.stats.vertexCount}`,
                `faces=${normalized.stats.faceCount}`,
                `bbox=${normalized.stats.boundingDimensions.x.toFixed(3)} x ${normalized.stats.boundingDimensions.y.toFixed(3)} x ${normalized.stats.boundingDimensions.z.toFixed(3)}`,
              ].join('\n')}
            </pre>
            <InspectViewport mesh={normalized.model} testId="p0-mesh-viewport" />
            <div className="controls">
              <label>
                {lang === 'zh' ? '尺寸预设' : 'Size preset'}
                <select
                  data-testid="p0-size-preset"
                  value={presetIdForBeads(p0Resolution)}
                  onChange={(event) => {
                    const preset = BUILD_SIZE_PRESETS.find((item) => item.id === event.target.value)
                    if (preset) setP0Resolution(preset.beads)
                  }}
                >
                  {BUILD_SIZE_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {lang === 'zh' ? preset.labelZh : preset.labelEn}
                    </option>
                  ))}
                  {presetIdForBeads(p0Resolution) === 'custom' && (
                    <option value="custom">{lang === 'zh' ? '自定义' : 'Custom'}</option>
                  )}
                </select>
              </label>
              <label>
                {lang === 'zh' ? `最长轴体素数 ${BUILD_SIZE_MIN}–${BUILD_SIZE_MAX}` : `Longest-axis voxels ${BUILD_SIZE_MIN}–${BUILD_SIZE_MAX}`}
                <input
                  data-testid="p0-resolution"
                  type="number"
                  min={BUILD_SIZE_MIN}
                  max={BUILD_SIZE_MAX}
                  value={p0Resolution}
                  onChange={(event) => setP0Resolution(clampBuildBeads(Number(event.target.value)))}
                />
              </label>
              <button
                className="primary"
                data-testid="p0-voxelize"
                onClick={() => {
                  if (!model) return
                  try {
                    setUnified(voxelizeMeshToUnified(model, p0Resolution, activePalette))
                    setSelectedIronable('')
                    setError('')
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err))
                  }
                }}
              >
                {lang === 'zh' ? '生成统一体素' : 'Build unified voxels'}
              </button>
            </div>
          </section>
        )}
        {unified && (
          <section className="panel" data-testid="p0-voxel-panel">
            <h2>{lang === 'zh' ? 'P0 体素预览' : 'P0 voxel preview'}</h2>
            <pre className="report" data-testid="p0-voxel-stats">
              {[
                `sourceType=${unified.metadata.sourceType}`,
                `dimensions=${unified.metadata.dimensions.join(' x ')}`,
                `voxelCount=${unified.metadata.voxelCount}`,
                `pitch=${unified.metadata.pitch.toFixed(5)}`,
                `geometryStatus=${unified.metadata.geometryStatus}`,
                `observedColors=${unified.voxels.filter((voxel) => voxel.status === 'OBSERVED').length}`,
                `inferredColors=${unified.voxels.filter((voxel) => voxel.status === 'INFERRED').length}`,
              ].join('\n')}
            </pre>
            <InspectViewport voxels={unified} testId="p0-voxel-viewport" />
          </section>
        )}
        {mappedUnified && assembly && (
          <section className="panel" data-testid="p6-assembly-panel">
            <h2>{lang === 'zh' ? 'P6 / P7 可熨烫分件与爆炸装配' : 'P6 / P7 ironable parts and exploded assembly'}</h2>
            <p className="hint">
              {lang === 'zh'
                ? `色板 ${activePalette.name} · ${activePalette.provenance ?? activePalette.verification} · 使用色数 ${usedColorCount}。圆形/有机造型默认 ${RECOMMENDED_ASSEMBLY.labelZh}。几何与未观察颜色保持 INFERRED。连接杆按 2.6mm 豆 / 2mm 杆估算，实物配合未验证。`
                : `Palette ${activePalette.name} · ${activePalette.provenance ?? activePalette.verification} · colors used ${usedColorCount}. Round figures default to ${RECOMMENDED_ASSEMBLY.labelEn}. Geometry and unobserved colors stay INFERRED. Rods use a 2.6 mm bead / 2 mm rod estimate. Physical fit is unverified.`}
            </p>
            <div className="controls">
              <label>
                {lang === 'zh' ? '装配模式' : 'Assembly mode'}
                <select
                  data-testid="assembly-mode"
                  value={assemblyMode}
                  onChange={(event) => {
                    const next = event.target.value as 'layers' | 'solid' | 'hollow'
                    setAssemblyMode(next)
                    if (next === 'layers') {
                      setJointMode('rods')
                      setAllowHollow(false)
                    }
                    if (next === 'solid') setAllowHollow(false)
                    if (next === 'hollow') {
                      setJointMode('teeth')
                      setAllowHollow(true)
                    }
                    setCompactPage(0)
                  }}
                >
                  <option value="layers">{lang === 'zh' ? RECOMMENDED_ASSEMBLY.labelZh : RECOMMENDED_ASSEMBLY.labelEn}</option>
                  <option value="solid">{lang === 'zh' ? '实体分件' : 'Solid Sub-Parts'}</option>
                  <option value="hollow">{lang === 'zh' ? '掏空 / 互锁' : 'Hollow / Interlocking'}</option>
                </select>
              </label>
              {assemblyMode !== 'solid' ? (
              <label>
                {lang === 'zh' ? '切片主轴' : 'Primary split axis'}
                <select data-testid="p6-split-axis" value={splitAxis} onChange={(event) => setSplitAxis(event.target.value as SplitAxis)}>
                  <option value="y">{lang === 'zh' ? 'Y 自下而上' : 'Y bottom-to-top'}</option>
                  <option value="z">{lang === 'zh' ? 'Z 从前到后' : 'Z front-to-back'}</option>
                  <option value="x">X</option>
                </select>
              </label>
              ) : (
              <label>
                {lang === 'zh' ? '子零件切片轴' : 'Sub-part slice axis'}
                <select data-testid="solid-axis" value={solidAxis} onChange={(event) => setSolidAxis(event.target.value as AxisChoice)}>
                  <option value="auto">{lang === 'zh' ? '自动选择' : 'Auto'}</option>
                  <option value="y">Y</option>
                  <option value="z">Z</option>
                  <option value="x">X</option>
                </select>
              </label>
              )}
              {(assemblyMode === 'solid' || assemblyMode === 'hollow') && (
              <label>
                <span>{lang === 'zh' ? (assemblyMode === 'hollow' ? '掏空（互锁模式默认开启，可关闭）' : '允许掏空（默认关闭）') : assemblyMode === 'hollow' ? 'Hollow (on in interlocking mode, can be turned off)' : 'Allow hollowing (off by default)'}</span>
                <input data-testid="solid-hollow" type="checkbox" checked={allowHollow} onChange={(event) => setAllowHollow(event.target.checked)} />
              </label>
              )}
              {assemblyMode === 'hollow' && allowHollow && (
              <label>
                {lang === 'zh' ? '子零件切片轴' : 'Sub-part slice axis'}
                <select data-testid="solid-axis" value={solidAxis} onChange={(event) => setSolidAxis(event.target.value as AxisChoice)}>
                  <option value="auto">{lang === 'zh' ? '自动选择' : 'Auto'}</option>
                  <option value="y">Y</option>
                  <option value="z">Z</option>
                  <option value="x">X</option>
                </select>
              </label>
              )}
              {assemblyMode === 'layers' && (
              <label>
                {lang === 'zh' ? '连接方式' : 'Joint mode'}
                <select data-testid="joint-mode" value={jointMode} onChange={(event) => setJointMode(event.target.value as 'rods' | 'teeth')}>
                  <option value="rods">{lang === 'zh' ? '2 mm 定位杆' : '2 mm alignment rods'}</option>
                  <option value="teeth">{lang === 'zh' ? '无胶互锁齿' : 'Glue-free interlocking teeth'}</option>
                </select>
              </label>
              )}
              {(assemblyMode === 'hollow' || (assemblyMode === 'layers' && jointMode === 'teeth')) && !(assemblyMode === 'hollow' && allowHollow) && (
                <label>
                  {lang === 'zh' ? '齿宽' : 'Tooth width'}
                  <select data-testid="tooth-width" value={toothWidth} onChange={(event) => setToothWidth(Number(event.target.value) === 1 ? 1 : 2)}>
                    <option value={1}>{lang === 'zh' ? '1 豆' : '1 bead'}</option>
                    <option value={2}>{lang === 'zh' ? '2 豆' : '2 beads'}</option>
                  </select>
                </label>
              )}
              <label>
                {lang === 'zh' ? '爆炸距离' : 'Explosion distance'} {Math.round(assemblyExplode * 100)}%
                <input
                  data-testid="p7-explode"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={assemblyExplode}
                  onChange={(event) => setAssemblyExplode(Number(event.target.value))}
                />
              </label>
            </div>
            <pre className="report" data-testid="p6-assembly-stats">
              {[
                `mode=${assembly.mode ?? 'layers'}`,
                `axis=${assembly.axis}`,
                `parts=${assembly.bom.partsCount}`,
                `beads=${assembly.bom.totalBeads}`,
                `rods=${assembly.bom.rodCount}`,
                `jointMode=${usesSolidSplit ? 'pins' : assemblyMode === 'hollow' ? 'teeth' : jointMode}`,
                `hollow=${assembly.hollow ?? false}`,
                `subParts=${assembly.subParts?.map((part) => `${part.id}:${part.axis}:${part.beadCount}`).join(',') ?? 'none'}`,
                `connectors=${assembly.connectors?.length ? assembly.connectors.map((connector) => `${connector.id}:${connector.partA}-${connector.partB}:pins=${connector.pins.length}`).join(',') : 'none'}`,
                `order=${assembly.assemblyOrder.join(',')}`,
                `conserved=${assembly.mode === 'solid' && assemblyModel ? solidPlanConserved(assemblyModel, assembly) : bomConserved(mappedUnified, assembly)}`,
                `geometryStatus=${assembly.geometryStatus}`,
                `physicalFitVerified=${assembly.physicalFitVerified}`,
                insertion ? insertion.summary : 'insertion=pending',
                ...assembly.rods.map((rod) => `${rod.id} uv=(${rod.u},${rod.v}) span=[${rod.layerStart}..${rod.layerEnd}] ${rod.spanBeads} beads / ${rod.spanMm} mm`),
              ].join('\n')}
            </pre>
            <AssemblyViewport
              model={assemblyModel ?? mappedUnified}
              plan={assembly}
              palette={activePalette}
              explode={assemblyExplode}
              selectedPartId={selectedPart?.id}
              onSelectPart={setSelectedIronable}
              testId="p7-assembly-viewport"
            />
            <div className="chips">
              {assembly.parts.map((part) => (
                <button
                  key={part.id}
                  className={selectedPart?.id === part.id ? 'primary' : ''}
                  data-testid={`p6-part-${part.id}`}
                  onClick={() => setSelectedIronable(part.id)}
                >
                  {part.id}
                </button>
              ))}
            </div>
            {selectedPart && (
              <>
                <img className="sheet" data-testid="p6-part-diagram" src={ironableDiagramUrl} alt={`${selectedPart.id} bead diagram`} />
                <pre className="report" data-testid="p6-part-bom">
                  {[
                    `${selectedPart.id} beads=${selectedPart.beadCount} holes=${selectedPart.holes.map((hole) => `${hole.rodId}@(${hole.x},${hole.y})`).join(',') || 'none'} pins=${(selectedPart.pins ?? []).map((pin) => `${pin.id}@(${pin.x},${pin.y})`).join(',') || 'none'}`,
                    `geometry=${selectedPart.geometryStatus} color=${selectedPart.colorStatus}`,
                    ...Object.entries(selectedPart.colorCounts)
                      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                      .map(([code, count]) => `${code}=${count}`),
                  ].join('\n')}
                </pre>
              </>
            )}
            <pre className="report" data-testid="p6-bom">
              {[
                `totalBeads=${assembly.bom.totalBeads}`,
                `partsCount=${assembly.bom.partsCount}`,
                `rodCount=${assembly.bom.rodCount}`,
                ...assembly.bom.rods.map((rod) => `${rod.id} length=${rod.lengthBeads} beads / ${rod.lengthMm} mm`),
                ...Object.entries(assembly.bom.colors)
                  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                  .map(([code, count]) => `${code}=${count}`),
                ...(lang === 'zh' ? assembly.notes : assembly.notesEn),
              ].join('\n')}
            </pre>
            {meshFaceUrl && <img className="sheet" data-testid="mesh-face-refine-sheet" src={meshFaceUrl} alt="mini-bead face refinement" />}
            {faceRefineOn && meshFace && !meshFace.parentPartId && (
              <p className="hint" data-testid="mesh-face-align-warning">
                {MESH_NO_FRONT_SLAB_ZH}
              </p>
            )}
            {meshOverlayUrl && (
              <>
                <div className="chips">
                  {meshOverlays.map((chart, index) => (
                    <button
                      key={`${chart.pieceId}-${chart.underlayId}`}
                      className={overlayIndex === index ? 'primary' : ''}
                      data-testid={`mesh-overlay-chip-${chart.pieceId}`}
                      onClick={() => setOverlayIndex(index)}
                    >
                      {chart.pieceId} → {chart.underlayId} ({chart.leftColumn},{chart.topRow})
                    </button>
                  ))}
                </div>
                <img className="sheet" data-testid="mesh-overlay-chart" src={meshOverlayUrl} alt="overlay alignment chart" />
              </>
            )}
            {meshGuideUrl && (
              <>
                <img className="sheet" data-testid="mesh-assembly-guide" src={meshGuideUrl} alt="piece-by-piece assembly step" />
                <div className="row">
                  <button data-testid="mesh-guide-prev" disabled={guideStep <= 0} onClick={() => setGuideStep((step) => Math.max(0, step - 1))}>
                    {lang === 'zh' ? '上一步' : 'Previous step'}
                  </button>
                  <span data-testid="mesh-guide-step-label">
                    {Math.min(guideStep, Math.max(0, meshGuidePieces.length - 1)) + 1}/{Math.max(1, meshGuidePieces.length)}
                  </span>
                  <button
                    data-testid="mesh-guide-next"
                    disabled={guideStep >= meshGuidePieces.length - 1}
                    onClick={() => setGuideStep((step) => Math.min(meshGuidePieces.length - 1, step + 1))}
                  >
                    {lang === 'zh' ? '下一步' : 'Next step'}
                  </button>
                </div>
                <ol className="steps">
                  {assemblyGuideCaptions(meshGuidePieces, lang).map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </>
            )}
            {insertion && (
              <pre className={`report ${insertion.passed ? 'ok' : 'bad'}`} data-testid="insertion-summary">
                {[
                  insertion.summary,
                  ...insertion.steps.map((step) => `${step.id} ${step.ok ? 'ok' : 'blocked'} axis=${step.axis ?? (step.base ? 'base' : 'none')}`),
                ].join('\n')}
              </pre>
            )}
            <section className="panel" data-testid="compact-layout-panel">
              <h2>{lang === 'zh' ? '紧凑多板图纸' : 'Compact multi-plate layout'}</h2>
              <p className="hint">
                {lang === 'zh'
                  ? `每页 ${platesPerPage} 块小平板，共 ${compactPages.length} 页图纸。含封面和清单后约 ${compactPdfPageCount(compactPlates.length, platesPerPage)} 页。`
                  : `${platesPerPage} small plates per page across ${compactPages.length} sheet pages. Cover and BOM bring the packet to about ${compactPdfPageCount(compactPlates.length, platesPerPage)} pages.`}
              </p>
              {compactPreviewUrl && (
                <img className="sheet" data-testid="compact-plate-preview" src={compactPreviewUrl} alt="compact multi-plate page" />
              )}
              <div className="row">
                <button
                  data-testid="compact-page-prev"
                  disabled={compactPage <= 0}
                  onClick={() => setCompactPage((page) => Math.max(0, page - 1))}
                >
                  {lang === 'zh' ? '上一页' : 'Previous page'}
                </button>
                <span data-testid="compact-page-label">
                  {Math.min(compactPage, Math.max(0, compactPages.length - 1)) + 1}/{Math.max(1, compactPages.length)}
                </span>
                <button
                  data-testid="compact-page-next"
                  disabled={compactPage >= compactPages.length - 1}
                  onClick={() => setCompactPage((page) => Math.min(compactPages.length - 1, page + 1))}
                >
                  {lang === 'zh' ? '下一页' : 'Next page'}
                </button>
                <button
                  data-testid="compact-export-pdf"
                  onClick={() =>
                    exportCompactPlatesPdf({
                      plates: compactPlates,
                      palette: activePalette,
                      lang,
                      title: lang === 'zh' ? 'BeadForge 紧凑施工图' : 'BeadForge compact build sheets',
                      filename: 'beadforge-compact-plates.pdf',
                      extraPages: meshFace
                        ? [{ title: lang === 'zh' ? '迷你豆脸部细化' : 'Mini-bead face refinement', canvas: renderFaceRefineBlueprint(meshFace, activePalette, lang) }]
                        : undefined,
                      bomLines: [
                        `parts=${assembly.bom.partsCount}`,
                        `beads=${assembly.bom.totalBeads}`,
                        `rods=${assembly.bom.rodCount}`,
                        ...(faceRefineOn ? [MINI_MIDI_DRY_FIT_ZH] : []),
                        ...Object.entries(assembly.bom.colors)
                          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                          .map(([code, count]) => `${code}=${count}`),
                      ],
                    })
                  }
                >
                  {lang === 'zh' ? '导出紧凑 PDF' : 'Export compact PDF'}
                </button>
              </div>
            </section>
            <button
              data-testid="p6-export-manifest"
              onClick={() =>
                downloadText(
                  JSON.stringify(
                    {
                      mode: assembly.mode ?? 'layers',
                      axis: assembly.axis,
                      jointMode: usesSolidSplit ? 'pins' : assemblyMode === 'hollow' ? 'teeth' : jointMode,
                      toothWidth: assemblyMode === 'hollow' || jointMode === 'teeth' ? toothWidth : null,
                      subParts: assembly.subParts ?? [],
                      connectors: assembly.connectors ?? [],
                      hollow: assembly.hollow ?? false,
                      assemblyOrder: assembly.assemblyOrder,
                      bom: assembly.bom,
                      insertion,
                      parts: assembly.parts.map((part) => ({
                        id: part.id,
                        beadCount: part.beadCount,
                        cells: part.cells,
                      })),
                    },
                    null,
                    2,
                  ),
                  'beadforge-assembly-manifest.json',
                  'application/json',
                )
              }
            >
              {lang === 'zh' ? '导出装配清单' : 'Export assembly manifest'}
            </button>
          </section>
        )}
        {health && (
          <pre className="report" data-testid="mesh-health">
            {[
              `closed=${health.closed} watertight=${health.watertight}`,
              `boundaryEdges=${health.boundaryEdges} nonManifoldEdges=${health.nonManifoldEdges}`,
              `inconsistentNormalEdges=${health.inconsistentNormalEdges} selfIntersectionPairs=${health.selfIntersectionPairs}`,
              `bbox=${health.bbox.size.x.toFixed(3)} x ${health.bbox.size.y.toFixed(3)} x ${health.bbox.size.z.toFixed(3)}`,
              ...(lang === 'zh' ? health.notes : health.notesEn),
            ].join('\n')}
          </pre>
        )}
        <button className="primary" data-testid="mesh-generate" onClick={generate} disabled={!model || busy}>
          {busy ? (lang === 'zh' ? '正在本地计算…' : 'Computing locally…') : lang === 'zh' ? '体素化并切片' : 'Voxelize and slice'}
        </button>
        {error && <p className="error" data-testid="mesh-error">{error}</p>}
      </section>

      {result && (
        <>
          <section className="status">
            <span className={result.reassembly.passed ? 'ok' : 'bad'} data-testid="mesh-report-a">
              {lang === 'zh' ? '报告 A 数字回拼' : 'Report A reassembly'} · missing={result.reassembly.missing.length} extra={result.reassembly.extra.length} duplicate={result.reassembly.duplicate.length} colorMismatch={result.reassembly.colorMismatch.length} bomMismatch={result.reassembly.bomMismatch}
            </span>
            <span className={result.manufacturability.passed ? 'ok' : 'bad'} data-testid="mesh-report-b">
              {lang === 'zh' ? '报告 B 物理可制造性' : 'Report B manufacturability'} · issues={result.manufacturability.issues.length}
            </span>
            <span className="pending">{lang === 'zh' ? '实物验证待完成' : 'Physical verification pending'}</span>
          </section>
          <section className="panel">
            <h2>{lang === 'zh' ? '3D 拼装预览与爆炸视图' : '3D assembly and explode view'}</h2>
            <Preview3D parts={parts} palette={activePalette} explode={explode} hidden={{}} />
            <label>
              {lang === 'zh' ? '逐层间距' : 'Layer spacing'} {explode.toFixed(2)}
              <input data-testid="mesh-explode" type="range" min={0} max={1} step={0.01} value={explode} onChange={(event) => setExplode(Number(event.target.value))} />
            </label>
          </section>
          <section className="panel">
            <h2>{lang === 'zh' ? '逐层带色号图纸' : 'Per-layer color blueprints'}</h2>
            <img className="sheet" data-testid="mesh-overview" src={overviewUrl} alt="layer overview" />
            <div className="chips">
              {parts.map((part, index) => (
                <button key={part.id} className={selected === index ? 'primary' : ''} data-testid={`mesh-layer-${part.id}`} onClick={() => setSelected(index)}>
                  {part.id} {lang === 'zh' ? part.name : part.nameEn}
                </button>
              ))}
            </div>
            <img className="sheet" data-testid="mesh-blueprint" src={blueprintUrl} alt="layer blueprint" />
          </section>
          <section className="panel">
            <h2>{lang === 'zh' ? '双轨校验报告' : 'Dual validation reports'}</h2>
            <pre className="report" data-testid="mesh-report">
              {meshReportText(result, lang)}
            </pre>
            <div className="row">
              <button
                data-testid="mesh-export-png"
                onClick={() => {
                  for (const part of parts) {
                    const url = renderPartBlueprint(part, activePalette, { lang }).toDataURL('image/png')
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `${part.id}.png`
                    a.click()
                  }
                }}
              >
                {lang === 'zh' ? '导出逐层 PNG' : 'Export layer PNGs'}
              </button>
              <button
                data-testid="mesh-export-pdf"
                onClick={() =>
                  exportCompactPlatesPdf({
                    plates: layerCompactPlates,
                    palette: activePalette,
                    lang,
                    title: lang === 'zh' ? 'BeadForge 逐层紧凑图纸' : 'BeadForge compact layer sheets',
                    filename: 'beadforge-3d-layers.pdf',
                    extraPages: meshFace
                      ? [{ title: lang === 'zh' ? '迷你豆脸部细化' : 'Mini-bead face refinement', canvas: renderFaceRefineBlueprint(meshFace, activePalette, lang) }]
                      : undefined,
                    bomLines: [
                      `layers=${parts.length}`,
                      `pages=${layerCompactPages.length}`,
                      `platesPerPage=${layerPlatesPerPage}`,
                      ...(faceRefineOn ? [MINI_MIDI_DRY_FIT_ZH] : []),
                    ],
                  })
                }
              >
                PDF
              </button>
              <button data-testid="mesh-export-csv" onClick={() => downloadText(meshBomCsv(result), 'beadforge-3d-mesh-bom.csv', 'text/csv')}>
                BOM CSV
              </button>
              <button
                data-testid="mesh-export-json"
                onClick={() => downloadText(JSON.stringify({ bodyVoxels: result.bodyVoxels, layers: result.layers, reassembly: result.reassembly, manufacturability: result.manufacturability }, null, 2), 'beadforge-3d-mesh.json', 'application/json')}
              >
                JSON
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
