import { jsPDF } from 'jspdf'
import {
  choosePlatesPerPage,
  compactPdfPageCount,
  packCompactPages,
  renderCompactPlatePage,
  type CompactPlate,
} from '../render/compactPlateLayout.ts'
import type { Palette } from '../types/project.ts'

export interface CompactPdfOptions {
  plates: CompactPlate[]
  palette: Palette
  lang: 'zh' | 'en'
  title: string
  filename: string
  bomLines?: string[]
  extraPages?: Array<{ title: string; canvas: HTMLCanvasElement }>
}

function addCanvasPage(pdf: jsPDF, canvas: HTMLCanvasElement, title: string, first: boolean) {
  if (!first) pdf.addPage()
  const pageW = pdf.internal.pageSize.getWidth()
  const pageH = pdf.internal.pageSize.getHeight()
  pdf.setFontSize(12)
  pdf.text(title, 28, 28)
  const maxW = pageW - 56
  const maxH = pageH - 56
  const scale = Math.min(maxW / canvas.width, maxH / canvas.height)
  const w = canvas.width * scale
  const h = canvas.height * scale
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.82), 'JPEG', 28, 40, w, h)
}

export function exportCompactPlatesPdf(options: CompactPdfOptions): { pageCount: number; platesPerPage: number } {
  const platesPerPage = choosePlatesPerPage(options.plates)
  const pages = packCompactPages(options.plates, platesPerPage)
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' })
  const pageW = pdf.internal.pageSize.getWidth()
  let first = true

  const cover = document.createElement('canvas')
  cover.width = 1240
  cover.height = 1754
  const ctx = cover.getContext('2d')!
  ctx.fillStyle = '#f7f1e6'
  ctx.fillRect(0, 0, cover.width, cover.height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '600 28px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillText(options.title, 40, 64)
  ctx.font = '16px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  const summary = [
    options.lang === 'zh' ? `平板数 ${options.plates.length}` : `Plates ${options.plates.length}`,
    options.lang === 'zh' ? `每页 ${platesPerPage} 块` : `${platesPerPage} plates per page`,
    options.lang === 'zh'
      ? `图纸页 ${compactPdfPageCount(options.plates.length, platesPerPage, 1 + (options.extraPages?.length ?? 0) + 1)}`
      : `Sheet pages ${compactPdfPageCount(options.plates.length, platesPerPage, 1 + (options.extraPages?.length ?? 0) + 1)}`,
    options.lang === 'zh' ? '实物熨烫与插接配合未验证' : 'Physical ironing and fit are unverified',
  ]
  summary.forEach((line, index) => ctx.fillText(line, 40, 110 + index * 28))
  addCanvasPage(pdf, cover, options.title, first)
  first = false

  for (const extra of options.extraPages ?? []) {
    addCanvasPage(pdf, extra.canvas, extra.title, first)
  }

  pages.forEach((page, index) => {
    const canvas = renderCompactPlatePage(page, options.palette, options.lang, {
      pageIndex: index,
      pageCount: pages.length,
      platesPerPage,
      title: options.title,
    })
    addCanvasPage(
      pdf,
      canvas,
      options.lang === 'zh' ? `平板 ${index + 1}/${pages.length}` : `Plates ${index + 1}/${pages.length}`,
      first,
    )
  })

  pdf.addPage()
  pdf.setFontSize(14)
  pdf.text(options.lang === 'zh' ? '材料与装配清单' : 'BOM and assembly notes', 36, 40)
  pdf.setFontSize(10)
  const lines = options.bomLines?.length
    ? options.bomLines
    : [options.lang === 'zh' ? '无额外清单' : 'No extra BOM lines']
  lines.forEach((line, index) => {
    pdf.text(line, 36, 64 + (index % 42) * 16, { maxWidth: pageW - 72 })
    if (index > 0 && index % 42 === 0) pdf.addPage()
  })

  pdf.save(options.filename)
  const pageCount = 1 + (options.extraPages?.length ?? 0) + pages.length + Math.max(1, Math.ceil(lines.length / 42))
  return { pageCount, platesPerPage }
}
