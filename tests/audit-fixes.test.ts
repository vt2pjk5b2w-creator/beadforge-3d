import { describe, expect, it } from 'vitest'
import { detectBlackBars, extractTrimmedRaster, suggestSubjectCrop } from '../src/image/crop.ts'
import { cropRaster, createRaster } from '../src/image/raster.ts'
import {
  countInteriorHoles,
  extractForegroundMask,
  maskBounds,
  maskTouchesBorder,
} from '../src/image/mask.ts'
import { sampleChibiFigurine } from '../src/inference/samples.ts'
import { runPipeline } from '../src/manufacturing/pipeline.ts'
import { completenessText } from '../src/export/files.ts'
import { isConnected } from '../src/manufacturing/connectivity.ts'
import { idx } from '../src/types/project.ts'

function paint(r: ReturnType<typeof createRaster>, x: number, y: number, rgb: [number, number, number]) {
  const i = (y * r.width + x) * 4
  r.data[i] = rgb[0]
  r.data[i + 1] = rgb[1]
  r.data[i + 2] = rgb[2]
  r.data[i + 3] = 255
}

describe('audit regression: crop, mask, core, naming, validation', () => {
  it('extracts the trimmed photo instead of leaving screenshot chrome in the working image', () => {
    const r = createRaster(80, 160)
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 80; x++) {
        const bar = y < 24 || y > 130
        paint(r, x, y, bar ? [0, 0, 0] : [180, 170, 160])
      }
    }
    const extracted = extractTrimmedRaster(r)
    expect(extracted.trimmed).toBe(true)
    expect(extracted.raster.height).toBeLessThan(r.height)
    expect(extracted.raster.data[1]).toBeGreaterThan(40)
    const crop = detectBlackBars(r)
    const again = cropRaster(r, crop)
    expect(again.width).toBe(extracted.raster.width)
    expect(again.height).toBe(extracted.raster.height)
  })

  it('frames the subject with padding so silhouette edges are not flush with the crop', () => {
    const sample = sampleChibiFigurine()
    const mask = extractForegroundMask(sample)
    const bounds = maskBounds(mask, sample.width, sample.height)
    const framed = suggestSubjectCrop(sample.width, sample.height, bounds)
    expect(framed.x).toBeLessThanOrEqual(bounds.x)
    expect(framed.y).toBeLessThanOrEqual(bounds.y)
    expect(framed.x + framed.width).toBeGreaterThanOrEqual(bounds.x + bounds.w)
    expect(framed.y + framed.height).toBeGreaterThanOrEqual(bounds.y + bounds.h)
    expect(framed.x).toBeLessThan(bounds.x)
    expect(framed.y).toBeLessThan(bounds.y)
  })

  it('recovers a light wing that matches the floor but is separated from the frame', () => {
    const r = createRaster(90, 80)
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 90; x++) paint(r, x, y, y > 68 ? [236, 236, 234] : [92, 86, 80])
    }
    for (let y = 18; y < 62; y++) {
      for (let x = 34; x < 70; x++) paint(r, x, y, [188, 46, 52])
    }
    for (let y = 28; y < 50; y++) {
      for (let x = 16; x < 36; x++) paint(r, x, y, [242, 238, 230])
    }
    const mask = extractForegroundMask(r)
    expect(mask[idx(24, 38, 90)]).toBe(1)
    expect(mask[idx(50, 36, 90)]).toBe(1)
    expect(mask[idx(8, 8, 90)]).toBe(0)
    expect(mask[idx(40, 74, 90)]).toBe(0)
  })

  it('keeps dark interior beads and crop-edge foreground in a border-only mask', () => {
    const r = createRaster(64, 64)
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) paint(r, x, y, [210, 206, 198])
    }
    for (let y = 8; y < 56; y++) {
      for (let x = 10; x < 54; x++) paint(r, x, y, [196, 42, 48])
    }
    for (let y = 22; y < 34; y++) {
      for (let x = 24; x < 40; x++) paint(r, x, y, [18, 16, 14])
    }
    // Foreground touching the crop edge must survive and stay attached to the body.
    for (let y = 28; y < 40; y++) {
      for (let x = 0; x < 12; x++) paint(r, x, y, [196, 42, 48])
    }

    const mask = extractForegroundMask(r)
    expect(mask[idx(30, 28, 64)]).toBe(1)
    expect(mask[idx(0, 32, 64)]).toBe(1)
    expect(mask[idx(2, 2, 64)]).toBe(0)
    expect(countInteriorHoles(mask, 64, 64)).toBe(0)
    expect(maskTouchesBorder(mask, 64, 64)).toBe(true)
  })

  it('builds solid connected Mode A core layers without shattered 分件 cross-sections', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis: 'depth' },
    })
    const layers = result.parts.filter((p) => p.type === 'layer-plate')
    expect(layers.length).toBeGreaterThanOrEqual(2)
    for (const layer of layers) {
      expect(isConnected(layer.grid)).toBe(true)
      expect(layer.name.includes('分件')).toBe(false)
      expect(layer.nameEn.toLowerCase().includes('piece')).toBe(false)
      let holes = 0
      const w = layer.width
      const h = layer.height
      const seen = new Uint8Array(w * h)
      const stack: number[] = []
      const push = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= w || y >= h) return
        const i = y * w + x
        if (layer.grid[y][x] || seen[i]) return
        seen[i] = 1
        stack.push(i)
      }
      for (let x = 0; x < w; x++) {
        push(x, 0)
        push(x, h - 1)
      }
      for (let y = 0; y < h; y++) {
        push(0, y)
        push(w - 1, y)
      }
      while (stack.length) {
        const p = stack.pop()!
        push((p % w) + 1, Math.floor(p / w))
        push((p % w) - 1, Math.floor(p / w))
        push(p % w, Math.floor(p / w) + 1)
        push(p % w, Math.floor(p / w) - 1)
      }
      const slotCells = new Set(
        layer.markers
          .filter((marker) => marker.kind === 'slot' || marker.kind === 'peg')
          .flatMap((marker) => {
            const cells: string[] = []
            for (let y = marker.y; y < marker.y + marker.h; y++) {
              for (let x = marker.x; x < marker.x + marker.w; x++) cells.push(`${x},${y}`)
            }
            return cells
          }),
      )
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!layer.grid[y][x] && !seen[y * w + x] && !slotCells.has(`${x},${y}`)) holes++
        }
      }
      expect(holes).toBe(0)
      if (layer.id !== layers[layers.length - 1].id) expect(slotCells.size).toBeGreaterThan(0)
      else {
        const peg = layer.markers.find((marker) => marker.label === 'PEG')
        expect(peg).toBeTruthy()
        expect(layer.grid[peg!.y][peg!.x]).toBeTruthy()
      }
    }
    expect(result.parts.some((p) => p.name.includes('分件'))).toBe(false)
    const back = layers[0]
    const front = layers[layers.length - 1]
    expect(back.beadCount).toBeGreaterThan(0)
    expect(front.beadCount).toBeGreaterThan(0)
    for (const layer of layers) {
      const slotCells = layer.markers
        .filter((marker) => marker.kind === 'slot' || marker.kind === 'peg')
        .reduce((sum, marker) => sum + marker.w * marker.h, 0)
      const fill = (layer.beadCount + slotCells) / Math.max(1, layer.width * layer.height)
      expect(fill).toBeGreaterThan(0.35)
    }
  })

  it('keeps uncertain relief on an honest overlay instead of thin mislabeled strips', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis: 'depth' },
    })
    const accessories = result.parts.filter((p) => p.type === 'accessory')
    const cores = result.parts.filter((p) => p.type === 'layer-plate')
    for (const part of accessories) {
      expect(Math.min(part.width, part.height)).toBeGreaterThanOrEqual(2)
      expect(part.name.includes('眼镜')).toBe(false)
      if (!part.name.includes('配件')) {
        expect(part.name).toBe('前凸浮雕件')
      }
      for (const core of cores) {
        expect(JSON.stringify(part.grid)).not.toBe(JSON.stringify(core.grid))
      }
    }
    expect(cores.every((p) => isConnected(p.grid))).toBe(true)
  })

  it('does not hardcode glasses labels onto arbitrary dark blobs', () => {
    const r = createRaster(80, 90)
    for (let y = 0; y < 90; y++) for (let x = 0; x < 80; x++) paint(r, x, y, [220, 216, 208])
    for (let y = 16; y < 74; y++) for (let x = 18; x < 62; x++) paint(r, x, y, [190, 48, 52])
    // Solid dark hair-like blob, not a glasses frame with holes.
    for (let y = 34; y < 50; y++) for (let x = 28; x < 52; x++) paint(r, x, y, [22, 20, 18])
    const result = runPipeline({
      raster: r,
      mask: extractForegroundMask(r),
      params: { mode: 'A', splitAccessories: true, gridWidth: 24, layerCount: 3 },
    })
    expect(result.parts.some((p) => p.name.includes('眼镜') || p.nameEn.toLowerCase().includes('glasses'))).toBe(false)
    for (const part of result.parts.filter((p) => p.type === 'accessory')) {
      expect(['前凸浮雕件', '未分类配件', '侧翼配件', '帽檐配件', '眼镜配件']).toContain(part.name)
    }
  })

  it('reports blueprint coverage separately from unverified export and checks silhouette fidelity', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      params: { mode: 'A', gridWidth: 28 },
    })
    expect(result.report.blueprintCoverage).toBe(1)
    expect(result.report.exportCoverage).toBe(0)
    expect(result.report.exportVerified).toBe(false)
    expect(result.report.complete).toBe(false)
    expect(result.report.exportInclusion[0].ok).toBe(false)
    expect(result.report.silhouetteFidelity).toBeGreaterThan(0.8)
    expect(result.report.physicalVerificationPending).toBe(true)
    const text = completenessText(result.report, 'zh')
    expect(text).toContain('blueprintCoverage=')
    expect(text).toContain('exportCoverage=0.0%')
    expect(text).toContain('exportVerified=false')
    expect(text).toContain('未实物验证')
    expect(text).toContain('reassemblyPassed=true')
    expect(text).toContain('导出未核验')
    expect(text).not.toContain('状态：完整性通过')
    expect(text).not.toMatch(/coverage=0\.0%\ncomplete=false\nintegrityPassed=true/)
    expect(text.includes('PASS coverage')).toBe(false)
  })
})
