import { useEffect, useMemo, useRef, useState } from 'react'
import { messages, type Lang } from './i18n/messages.ts'
import { SAMPLE_BUILDERS } from './inference/samples.ts'
import { fileToRaster, drawRaster, rasterToCanvas } from './image/browser.ts'
import { clampCrop, extractTrimmedRaster, suggestSubjectCrop } from './image/crop.ts'
import { cropMask, cropRaster } from './image/raster.ts'
import { extractForegroundMask, applyBrush, ensureForegroundMargin, maskBounds } from './image/mask.ts'
import { DEFAULT_PARAMS, runPipeline } from './manufacturing/pipeline.ts'
import { BUILD_SIZE_PRESETS, presetIdForBeads } from './mesh3d/buildPresets.ts'
import { STUDIO_PALETTE, IMPORT_ONLY_BRANDS } from './palettes/studio.ts'
import { MARD_221_PALETTE } from './palettes/mard221.ts'
import { importPaletteText } from './palettes/importPalette.ts'
import { Preview3D } from './ui/Preview3D.tsx'
import { MeshStudio } from './ui/MeshStudio.tsx'
import { AssemblyViewport } from './ui/AssemblyViewport.tsx'
import { runMultiViewPhoto, type MultiViewPhotoResult } from './inference/multiViewPipeline.ts'
import type { ColorCapMode } from './palettes/colorCap.ts'
import {
  MINI_MIDI_DRY_FIT_ZH,
  PHOTO_FACE_PARENT_MISSING_ZH,
  PHOTO_HEIGHT_FACE_ALIGN_ZH,
  faceOverlayGrid,
} from './manufacturing/faceRefine.ts'
import { renderFaceRefineBlueprint, renderPartBlueprint, renderPartsOverview } from './render/blueprint.ts'
import { assemblyGuideCaptions, partsToGuidePieces, renderAssemblyStep } from './render/assemblyGuide.ts'
import { collectOverlayAlignments, renderOverlayChart } from './render/overlayChart.ts'
import {
  choosePlatesPerPage,
  packCompactPages,
  projectPartToCompactPlate,
  renderCompactPlatePage,
} from './render/compactPlateLayout.ts'
import { renderFrontComparison } from './render/frontCheck.ts'
import { projectFrontColors } from './manufacturing/validation.ts'
import { connectionTable, renderExplodedAssembly } from './render/assembly.ts'
import {
  bomCsv,
  completenessText,
  downloadText,
  exportPdfPacket,
  exportPngPacket,
  finalizeExport,
  projectJson,
} from './export/files.ts'
import type { CropRect, InferenceParams, Palette, PipelineResult, Raster } from './types/project.ts'
import './index.css'

type Stage = 'idle' | 'trim' | 'frame' | 'mask' | 'result'
type Tab = 'overview' | 'blueprints' | 'assembly' | 'bom' | 'report'

