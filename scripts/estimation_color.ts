import { ciede2000 } from '../src/color/ciede2000.ts'
import { rgbToLab } from '../src/color/lab.ts'
import type { PreparedColor } from '../src/color/quantize.ts'
import type { Lab, Raster } from '../src/types/project.ts'

export type SamplingMethod = 'center' | '3x3' | '5x5'

export interface RawSample {
  x: number
  y: number
  fx: number
  fy: number
  rgb: [number, number, number]
  foreground: boolean
}

export interface FrontBeadSample {
  x: number
  y: number
  rawSamples3x3: RawSample[]
  rawSamples5x5: RawSample[]
  validSampleCount: number
  validSampleCount3x3: number
  validSampleCount5x5: number
  representativeRGB: [number, number, number]
  representativeLab: [number, number, number]
  matchedColorId: string
  bestDeltaE2000: number
  secondBestDeltaE2000: number
  samplingMethod: SamplingMethod
  clusterCount: number
  clusterPurity: number
  greedyPurity: number
  status: string
  purityStatus: string
  confident: boolean
}

interface ValidSample {
  x: number
  y: number
  fx: number
  fy: number
  rgb: [number, number, number]
  lab: Lab
}

interface Cluster {
  members: ValidSample[]
  lab: Lab
}

const CLUSTER_DE = 10
const K3_SEP_DE = 12
const K3_MIN_SHARE = 0.18

export function cellSpan(index: number, count: number, size: number): [number, number] {
  const start = Math.floor((index * size) / count)
  let end = Math.floor(((index + 1) * size) / count)
  if (end <= start) end = start + 1
  return [start, Math.min(size, end)]
}

function labTuple(lab: Lab): [number, number, number] {
  return [lab.L, lab.a, lab.b]
}

