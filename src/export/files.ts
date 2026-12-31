import { jsPDF } from 'jspdf'
import JSZip from 'jszip'
import { MINI_MIDI_DRY_FIT_ZH, faceOverlayGrid } from '../manufacturing/faceRefine.ts'
import { renderFaceRefineBlueprint, renderPartBlueprint, renderPartsOverview } from '../render/blueprint.ts'
import { assemblySteps, renderExplodedAssembly } from '../render/assembly.ts'
import { assemblyGuideCaptions, partsToGuidePieces, renderAssemblyStep } from '../render/assemblyGuide.ts'
import { collectOverlayAlignments, renderOverlayChart } from '../render/overlayChart.ts'
import {
  choosePlatesPerPage,
  packCompactPages,
  projectPartToCompactPlate,
  renderCompactPlatePage,
} from '../render/compactPlateLayout.ts'
import { markExported, verifyCompleteness } from '../manufacturing/completeness.ts'
import type { CompletenessReport, Palette, Part, PipelineResult } from '../types/project.ts'

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png')
  })
}

export function bomCsv(result: PipelineResult): string {
  const rows = ['code,name,hex,count,spare']
  for (const line of result.bom.lines) {
    rows.push(`${line.code},${line.name},${line.hex},${line.count},${line.spare}`)
  }
  rows.push(`MODEL_TOTAL,,,${result.bom.modelBeads},${result.bom.spareBeads}`)
  rows.push(`CALIBRATION_TOTAL,,,${result.bom.calibrationBeads},0`)
  rows.push('')
  rows.push('partId,name,type,beads,calibration')
  for (const p of result.parts) {
    rows.push(`${p.id},"${p.name}",${p.type},${p.beadCount},${p.calibration}`)
  }
  return rows.join('\n')
}

export function projectJson(result: PipelineResult): string {
  return JSON.stringify(
    {
      version: 1,
      params: result.params,
      palette: result.palette,
      parts: result.parts,
      faceRefine: result.faceRefine,
      slot: result.slot,
      bom: result.bom,
      report: result.report,
      warnings: result.warnings,
    },
    null,
    2,
  )
}

export async function exportPngPacket(result: PipelineResult, lang: 'zh' | 'en'): Promise<string[]> {
  const zip = new JSZip()
  const ids: string[] = []
  const overview = renderPartsOverview(result.parts, result.palette, lang)
  zip.file('00-parts-overview.png', await canvasBlob(overview))
  const exploded = renderExplodedAssembly(result.parts, result.palette, lang)
  zip.file('00-exploded-assembly.png', await canvasBlob(exploded))
  for (const part of result.parts) {
    const canvas = renderPartBlueprint(part, result.palette, { lang })
    zip.file(`${part.id}-${part.type}.png`, await canvasBlob(canvas))
    ids.push(part.id)
  }
  if (result.faceRefine) {
    zip.file('FACE-mini-refine.png', await canvasBlob(renderFaceRefineBlueprint(result.faceRefine, result.palette, lang)))
  }
  const overlays = collectOverlayAlignments(result.parts, result.faceRefine)
  for (const alignment of overlays) {
    const underlay = result.parts.find((part) => part.id === alignment.underlayId)
    const piece = result.parts.find((part) => part.id === alignment.pieceId)
    const pieceGrid = piece?.grid ?? (result.faceRefine ? faceOverlayGrid(result.faceRefine) : undefined)
    if (!underlay || !pieceGrid) continue
    zip.file(
      `overlay-${alignment.pieceId}-on-${alignment.underlayId}.png`,
      await canvasBlob(renderOverlayChart(alignment, underlay.grid, pieceGrid, result.palette, lang)),
    )
  }
  const guidePieces = partsToGuidePieces(result.parts, result.faceRefine)
  for (let i = 0; i < guidePieces.length; i++) {
    zip.file(`assembly-step-${String(i + 1).padStart(2, '0')}.png`, await canvasBlob(renderAssemblyStep(guidePieces, i, result.palette, lang)))
  }
  const blob = await zip.generateAsync({ type: 'blob' })
  downloadBlob(blob, 'beadforge-3d-blueprints.zip')
  return ids
}