export default function App() {
  const [lang, setLang] = useState<Lang>('zh')
  const t = messages[lang]
  const [workMode, setWorkMode] = useState<'mesh' | 'photo'>('mesh')
  const [stage, setStage] = useState<Stage>('idle')
  const [sideRaster, setSideRaster] = useState<Raster | null>(null)
  const [backRaster, setBackRaster] = useState<Raster | null>(null)
  const [multiView, setMultiView] = useState<MultiViewPhotoResult | null>(null)
  const [photoJointMode, setPhotoJointMode] = useState<'rods' | 'teeth'>('rods')
  const [trimmed, setTrimmed] = useState<Raster | null>(null)
  const [trimmedMask, setTrimmedMask] = useState<Uint8Array | null>(null)
  const [crop, setCrop] = useState<CropRect | null>(null)
  const [cropped, setCropped] = useState<Raster | null>(null)
  const [mask, setMask] = useState<Uint8Array | null>(null)
  const [brush, setBrush] = useState<'keep' | 'erase'>('erase')
  const [params, setParams] = useState<InferenceParams>(DEFAULT_PARAMS)
  const [palette, setPalette] = useState<Palette>(MARD_221_PALETTE)
  const [result, setResult] = useState<PipelineResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('overview')
  const [explode, setExplode] = useState(0)
  const [hidden, setHidden] = useState<Record<string, boolean>>({})
  const [selectedPart, setSelectedPart] = useState<string>('')
  const cropCanvas = useRef<HTMLCanvasElement>(null)
  const maskCanvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; crop: CropRect } | null>(null)

  const loadRaster = (raster: Raster) => {
    const extracted = extractTrimmedRaster(raster)
    setTrimmed(extracted.raster)
    setTrimmedMask(null)
    setCrop({ x: 0, y: 0, width: extracted.raster.width, height: extracted.raster.height })
    setCropped(null)
    setMask(null)
    setResult(null)
    setStage('trim')
    setError('')
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    if (!/image\/(png|jpeg|webp)/.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      setError(lang === 'zh' ? '仅支持 PNG / JPG / WebP' : 'PNG / JPG / WebP only')
      return
    }
    loadRaster(await fileToRaster(file))
  }

  useEffect(() => {
    if (stage !== 'trim' || !trimmed || !cropCanvas.current) return
    drawRaster(cropCanvas.current, trimmed)
  }, [stage, trimmed])

  useEffect(() => {
    if (stage !== 'frame' || !trimmed || !crop || !cropCanvas.current) return
    const canvas = cropCanvas.current
    drawRaster(canvas, trimmed)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'rgba(10,8,6,0.45)'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(rasterToCanvas(trimmed), crop.x, crop.y, crop.width, crop.height, crop.x, crop.y, crop.width, crop.height)
    ctx.strokeStyle = '#f0c14a'
    ctx.lineWidth = 2
    ctx.strokeRect(crop.x + 1, crop.y + 1, crop.width - 2, crop.height - 2)
  }, [stage, trimmed, crop])

  useEffect(() => {
    if (stage !== 'mask' || !cropped || !mask || !maskCanvas.current) return
    const canvas = maskCanvas.current
    canvas.width = cropped.width
    canvas.height = cropped.height
    const ctx = canvas.getContext('2d')!
    const img = ctx.createImageData(cropped.width, cropped.height)
    for (let i = 0; i < mask.length; i++) {
      const o = i * 4
      if (mask[i]) {
        img.data[o] = cropped.data[o]
        img.data[o + 1] = cropped.data[o + 1]
        img.data[o + 2] = cropped.data[o + 2]
        img.data[o + 3] = 255
      } else {
        img.data[o] = 40
        img.data[o + 1] = 36
        img.data[o + 2] = 32
        img.data[o + 3] = 255
      }
    }
    ctx.putImageData(img, 0, 0)
  }, [stage, cropped, mask])

  const confirmTrim = () => {
    if (!trimmed) return
    const previewMask = extractForegroundMask(trimmed)
    setTrimmedMask(previewMask)
    const bounds = maskBounds(previewMask, trimmed.width, trimmed.height)
    setCrop(suggestSubjectCrop(trimmed.width, trimmed.height, bounds))
    setStage('frame')
  }

  const confirmCrop = () => {
    if (!trimmed || !crop) return
    const next = cropRaster(trimmed, crop)
    const sourceMask = trimmedMask && trimmedMask.length === trimmed.width * trimmed.height ? trimmedMask : extractForegroundMask(trimmed)
    const rawMask = cropMask(sourceMask, trimmed.width, crop)
    const padded = ensureForegroundMargin(next, rawMask, Math.max(8, Math.round(Math.min(next.width, next.height) * 0.04)))
    setCropped(padded.raster)
    setMask(padded.mask)
    setStage('mask')
  }

  const paintMask = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!mask || !cropped || !maskCanvas.current) return
    const rect = maskCanvas.current.getBoundingClientRect()
    const x = Math.round(((e.clientX - rect.left) / rect.width) * cropped.width)
    const y = Math.round(((e.clientY - rect.top) / rect.height) * cropped.height)
    setMask(applyBrush(mask, cropped.width, cropped.height, x, y, 14, brush === 'keep' ? 1 : 0))
  }

  const extraViewCount = Number(Boolean(sideRaster)) + Number(Boolean(backRaster))

  const colorCapFromParams = (): ColorCapMode => {
    if (params.maxColors <= 25) return 'top25'
    if (params.maxColors <= 37) return 'top37'
    return 'full'
  }

  const generate = () => {
    if (!cropped || !mask) return
    setBusy(true)
    setError('')
    if (sideRaster || backRaster) {
      try {
        const next = runMultiViewPhoto({
          front: { raster: cropped, mask },
          side: sideRaster ? { raster: sideRaster } : undefined,
          back: backRaster ? { raster: backRaster } : undefined,
          gridWidth: params.gridWidth,
          palette: palette.id === MARD_221_PALETTE.id ? palette : MARD_221_PALETTE,
          colorCap: colorCapFromParams(),
          jointMode: photoJointMode,
        })
        if (!('carved' in next)) throw new Error('multi-view carving fell back unexpectedly')
        setMultiView(next)
        setResult(null)
        setStage('result')
        setTab('assembly')
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
      return
    }
    setMultiView(null)
    const payload = {
      raster: cropped,
      mask,
      params,
      palette,
      crop: { x: 0, y: 0, width: cropped.width, height: cropped.height },
    }
    const finish = (next: PipelineResult) => {
      setResult(next)
      setSelectedPart(next.parts[0]?.id ?? '')
      setGuideStep(0)
      setOverlayIndex(0)
      setStage('result')
      setTab('overview')
      setBusy(false)
    }
    try {
      const worker = new Worker(new URL('./workers/pipeline.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<{ ok: boolean; result?: PipelineResult; error?: string }>) => {
        worker.terminate()
        if (event.data.ok && event.data.result) finish(event.data.result)
        else {
          setError(event.data.error ?? 'Worker failed')
          setBusy(false)
        }
      }
      worker.onerror = () => {
        worker.terminate()
        try {
          finish(runPipeline(payload))
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
          setBusy(false)
        }
      }
      worker.postMessage(payload)
    } catch {
      try {
        finish(runPipeline(payload))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        setBusy(false)
      }
    }
  }

  const overviewUrl = useMemo(() => {
    if (!result) return ''
    return renderPartsOverview(result.parts, result.palette, lang).toDataURL('image/png')
  }, [result, lang])

  const explodedUrl = useMemo(() => {
    if (!result) return ''
    return renderExplodedAssembly(result.parts, result.palette, lang).toDataURL('image/png')
  }, [result, lang])

  const frontCheckUrl = useMemo(() => {
    if (!result) return ''
    const actual = projectFrontColors(result.parts, result.quality.gridWidth, result.quality.gridHeight)
    return renderFrontComparison(
      result.observedFront,
      actual,
      result.mask,
      result.quality.gridWidth,
      result.quality.gridHeight,
      result.palette,
      result.report.validation.frontGridMismatch.length,
      lang,
    ).toDataURL('image/png')
  }, [result, lang])

  const blueprintUrl = useMemo(() => {
    if (!result) return ''
    if (selectedPart === 'FACE' && result.faceRefine) {
      return renderFaceRefineBlueprint(result.faceRefine, result.palette, lang).toDataURL('image/png')
    }
    const part = result.parts.find((p) => p.id === selectedPart) ?? result.parts[0]
    if (!part) return ''
    return renderPartBlueprint(part, result.palette, { lang }).toDataURL('image/png')
  }, [result, selectedPart, lang])

  const overlayCharts = useMemo(() => (result ? collectOverlayAlignments(result.parts, result.faceRefine) : []), [result])
  const [overlayIndex, setOverlayIndex] = useState(0)
  const overlayUrl = useMemo(() => {
    if (!result || !overlayCharts.length) return ''
    const alignment = overlayCharts[Math.min(overlayIndex, overlayCharts.length - 1)]!
    const underlay = result.parts.find((part) => part.id === alignment.underlayId)
    const piece = result.parts.find((part) => part.id === alignment.pieceId)
    const pieceGrid = piece?.grid ?? (result.faceRefine ? faceOverlayGrid(result.faceRefine) : undefined)
    if (!underlay || !pieceGrid) return ''
    return renderOverlayChart(alignment, underlay.grid, pieceGrid, result.palette, lang).toDataURL('image/png')
  }, [result, overlayCharts, overlayIndex, lang])

  const guidePieces = useMemo(() => (result ? partsToGuidePieces(result.parts, result.faceRefine) : []), [result])
  const [guideStep, setGuideStep] = useState(0)
  const guideUrl = useMemo(() => {
    if (!result || !guidePieces.length) return ''
    return renderAssemblyStep(guidePieces, Math.min(guideStep, guidePieces.length - 1), result.palette, lang).toDataURL('image/png')
  }, [result, guidePieces, guideStep, lang])

  const compactBlueprintUrl = useMemo(() => {
    if (!result) return ''
    const plates = result.parts.map((part) => projectPartToCompactPlate(part, lang))
    const platesPerPage = choosePlatesPerPage(plates)
    const pages = packCompactPages(plates, platesPerPage)
    const page = pages[0]
    if (!page?.length) return ''
    return renderCompactPlatePage(page, result.palette, lang, {
      pageIndex: 0,
      pageCount: pages.length,
      platesPerPage,
    }).toDataURL('image/png')
  }, [result, lang])

  const exportAll = async (kind: 'png' | 'pdf' | 'json' | 'csv') => {
    if (!result) return
    let ids = result.parts.map((p) => p.id)
    if (kind === 'png') ids = await exportPngPacket(result, lang)
    if (kind === 'pdf') ids = await exportPdfPacket(result, lang, 'a4')
    if (kind === 'json') downloadText(projectJson(result), 'beadforge-3d-project.json', 'application/json')
    if (kind === 'csv') downloadText(bomCsv(result), 'beadforge-3d-bom.csv', 'text/csv')
    const done = finalizeExport(result, ids)
    setResult({ ...result, parts: done.parts, report: done.report })
  }

  return (
    <div className="app">
      <header className="top">
        <div>
          <p className="eyebrow">BeadForge 3D</p>
          <h1>{t.title}</h1>
          <p className="sub">{lang === 'zh' ? '真 3D 模型按层切片 · 单图估算为实验模式' : 'True 3D layer slicing · single-photo estimate is experimental'}</p>
        </div>
        <button className="ghost" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>
          {t.lang}
        </button>
      </header>

      <section className="panel">
        <div className="row">
          <button className={workMode === 'mesh' ? 'primary' : ''} data-testid="mode-mesh" onClick={() => setWorkMode('mesh')}>
            {lang === 'zh' ? '真 3D 模型主模式' : 'True 3D model mode'}
          </button>
          <button className={workMode === 'photo' ? 'primary' : ''} data-testid="mode-photo" onClick={() => setWorkMode('photo')}>
            {lang === 'zh' ? '实验性：单图估算模式' : 'Experimental: single-photo estimate'}
          </button>
        </div>
      </section>

      {workMode === 'mesh' && <MeshStudio lang={lang} palette={palette} />}

      {workMode === 'photo' && (
      <>
      <section className="disclaimer">
        <p>{lang === 'zh' ? '实验性：单图估算模式。单张 2D 照片不能 100% 还原真实立体拼豆手办。' : 'Experimental single-photo estimate. One 2D photo cannot fully recover a real 3D bead figurine.'}</p>
        <p>{lang === 'zh' ? '正面可见豆为观察（OBSERVED）。背面、侧面和厚度为估算（INFERRED）。后加支撑为工程件（ENGINEERED）。未确认结果保持未验证。' : 'Visible front beads are OBSERVED. Back, side, and thickness are estimated (INFERRED). Added supports are ENGINEERED. Unconfirmed results stay unverified.'}</p>
        <p>{t.disclaimer1}</p>
        <p>{t.disclaimer2}</p>
      </section>

      <section className="panel">
        <div className="row">
          <label className="file">
            {lang === 'zh' ? '正面照片（必填）' : 'Front photo (required)'}
            <input data-testid="upload" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          <label className="file">
            {lang === 'zh' ? '侧面照片（可选）' : 'Side photo (optional)'}
            <input
              data-testid="upload-side"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                try {
                  setSideRaster(await fileToRaster(file))
                  setError('')
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err))
                }
              }}
            />
          </label>
          <label className="file">
            {lang === 'zh' ? '背面照片（可选）' : 'Back photo (optional)'}
            <input
              data-testid="upload-back"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                try {
                  setBackRaster(await fileToRaster(file))
                  setError('')
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err))
                }
              }}
            />
          </label>
          <p className="hint" data-testid="view-slots">
            {lang === 'zh'
              ? `已选视图：正面${trimmed ? '已载入' : '未载入'} · 侧面${sideRaster ? '已载入' : '可选'} · 背面${backRaster ? '已载入' : '可选'}。仅正面时沿用单图深度路径。`
              : `Views: front ${trimmed ? 'loaded' : 'missing'} · side ${sideRaster ? 'loaded' : 'optional'} · back ${backRaster ? 'loaded' : 'optional'}. Front-only keeps the single-view depth path.`}
          </p>
          <div className="samples">
            <span>{t.samples}</span>
            {SAMPLE_BUILDERS.map((s) => (
              <button key={s.id} data-testid={`sample-${s.id}`} onClick={() => loadRaster(s.build())}>
                {lang === 'zh' ? s.name : s.nameEn}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      {stage === 'trim' && trimmed && (
        <section className="panel">
          <h2>{t.cropTitle}</h2>
          <p>{t.autoTrim}</p>
          <canvas ref={cropCanvas} className="workcanvas" data-testid="crop-canvas" />
          <div className="row">
            <button className="primary" data-testid="confirm-trim" onClick={confirmTrim}>
              {t.confirmCrop}
            </button>
          </div>
        </section>
      )}

      {stage === 'frame' && trimmed && crop && (
        <section className="panel">
          <h2>{t.frameTitle}</h2>
          <p>{t.frameHint}</p>
          <canvas
            ref={cropCanvas}
            className="workcanvas"
            data-testid="frame-canvas"
            onPointerDown={(e) => {
              drag.current = { x: e.clientX, y: e.clientY, crop }
            }}
            onPointerMove={(e) => {
              if (!drag.current || !trimmed) return
              const canvas = cropCanvas.current!
              const rect = canvas.getBoundingClientRect()
              const sx = canvas.width / rect.width
              const sy = canvas.height / rect.height
              const dx = (e.clientX - drag.current.x) * sx
              const dy = (e.clientY - drag.current.y) * sy
              setCrop(
                clampCrop(
                  {
                    x: drag.current.crop.x + dx,
                    y: drag.current.crop.y + dy,
                    width: drag.current.crop.width,
                    height: drag.current.crop.height,
                  },
                  trimmed.width,
                  trimmed.height,
                ),
              )
            }}
            onPointerUp={() => {
              drag.current = null
            }}
          />
          <div className="row">
            <label>
              X
              <input
                data-testid="crop-x"
                type="range"
                min={0}
                max={Math.max(0, trimmed.width - 32)}
                value={crop.x}
                onChange={(e) => setCrop(clampCrop({ ...crop, x: Number(e.target.value) }, trimmed.width, trimmed.height))}
              />
            </label>
            <label>
              Y
              <input
                data-testid="crop-y"
                type="range"
                min={0}
                max={Math.max(0, trimmed.height - 32)}
                value={crop.y}
                onChange={(e) => setCrop(clampCrop({ ...crop, y: Number(e.target.value) }, trimmed.width, trimmed.height))}
              />
            </label>
            <label>
              W
              <input
                data-testid="crop-w"
                type="range"
                min={32}
                max={trimmed.width}
                value={crop.width}
                onChange={(e) => setCrop(clampCrop({ ...crop, width: Number(e.target.value) }, trimmed.width, trimmed.height))}
              />
            </label>
            <label>
              H
              <input
                data-testid="crop-h"
                type="range"
                min={32}
                max={trimmed.height}
                value={crop.height}
                onChange={(e) => setCrop(clampCrop({ ...crop, height: Number(e.target.value) }, trimmed.width, trimmed.height))}
              />
            </label>
            <button className="primary" data-testid="confirm-crop" onClick={confirmCrop}>
              {t.confirmFrame}
            </button>
          </div>
        </section>
      )}

      {stage === 'mask' && cropped && mask && (
        <section className="panel">
          <h2>{t.maskTitle}</h2>
          <p>{t.backEstimated}</p>
          <div className="row">
            <button className={brush === 'keep' ? 'primary' : ''} onClick={() => setBrush('keep')}>
              {t.keep}
            </button>
            <button className={brush === 'erase' ? 'primary' : ''} onClick={() => setBrush('erase')}>
              {t.erase}
            </button>
          </div>
          <canvas
            ref={maskCanvas}
            className="workcanvas"
            data-testid="mask-canvas"
            onPointerDown={paintMask}
            onPointerMove={(e) => e.buttons === 1 && paintMask(e)}
          />
          <div className="controls">
            <label>
              {t.modeA}
              <input type="radio" checked={params.mode === 'A'} onChange={() => setParams({ ...params, mode: 'A' })} />
            </label>
            <label>
              {t.modeB}
              <input type="radio" checked={params.mode === 'B'} onChange={() => setParams({ ...params, mode: 'B' })} />
            </label>
            <label>
              {t.stackAxis}
              <select value={params.stackAxis} onChange={(e) => setParams({ ...params, stackAxis: e.target.value as 'depth' | 'height' })}>
                <option value="depth">{t.depthAxis}</option>
                <option value="height">{t.heightAxis}</option>
              </select>
            </label>
            <label>
              {t.layers} {params.layerCount}
              <input type="range" min={2} max={10} value={params.layerCount} onChange={(e) => setParams({ ...params, layerCount: Number(e.target.value) })} />
            </label>
            <label>
              {lang === 'zh' ? '尺寸预设' : 'Size preset'}
              <select
                data-testid="photo-size-preset"
                value={presetIdForBeads(params.gridWidth)}
                onChange={(e) => {
                  const preset = BUILD_SIZE_PRESETS.find((item) => item.id === e.target.value)
                  if (preset) setParams({ ...params, gridWidth: preset.beads })
                }}
              >
                {BUILD_SIZE_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {lang === 'zh' ? preset.labelZh : preset.labelEn}
                  </option>
                ))}
                {presetIdForBeads(params.gridWidth) === 'custom' && (
                  <option value="custom">{lang === 'zh' ? '自定义' : 'Custom'}</option>
                )}
              </select>
            </label>
            <label>
              {t.grid} {params.gridWidth}
              <input data-testid="photo-grid-width" type="range" min={16} max={64} value={params.gridWidth} onChange={(e) => setParams({ ...params, gridWidth: Number(e.target.value) })} />
            </label>
            <label>
              {t.thickness} {params.thicknessScale.toFixed(2)}
              <input type="range" min={0.2} max={1} step={0.05} value={params.thicknessScale} onChange={(e) => setParams({ ...params, thicknessScale: Number(e.target.value) })} />
            </label>
            <label>
              {t.symmetry}
              <input type="checkbox" checked={params.symmetry} onChange={(e) => setParams({ ...params, symmetry: e.target.checked })} />
            </label>
            <label>
              {t.accessories}
              <input type="checkbox" checked={params.splitAccessories} onChange={(e) => setParams({ ...params, splitAccessories: e.target.checked })} />
            </label>
            <label>
              {lang === 'zh' ? '2× 迷你豆脸部细化' : '2× mini-bead face refinement'}
              <input
                data-testid="face-refine"
                type="checkbox"
                checked={params.faceRefine}
                onChange={(e) => setParams({ ...params, faceRefine: e.target.checked })}
              />
            </label>
            {params.faceRefine && (
              <p className="hint" data-testid="face-dry-fit">
                {MINI_MIDI_DRY_FIT_ZH}
              </p>
            )}
            <label>
              {t.colors} {params.maxColors}
              <input type="range" min={2} max={24} value={params.maxColors} onChange={(e) => setParams({ ...params, maxColors: Number(e.target.value) })} />
            </label>
            <label>
              {t.dither}
              <select value={params.dither} onChange={(e) => setParams({ ...params, dither: e.target.value as InferenceParams['dither'] })}>
                <option value="off">off</option>
                <option value="light">light</option>
                <option value="detail">detail</option>
              </select>
            </label>
            <label>
              {t.board}
              <input type="number" min={0.6} max={6} step={0.1} value={params.boardThicknessMm} onChange={(e) => setParams({ ...params, boardThicknessMm: Number(e.target.value) })} />
            </label>
            <label>
              {t.joint}
              <select value={params.jointType} onChange={(e) => setParams({ ...params, jointType: e.target.value as InferenceParams['jointType'] })}>
                <option value="single">B1 single</option>
                <option value="double">B2 double</option>
                <option value="glue">B3 glue</option>
              </select>
            </label>
            <label>
              {t.calibration}
              <input type="checkbox" checked={params.includeCalibration} onChange={(e) => setParams({ ...params, includeCalibration: e.target.checked })} />
            </label>
            <label>
              {t.palette}
              <select
                data-testid="palette-select"
                value={palette.id}
                onChange={(event) => setPalette(event.target.value === MARD_221_PALETTE.id ? MARD_221_PALETTE : STUDIO_PALETTE)}
              >
                <option value={STUDIO_PALETTE.id}>
                  {STUDIO_PALETTE.name} · {STUDIO_PALETTE.verification}
                </option>
                <option value={MARD_221_PALETTE.id}>
                  {MARD_221_PALETTE.name} · {MARD_221_PALETTE.provenance}
                </option>
              </select>
            </label>
            <label className="file">
              {t.importPalette}
              <input
                type="file"
                accept=".json,.csv,text/csv,application/json"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  setPalette(importPaletteText(await file.text(), file.name))
                }}
              />
            </label>
          </div>
          <p className="hint">
            {IMPORT_ONLY_BRANDS.map((b) => b.name).join(' / ')} — {lang === 'zh' ? '官方色板需自行导入，仓库不打包未授权数据。' : 'Import brand charts yourself; unlicensed catalogs are not bundled.'}
          </p>
          {extraViewCount > 0 && (
            <label>
              {lang === 'zh' ? '多视图连接方式' : 'Multi-view joint mode'}
              <select data-testid="photo-joint-mode" value={photoJointMode} onChange={(e) => setPhotoJointMode(e.target.value as 'rods' | 'teeth')}>
                <option value="rods">{lang === 'zh' ? '2 mm 定位杆' : '2 mm alignment rods'}</option>
                <option value="teeth">{lang === 'zh' ? '无胶互锁齿' : 'Glue-free interlocking teeth'}</option>
              </select>
            </label>
          )}
          <button className="primary" data-testid="generate" onClick={generate} disabled={busy}>
            {busy ? t.processing : t.generate}
          </button>
        </section>
      )}

      {stage === 'result' && multiView && (
        <section className="panel" data-testid="multiview-result">
          <h2>{lang === 'zh' ? '多视图轮廓雕刻与装配' : 'Multi-view silhouette carving and assembly'}</h2>
          <p className="hint">
            {lang === 'zh'
              ? '侧面/背面轮廓在 CPU 上做视觉外壳雕刻。颜色按表面法线投影，再量化到 MARD 221 COMMUNITY_REFERENCE。'
              : 'Side and back silhouettes are carved on the CPU as a visual hull. Colors project by surface normal, then quantize to the MARD 221 COMMUNITY_REFERENCE table.'}
          </p>
          <pre className="report" data-testid="multiview-stats">
            {[
              `views=${multiView.carved.viewsUsed.join(',')}`,
              `dimensions=${multiView.carved.width} x ${multiView.carved.height} x ${multiView.carved.depth}`,
              `voxels=${multiView.carved.voxelCount}`,
              `parts=${multiView.plan.bom.partsCount}`,
              `beads=${multiView.plan.bom.totalBeads}`,
              multiView.insertion.summary,
            ].join('\n')}
          </pre>
          <pre className={`report ${multiView.insertion.passed ? 'ok' : 'bad'}`} data-testid="insertion-summary">
            {multiView.insertion.summary}
          </pre>
          <AssemblyViewport
            model={multiView.model}
            plan={multiView.plan}
            palette={MARD_221_PALETTE}
            explode={0.35}
            testId="multiview-assembly-viewport"
          />
          <button
            data-testid="multiview-export-manifest"
            onClick={() =>
              downloadText(
                JSON.stringify(
                  {
                    views: multiView.carved.viewsUsed,
                    dimensions: multiView.model.metadata.dimensions,
                    voxelCount: multiView.model.metadata.voxelCount,
                    assemblyOrder: multiView.plan.assemblyOrder,
                    bom: multiView.plan.bom,
                    insertion: multiView.insertion,
                  },
                  null,
                  2,
                ),
                'beadforge-multiview-manifest.json',
                'application/json',
              )
            }
          >
            {lang === 'zh' ? '导出多视图装配清单' : 'Export multi-view manifest'}
          </button>
        </section>
      )}

      {stage === 'result' && result && (
        <>
          <section className="status">
            <span className={result.report.complete ? 'ok' : result.report.integrityPassed ? 'pending' : 'bad'}>
              {result.report.complete ? t.integrity : result.report.integrityPassed ? t.integrityBlueprint : t.integrityFailed}
            </span>
            <span className="warn">{t.warnings}</span>
            <span className="pending">{t.physical}</span>
            <span className={result.report.validation.bomMismatch === 0 && result.report.validation.missingVoxels.length === 0 && result.report.validation.extraVoxels.length === 0 && result.report.validation.duplicateOwnership.length === 0 ? 'ok' : 'bad'} data-testid="gate-voxels">
              {lang === 'zh' ? '数字体素与 BOM 100% 一致' : 'Digital voxels and BOM match'} · missing={result.report.validation.missingVoxels.length} extra={result.report.validation.extraVoxels.length} duplicate={result.report.validation.duplicateOwnership.length} bomMismatch={result.report.validation.bomMismatch}
            </span>
            <span className={result.report.validation.frontGridMismatch.length === 0 ? 'ok' : 'bad'} data-testid="gate-front">
              {lang === 'zh' ? '正面量化网格内部核对（不是原照片还原）' : 'Internal quantized-grid check, not a photo restoration'} · frontGridMismatch={result.report.validation.frontGridMismatch.length}
            </span>
            <span className="pending" data-testid="gate-physical">
              {lang === 'zh' ? '实物装配与烫熨公差校验：未实物验证 / PENDING' : 'Physical assembly and ironing: unverified / PENDING'}
            </span>
            <span>
              {t.unverified} · blueprint {(result.report.blueprintCoverage * 100).toFixed(0)}% · export{' '}
              {result.report.exportVerified ? `${(result.report.exportCoverage * 100).toFixed(0)}%` : lang === 'zh' ? '未核验' : 'unverified'} · silhouette{' '}
              {(result.report.silhouetteFidelity * 100).toFixed(0)}%
            </span>
          </section>

          <section className="panel">
            <h2>{t.preview}</h2>
            <Preview3D parts={result.parts} palette={result.palette} explode={explode} hidden={hidden} />
            <label>
              {t.explode} {explode.toFixed(2)}
              <input data-testid="explode" type="range" min={0} max={1} step={0.01} value={explode} onChange={(e) => setExplode(Number(e.target.value))} />
            </label>
            <div className="chips">
              {result.parts.map((p) => (
                <button key={p.id} className={hidden[p.id] ? 'ghost' : ''} onClick={() => setHidden({ ...hidden, [p.id]: !hidden[p.id] })}>
                  {p.id}
                </button>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="tabs">
              {(['overview', 'blueprints', 'assembly', 'bom', 'report'] as Tab[]).map((id) => (
                <button key={id} className={tab === id ? 'primary' : ''} data-testid={`tab-${id}`} onClick={() => setTab(id)}>
                  {t[id]}
                </button>
              ))}
            </div>
            {tab === 'overview' && <img className="sheet" data-testid="overview" src={overviewUrl} alt="parts overview" />}
            {tab === 'blueprints' && (
              <div>
                {compactBlueprintUrl && (
                  <img className="sheet" data-testid="photo-compact-plate-preview" src={compactBlueprintUrl} alt="compact multi-plate page" />
                )}
                <div className="chips">
                  {result.parts.map((p) => (
                    <button key={p.id} className={selectedPart === p.id ? 'primary' : ''} onClick={() => setSelectedPart(p.id)}>
                      {p.id} {lang === 'zh' ? p.name : p.nameEn}
                    </button>
                  ))}
                  {result.faceRefine && (
                    <button className={selectedPart === 'FACE' ? 'primary' : ''} data-testid="face-part" onClick={() => setSelectedPart('FACE')}>
                      FACE {lang === 'zh' ? '迷你豆脸部' : 'mini face'}
                    </button>
                  )}
                </div>
                <img className="sheet" data-testid="blueprint" src={blueprintUrl} alt="part blueprint" />
                {result.faceRefine && !result.faceRefine.parentPartId && (
                  <p className="hint" data-testid="face-align-warning">
                    {result.params.stackAxis === 'height' ? PHOTO_HEIGHT_FACE_ALIGN_ZH : PHOTO_FACE_PARENT_MISSING_ZH}
                  </p>
                )}
                {overlayUrl && (
                  <>
                    <div className="chips">
                      {overlayCharts.map((chart, index) => (
                        <button
                          key={`${chart.pieceId}-${chart.underlayId}`}
                          className={overlayIndex === index ? 'primary' : ''}
                          data-testid={`overlay-chip-${chart.pieceId}`}
                          onClick={() => setOverlayIndex(index)}
                        >
                          {chart.pieceId} → {chart.underlayId} ({chart.leftColumn},{chart.topRow})
                        </button>
                      ))}
                    </div>
                    <img className="sheet" data-testid="overlay-chart" src={overlayUrl} alt="overlay alignment chart" />
                  </>
                )}
              </div>
            )}
            {tab === 'assembly' && (
              <div>
                <img className="sheet" data-testid="assembly" src={explodedUrl} alt="exploded assembly" />
                {guideUrl && <img className="sheet" data-testid="assembly-guide" src={guideUrl} alt="piece-by-piece assembly step" />}
                <div className="row">
                  <button data-testid="guide-prev" disabled={guideStep <= 0} onClick={() => setGuideStep((step) => Math.max(0, step - 1))}>
                    {lang === 'zh' ? '上一步' : 'Previous step'}
                  </button>
                  <span data-testid="guide-step-label">
                    {Math.min(guideStep, Math.max(0, guidePieces.length - 1)) + 1}/{Math.max(1, guidePieces.length)}
                  </span>
                  <button
                    data-testid="guide-next"
                    disabled={guideStep >= guidePieces.length - 1}
                    onClick={() => setGuideStep((step) => Math.min(guidePieces.length - 1, step + 1))}
                  >
                    {lang === 'zh' ? '下一步' : 'Next step'}
                  </button>
                </div>
                <ol className="steps">
                  {assemblyGuideCaptions(guidePieces, lang).map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <table data-testid="assembly-table">
                  <thead>
                    <tr>
                      <th>{lang === 'zh' ? '编号' : 'ID'}</th>
                      <th>{lang === 'zh' ? '功能' : 'Function'}</th>
                      <th>{lang === 'zh' ? '目标' : 'Target'}</th>
                      <th>{lang === 'zh' ? '方式' : 'Method'}</th>
                      <th>{lang === 'zh' ? '图纸' : 'Sheet'}</th>
                      <th>{lang === 'zh' ? '世界坐标' : 'World'}</th>
                      <th>{lang === 'zh' ? '接头' : 'Joint'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {connectionTable(result.parts, lang).map((row, index) => (
                      <tr key={`${row.partId}-${row.joint}-${index}`}>
                        <td>{row.partId}</td>
                        <td>{row.functionNote}</td>
                        <td>{row.targetId}</td>
                        <td>{row.method}</td>
                        <td>{row.sheet}</td>
                        <td>{row.world}</td>
                        <td>{row.joint}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {tab === 'bom' && (
              <div>
                <p>
                  {t.modelBeads}: {result.bom.modelBeads} · {t.spare}: {result.bom.spareBeads} · {t.calBeads}: {result.bom.calibrationBeads}
                </p>
                <p>
                  ΔE mean {result.colorError.meanDeltaE.toFixed(2)} / max {result.colorError.maxDeltaE.toFixed(2)}
                </p>
                <table>
                  <thead>
                    <tr>
                      <th>code</th>
                      <th>name</th>
                      <th>count</th>
                      <th>spare</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.bom.lines.map((line) => (
                      <tr key={line.code}>
                        <td>
                          <i style={{ background: line.hex }} /> {line.code}
                        </td>
                        <td>{line.name}</td>
                        <td>{line.count}</td>
                        <td>{line.spare}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {tab === 'report' && (
              <div>
                <img className="sheet" data-testid="front-check" src={frontCheckUrl} alt="front grid comparison" />
                <pre className="report" data-testid="report">
                  {completenessText(result.report, lang)}
                </pre>
              </div>
            )}
            <div className="row">
              <button data-testid="export-png" onClick={() => exportAll('png')}>
                {t.exportPng}
              </button>
              <button onClick={() => exportAll('pdf')}>
                {t.exportPdf}
              </button>
              <button onClick={() => exportAll('json')}>
                {t.exportJson}
              </button>
              <button onClick={() => exportAll('csv')}>
                {t.exportCsv}
              </button>
            </div>
          </section>
        </>
      )}
      </>
      )}
    </div>
  )
}