function delta(a: Lab, b: Lab): number {
  return ciede2000(a, b)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function medianRgb(samples: ValidSample[]): [number, number, number] {
  return [
    Math.round(median(samples.map((s) => s.rgb[0]))),
    Math.round(median(samples.map((s) => s.rgb[1]))),
    Math.round(median(samples.map((s) => s.rgb[2]))),
  ]
}

function medianLab(samples: ValidSample[]): Lab {
  return {
    L: median(samples.map((s) => s.lab.L)),
    a: median(samples.map((s) => s.lab.a)),
    b: median(samples.map((s) => s.lab.b)),
  }
}

function rankPalette(lab: Lab, palette: PreparedColor[]) {
  const ranked = palette
    .map((color) => ({ color, deltaE: delta(lab, color.lab) }))
    .sort((a, b) => a.deltaE - b.deltaE)
  const best = ranked[0]
  const second = ranked[1]
  return {
    matchedColorId: best.color.code,
    bestDeltaE2000: best.deltaE,
    secondBestDeltaE2000: second.deltaE,
    confidentGate: best.deltaE <= 5 && second.deltaE - best.deltaE >= 2,
  }
}

function interiorPoints(x0: number, y0: number, x1: number, y1: number, n: number, lo: number, hi: number) {
  const fracs = Array.from({ length: n }, (_, i) => (n === 1 ? lo : lo + ((hi - lo) * i) / (n - 1)))
  const w = Math.max(1, x1 - x0)
  const h = Math.max(1, y1 - y0)
  const pts: Array<{ x: number; y: number; fx: number; fy: number }> = []
  for (const fy of fracs) {
    for (const fx of fracs) {
      const x = x0 + Math.min(w - 1, Math.max(0, Math.floor(fx * w)))
      const y = y0 + Math.min(h - 1, Math.max(0, Math.floor(fy * h)))
      pts.push({ x, y, fx, fy })
    }
  }
  return pts
}

function collectSamples(
  raster: Raster,
  mask: Uint8Array,
  gx: number,
  gy: number,
  gridW: number,
  gridH: number,
  n: number,
  lo: number,
  hi: number,
): { raw: RawSample[]; valid: ValidSample[] } {
  const [y0, y1] = cellSpan(gy, gridH, raster.height)
  const [x0, x1] = cellSpan(gx, gridW, raster.width)
  const raw: RawSample[] = []
  const valid: ValidSample[] = []
  for (const pt of interiorPoints(x0, y0, x1, y1, n, lo, hi)) {
    const i = pt.y * raster.width + pt.x
    const o = i * 4
    const rgb: [number, number, number] = [raster.data[o], raster.data[o + 1], raster.data[o + 2]]
    const foreground = Boolean(mask[i])
    raw.push({ x: pt.x, y: pt.y, fx: pt.fx, fy: pt.fy, rgb, foreground })
    if (foreground) valid.push({ x: pt.x, y: pt.y, fx: pt.fx, fy: pt.fy, rgb, lab: rgbToLab(rgb[0], rgb[1], rgb[2]) })
  }
  return { raw, valid }
}

function greedyClusters(valid: ValidSample[]): Cluster[] {
  const clusters: Cluster[] = []
  for (const sample of valid) {
    let bestI = -1
    let bestD = Number.POSITIVE_INFINITY
    for (let i = 0; i < clusters.length; i++) {
      const d = delta(sample.lab, clusters[i].lab)
      if (d < bestD) {
        bestD = d
        bestI = i
      }
    }
    if (bestI >= 0 && bestD <= CLUSTER_DE) {
      clusters[bestI].members.push(sample)
      clusters[bestI].lab = medianLab(clusters[bestI].members)
    } else {
      clusters.push({ members: [sample], lab: sample.lab })
    }
  }
  clusters.sort((a, b) => b.members.length - a.members.length)
  return clusters
}

function kmeans(valid: ValidSample[], k: number): Cluster[] | null {
  if (valid.length < k) return null
  const median = medianLab(valid)
  let first = 0
  let firstD = Number.POSITIVE_INFINITY
  for (let i = 0; i < valid.length; i++) {
    const d = delta(valid[i].lab, median)
    if (d < firstD) {
      firstD = d
      first = i
    }
  }
  const centroids: Lab[] = [valid[first].lab]
  while (centroids.length < k) {
    let far = 0
    let farD = -1
    for (let i = 0; i < valid.length; i++) {
      const d = Math.min(...centroids.map((c) => delta(valid[i].lab, c)))
      if (d > farD) {
        farD = d
        far = i
      }
    }
    centroids.push(valid[far].lab)
  }
  const labels = Array.from({ length: valid.length }, () => 0)
  for (let iter = 0; iter < 25; iter++) {
    let changed = false
    for (let i = 0; i < valid.length; i++) {
      let best = 0
      let bestD = Number.POSITIVE_INFINITY
      for (let c = 0; c < k; c++) {
        const d = delta(valid[i].lab, centroids[c])
        if (d < bestD) {
          bestD = d
          best = c
        }
      }
      if (labels[i] !== best) {
        labels[i] = best
        changed = true
      }
    }
    for (let c = 0; c < k; c++) {
      const members = valid.filter((_, i) => labels[i] === c)
      if (!members.length) continue
      centroids[c] = {
        L: members.reduce((s, m) => s + m.lab.L, 0) / members.length,
        a: members.reduce((s, m) => s + m.lab.a, 0) / members.length,
        b: members.reduce((s, m) => s + m.lab.b, 0) / members.length,
      }
    }
    if (!changed) break
  }
  const clusters: Cluster[] = []
  for (let c = 0; c < k; c++) {
    const members = valid.filter((_, i) => labels[i] === c)
    if (members.length) clusters.push({ members, lab: centroids[c] })
  }
  clusters.sort((a, b) => b.members.length - a.members.length)
  return clusters
}

function thirdColorEvidence(valid: ValidSample[], clusters2: Cluster[]): boolean {
  if (clusters2.length < 2 || valid.length < 6) return false
  const far = valid.filter((sample) => Math.min(delta(sample.lab, clusters2[0].lab), delta(sample.lab, clusters2[1].lab)) >= K3_SEP_DE)
  if (far.length / valid.length < K3_MIN_SHARE) return false
  const center = medianLab(far)
  const spread = median(far.map((s) => delta(s.lab, center)))
  const sep = Math.min(delta(center, clusters2[0].lab), delta(center, clusters2[1].lab))
  return spread <= 8 && sep >= K3_SEP_DE
}

function spatialRelation(a: Cluster, b: Cluster): 'opposite' | 'interleaved' | 'undecidable' {
  if (!a.members.length || !b.members.length) return 'undecidable'
  const ax = a.members.reduce((s, m) => s + m.fx, 0) / a.members.length
  const ay = a.members.reduce((s, m) => s + m.fy, 0) / a.members.length
  const bx = b.members.reduce((s, m) => s + m.fx, 0) / b.members.length
  const by = b.members.reduce((s, m) => s + m.fy, 0) / b.members.length
  const dx = bx - ax
  const dy = by - ay
  const sep = Math.hypot(dx, dy)
  if (sep < 1e-6) return 'interleaved'
  const proj = (m: ValidSample) => ((m.fx - ax) * dx + (m.fy - ay) * dy) / sep
  const pa = a.members.map(proj)
  const pb = b.members.map(proj)
  const overlap = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb))
  const members: Array<{ lab: 'a' | 'b'; m: ValidSample }> = [
    ...a.members.map((m) => ({ lab: 'a' as const, m })),
    ...b.members.map((m) => ({ lab: 'b' as const, m })),
  ]
  let disagree = 0
  for (let i = 0; i < members.length; i++) {
    let nearest: 'a' | 'b' | null = null
    let best = Number.POSITIVE_INFINITY
    for (let j = 0; j < members.length; j++) {
      if (i === j) continue
      const d = Math.hypot(members[i].m.fx - members[j].m.fx, members[i].m.fy - members[j].m.fy)
      if (d < best) {
        best = d
        nearest = members[j].lab
      }
    }
    if (nearest !== members[i].lab) disagree++
  }
  const disagreeShare = disagree / members.length
  if (sep >= 0.22 && overlap <= 0.08 && disagreeShare <= 0.35) return 'opposite'
  if (disagreeShare >= 0.45 || sep < 0.12) return 'interleaved'
  return 'undecidable'
}