export async function exportPdfPacket(result: PipelineResult, lang: 'zh' | 'en', paper: 'a4' | 'letter'): Promise<string[]> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: paper })
  const pageW = pdf.internal.pageSize.getWidth()
  const pageH = pdf.internal.pageSize.getHeight()
  const ids: string[] = []

  const addCanvas = (canvas: HTMLCanvasElement, title: string) => {
    pdf.setFontSize(12)
    pdf.text(title, 36, 32)
    const maxW = pageW - 72
    const maxH = pageH - 72
    const scale = Math.min(maxW / canvas.width, maxH / canvas.height)
    const w = canvas.width * scale
    const h = canvas.height * scale
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.82), 'JPEG', 36, 44, w, h)
  }

  addCanvas(renderPartsOverview(result.parts, result.palette, lang), lang === 'zh' ? '全零件总览' : 'Parts overview')
  pdf.addPage()
  addCanvas(renderExplodedAssembly(result.parts, result.palette, lang), lang === 'zh' ? '拆装图纸' : 'Assembly diagram')
  if (result.faceRefine) {
    pdf.addPage()
    addCanvas(renderFaceRefineBlueprint(result.faceRefine, result.palette, lang), lang === 'zh' ? '迷你豆脸部细化' : 'Mini-bead face refinement')
  }
  const overlays = collectOverlayAlignments(result.parts, result.faceRefine)
  for (const alignment of overlays) {
    const underlay = result.parts.find((part) => part.id === alignment.underlayId)
    const piece = result.parts.find((part) => part.id === alignment.pieceId)
    const pieceGrid = piece?.grid ?? (result.faceRefine ? faceOverlayGrid(result.faceRefine) : undefined)
    if (!underlay || !pieceGrid) continue
    pdf.addPage()
    addCanvas(
      renderOverlayChart(alignment, underlay.grid, pieceGrid, result.palette, lang),
      lang === 'zh' ? `${alignment.pieceId} 对位图` : `${alignment.pieceId} alignment chart`,
    )
  }
  const guidePieces = partsToGuidePieces(result.parts, result.faceRefine)
  for (let i = 0; i < guidePieces.length; i++) {
    pdf.addPage()
    addCanvas(renderAssemblyStep(guidePieces, i, result.palette, lang), lang === 'zh' ? `装配步骤 ${i + 1}` : `Assembly step ${i + 1}`)
  }
  const compactPlates = result.parts.map((part) => projectPartToCompactPlate(part, lang))
  const platesPerPage = choosePlatesPerPage(compactPlates)
  const packed = packCompactPages(compactPlates, platesPerPage)
  packed.forEach((page, pageIndex) => {
    pdf.addPage()
    addCanvas(
      renderCompactPlatePage(page, result.palette, lang, {
        pageIndex,
        pageCount: packed.length,
        platesPerPage,
        title: lang === 'zh' ? '紧凑多板图纸' : 'Compact multi-plate sheet',
      }),
      lang === 'zh' ? `紧凑多板 ${pageIndex + 1}/${packed.length}` : `Compact plates ${pageIndex + 1}/${packed.length}`,
    )
    for (const plate of page) ids.push(plate.id)
  })
  const stepLines = [
    ...(result.faceRefine ? [MINI_MIDI_DRY_FIT_ZH] : []),
    ...assemblyGuideCaptions(partsToGuidePieces(result.parts, result.faceRefine), lang),
    ...assemblySteps(result.parts, lang),
  ]
  let stepY = 64
  pdf.addPage()
  pdf.setFontSize(14)
  pdf.text(lang === 'zh' ? '拼装步骤' : 'Assembly steps', 36, 40)
  pdf.setFontSize(10)
  for (const step of stepLines) {
    if (stepY > pageH - 36) {
      pdf.addPage()
      stepY = 40
    }
    pdf.text(step, 36, stepY, { maxWidth: pageW - 72 })
    stepY += 16
  }
  pdf.save(`beadforge-3d-${paper}.pdf`)
  return ids
}

export function downloadText(text: string, filename: string, mime: string) {
  downloadBlob(new Blob([text], { type: mime }), filename)
}

export function finalizeExport(result: PipelineResult, exportedIds: string[]): { parts: Part[]; report: CompletenessReport } {
  const parts = markExported(result.parts, exportedIds)
  const report = verifyCompleteness(parts, result.bom, exportedIds, result.quality, result.assembled, result.report.validation)
  return { parts, report }
}