function analyze(
  method: SamplingMethod,
  valid: ValidSample[],
  raw3: RawSample[],
  raw5: RawSample[],
  palette: PreparedColor[],
  centerRgb: [number, number, number],
  x: number,
  y: number,
): FrontBeadSample {
  const valid3 = raw3.filter((s) => s.foreground).length
  const valid5 = raw5.filter((s) => s.foreground).length
  const base = {
    x,
    y,
    rawSamples3x3: raw3,
    rawSamples5x5: raw5,
    validSampleCount3x3: valid3,
    validSampleCount5x5: valid5,
    samplingMethod: method,
  }

  if (valid.length === 0) {
    const lab = rgbToLab(centerRgb[0], centerRgb[1], centerRgb[2])
    const match = rankPalette(lab, palette)
    return {
      ...base,
      validSampleCount: 0,
      representativeRGB: centerRgb,
      representativeLab: labTuple(lab),
      matchedColorId: match.matchedColorId,
      bestDeltaE2000: match.bestDeltaE2000,
      secondBestDeltaE2000: match.secondBestDeltaE2000,
      clusterCount: 0,
      clusterPurity: 0,
      greedyPurity: 0,
      status: 'UNVERIFIED',
      purityStatus: 'UNVERIFIED',
      confident: false,
    }
  }

  const clusters = greedyClusters(valid)
  const greedyPurity = clusters[0].members.length / valid.length
  let chosen = clusters[0].members
  let clusterCount = clusters.length
  let clusterPurity = greedyPurity
  let purityStatus = 'SINGLE_COLOR'
  let allowConfident = true

  if (greedyPurity >= 0.8) {
    purityStatus = 'SINGLE_COLOR'
  } else if (greedyPurity >= 0.6) {
    purityStatus = 'MIXED_SUSPECT'
  } else {
    let km = kmeans(valid, 2)
    if (km && thirdColorEvidence(valid, km)) {
      const km3 = kmeans(valid, 3)
      if (km3 && km3.length === 3 && km3[2].members.length / valid.length >= K3_MIN_SHARE) km = km3
    }
    if (!km) {
      purityStatus = 'UNVERIFIED'
      allowConfident = false
    } else {
      clusterCount = km.length
      clusterPurity = km[0].members.length / valid.length
      chosen = km[0].members
      let relation = km.length > 1 ? spatialRelation(km[0], km[1]) : 'undecidable'
      if (km.length > 2) {
        const rel13 = spatialRelation(km[0], km[2])
        const rel23 = spatialRelation(km[1], km[2])
        if (relation === 'opposite' || rel13 === 'opposite' || rel23 === 'opposite') relation = 'opposite'
        else if (relation !== 'opposite' && (rel13 === 'undecidable' || rel23 === 'undecidable') && relation !== 'interleaved') {
          relation = 'undecidable'
        }
      }
      if (relation === 'opposite') {
        purityStatus = 'BOUNDARY_SPLIT'
        allowConfident = false
      } else if (relation === 'interleaved' || relation === 'undecidable') {
        purityStatus = 'UNVERIFIED'
        allowConfident = false
      } else {
        purityStatus = 'KMEANS_SPLIT'
      }
    }
  }

  const rgb = medianRgb(chosen)
  const lab = rgbToLab(rgb[0], rgb[1], rgb[2])
  const match = rankPalette(lab, palette)
  const confident = match.confidentGate && allowConfident
  let status = purityStatus
  if (!allowConfident) status = purityStatus
  else if (confident) status = purityStatus === 'SINGLE_COLOR' ? 'CONFIDENT' : purityStatus
  else status = purityStatus === 'SINGLE_COLOR' ? 'LOW_CONFIDENCE' : purityStatus

  return {
    ...base,
    validSampleCount: valid.length,
    representativeRGB: rgb,
    representativeLab: labTuple(lab),
    matchedColorId: match.matchedColorId,
    bestDeltaE2000: match.bestDeltaE2000,
    secondBestDeltaE2000: match.secondBestDeltaE2000,
    clusterCount,
    clusterPurity,
    greedyPurity,
    status,
    purityStatus,
    confident,
  }
}

export function sampleFrontBeads(
  raster: Raster,
  mask: Uint8Array,
  occupied: Uint8Array,
  gridW: number,
  gridH: number,
  palette: PreparedColor[],
  method: SamplingMethod,
): FrontBeadSample[] {
  const out: FrontBeadSample[] = []
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      if (!occupied[y * gridW + x]) continue
      const s3 = collectSamples(raster, mask, x, y, gridW, gridH, 3, 0.3, 0.7)
      const s5 = collectSamples(raster, mask, x, y, gridW, gridH, 5, 0.25, 0.75)
      const sx = Math.min(raster.width - 1, Math.floor(((x + 0.5) * raster.width) / gridW))
      const sy = Math.min(raster.height - 1, Math.floor(((y + 0.5) * raster.height) / gridH))
      const so = (sy * raster.width + sx) * 4
      const centerRgb: [number, number, number] = [raster.data[so], raster.data[so + 1], raster.data[so + 2]]
      const valid = method === '5x5' ? s5.valid : method === '3x3' ? s3.valid : []
      if (method === 'center') {
        const foreground = Boolean(mask[sy * raster.width + sx])
        const lab = rgbToLab(centerRgb[0], centerRgb[1], centerRgb[2])
        const match = rankPalette(lab, palette)
        const confident = foreground && match.confidentGate
        out.push({
          x,
          y,
          rawSamples3x3: s3.raw,
          rawSamples5x5: s5.raw,
          validSampleCount: foreground ? 1 : 0,
          validSampleCount3x3: s3.valid.length,
          validSampleCount5x5: s5.valid.length,
          representativeRGB: centerRgb,
          representativeLab: labTuple(lab),
          matchedColorId: match.matchedColorId,
          bestDeltaE2000: match.bestDeltaE2000,
          secondBestDeltaE2000: match.secondBestDeltaE2000,
          samplingMethod: 'center',
          clusterCount: foreground ? 1 : 0,
          clusterPurity: foreground ? 1 : 0,
          greedyPurity: foreground ? 1 : 0,
          status: !foreground ? 'UNVERIFIED' : confident ? 'CONFIDENT' : 'LOW_CONFIDENCE',
          purityStatus: foreground ? 'SINGLE_COLOR' : 'UNVERIFIED',
          confident,
        })
        continue
      }
      out.push(analyze(method, valid, s3.raw, s5.raw, palette, centerRgb, x, y))
    }
  }
  return out
}