export function completenessText(report: CompletenessReport, lang: 'zh' | 'en'): string {
  const lines = [
    lang === 'zh' ? '零件完整性核验报告' : 'Parts Completeness Report',
    lang === 'zh'
      ? `数字体素与 BOM 100% 一致：${report.validation.missingVoxels.length === 0 && report.validation.extraVoxels.length === 0 && report.validation.duplicateOwnership.length === 0 && report.validation.bomMismatch === 0 ? 'PASS' : 'FAIL'} missing=${report.validation.missingVoxels.length} extra=${report.validation.extraVoxels.length} duplicate=${report.validation.duplicateOwnership.length} bomMismatch=${report.validation.bomMismatch}`
      : `Digital voxels and BOM match: missing=${report.validation.missingVoxels.length} extra=${report.validation.extraVoxels.length} duplicate=${report.validation.duplicateOwnership.length} bomMismatch=${report.validation.bomMismatch}`,
    lang === 'zh'
      ? `正面量化网格内部核对（不是原照片还原）：${report.validation.frontGridMismatch.length === 0 ? 'PASS' : 'FAIL'} frontGridMismatch=${report.validation.frontGridMismatch.length}；OBSERVED 正面与估算 INFERRED 背面深度分开记录`
      : `Front quantized grid cell match: frontGridMismatch=${report.validation.frontGridMismatch.length}; OBSERVED front and INFERRED back depth are recorded separately`,
    lang === 'zh'
      ? `实物装配与烫熨公差校验：未实物验证 / ${report.validation.physicalVerification}`
      : `Physical assembly and ironing tolerance: physically unverified / ${report.validation.physicalVerification}`,
    `voxelCount OBSERVED=${report.validation.observedCount} INFERRED=${report.validation.inferredCount} ENGINEERED=${report.validation.engineeredCount} unique=${report.validation.uniqueReassembledVoxels} bom=${report.validation.totalBomBeads}`,
    lang === 'zh' ? '单图背面、侧面和厚度为估算，不是实测' : 'Single-photo back, side, and thickness are estimates, not measurements',
    lang === 'zh'
      ? '数字核验（回装 / 碰撞 / 重心投影）与实物验证分开记录'
      : 'Digital checks (reassembly / collision / center of gravity) are recorded separately from physical verification',
    `blueprintCoverage=${(report.blueprintCoverage * 100).toFixed(1)}%`,
    `exportCoverage=${(report.exportCoverage * 100).toFixed(1)}%`,
    `silhouetteFidelity=${(report.silhouetteFidelity * 100).toFixed(1)}%`,
    `complete=${report.complete}`,
    `integrityPassed=${report.integrityPassed}`,
    `exportVerified=${report.exportVerified}`,
    report.complete
      ? lang === 'zh'
        ? '状态：完整性通过'
        : 'Status: complete'
      : report.integrityPassed
        ? lang === 'zh'
          ? '状态：图纸核验通过，导出未核验'
          : 'Status: blueprint checks passed, export unverified'
        : lang === 'zh'
          ? '状态：图纸核验未通过'
          : 'Status: blueprint checks failed',
    `physicalVerificationPending=${report.physicalVerificationPending}`,
    lang === 'zh'
      ? '实物熨烫公差 / 插槽配合 / 真实载荷与防倾倒：未实物验证'
      : 'Physical ironing tolerance / slot fit / real load and tip tests: physically unverified',
    `reassemblyPassed=${report.reassemblyPassed}`,
    '',
  ]
  const sections: Array<[string, typeof report.registration]> = [
    ['registration', report.registration],
    ['connectivity', report.connectivity],
    ['blueprints', report.blueprints],
    ['silhouette', report.silhouette],
    ['assembly', report.assembly],
    ['export', report.exportInclusion],
    ['bom', report.bom],
  ]
  for (const [name, items] of sections) {
    lines.push(`# ${name}`)
    for (const item of items) lines.push(`${item.ok ? 'PASS' : 'FAIL'} ${item.id}: ${lang === 'zh' ? item.detail : item.detailEn}`)
  }
  lines.push('# assembly-parts')
  for (const part of report.assemblyParts) {
    lines.push(`${part.ok ? 'PASS' : 'FAIL'} ${part.id}: ${lang === 'zh' ? part.detail : part.detailEn}`)
  }
  return lines.join('\n')
}

export type { Palette }
