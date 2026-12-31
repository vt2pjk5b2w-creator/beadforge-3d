import { detectAccessories } from './accessories.ts'
import { repairPart } from './connectivity.ts'
import { cropGridToContentWithOrigin, emptyGrid, fillGridHoles, makePart, refreshPartCounts } from './grid.ts'
import type { InferenceParams, Part, VoxelModel } from '../types/project.ts'
import { idx, voxelIndex } from '../types/project.ts'

export interface ModeAResult {
  parts: Part[]
  warnings: string[]
}

function layerOccupancy(
  voxels: VoxelModel,
  layer: number,
  layerCount: number,
  axis: 'depth' | 'height',
): Uint8Array {
  const { width, height, depth, occupied } = voxels
  if (axis === 'depth') {
    const mask = new Uint8Array(width * height)
    const z0 = Math.floor((layer * depth) / layerCount)
    const z1 = Math.max(z0 + 1, Math.floor(((layer + 1) * depth) / layerCount))
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let z = z0; z < z1; z++) {
          if (occupied[voxelIndex(x, y, z, width, height)]) {
            mask[idx(x, y, width)] = 1
            break
          }
        }
      }
    }
    return mask
  }
  const mask = new Uint8Array(width * depth)
  const y0 = Math.floor((layer * height) / layerCount)
  const y1 = Math.max(y0 + 1, Math.floor(((layer + 1) * height) / layerCount))
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      for (let y = y0; y < y1; y++) {
        if (occupied[voxelIndex(x, y, z, width, height)]) {
          mask[z * width + x] = 1
          break
        }
      }
    }
  }
  return mask
}

function subjectOccupancy(voxels: VoxelModel): Uint8Array {
  const mask = new Uint8Array(voxels.width * voxels.height)
  for (let y = 0; y < voxels.height; y++) {
    for (let x = 0; x < voxels.width; x++) {
      for (let z = 0; z < voxels.depth; z++) {
        if (voxels.occupied[voxelIndex(x, y, z, voxels.width, voxels.height)]) {
          mask[idx(x, y, voxels.width)] = 1
          break
        }
      }
    }
  }
  return mask
}

function paintLayer(
  mask: Uint8Array,
  codes: Array<string | null>,
  width: number,
  height: number,
  fallback: string,
): Array<Array<string | null>> {
  const grid = emptyGrid(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!mask[i]) continue
      grid[y][x] = codes[i] ?? fallback
    }
  }
  return grid
}

function alignMarkers(width: number, height: number) {
  return [
    { kind: 'align' as const, x: 0, y: 0, w: 1, h: 1, label: '+' },
    { kind: 'align' as const, x: Math.max(0, width - 1), y: 0, w: 1, h: 1, label: '+' },
    { kind: 'align' as const, x: 0, y: Math.max(0, height - 1), w: 1, h: 1, label: '+' },
    { kind: 'align' as const, x: Math.max(0, width - 1), y: Math.max(0, height - 1), w: 1, h: 1, label: '+' },
  ]
}

function pegGrid(color: string): Array<Array<string | null>> {
  return [
    [color, color, color],
    [color, null, color],
    [color, color, color],
  ]
}

function stripGrid(length: number, color: string): Array<Array<string | null>> {
  return Array.from({ length }, () => [color, color])
}

function dilateMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 0
      for (let dy = -radius; dy <= radius && !on; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          if (mask[idx(nx, ny, width)]) {
            on = 1
            break
          }
        }
      }
      out[idx(x, y, width)] = on
    }
  }
  return out
}

function erodeMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 1
      for (let dy = -radius; dy <= radius && on; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[idx(nx, ny, width)]) {
            on = 0
            break
          }
        }
      }
      out[idx(x, y, width)] = on
    }
  }
  return out
}

function fillBodyInterior(mask: Uint8Array, bodyMask: Uint8Array, width: number, height: number): Uint8Array {
  const exterior = new Uint8Array(mask.length)
  const stack: number[] = []
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const i = idx(x, y, width)
    if (mask[i] || exterior[i]) return
    exterior[i] = 1
    stack.push(i)
  }
  for (let x = 0; x < width; x++) {
    push(x, 0)
    push(x, height - 1)
  }
  for (let y = 0; y < height; y++) {
    push(0, y)
    push(width - 1, y)
  }
  while (stack.length) {
    const p = stack.pop()!
    const x = p % width
    const y = Math.floor(p / width)
    push(x + 1, y)
    push(x - 1, y)
    push(x, y + 1)
    push(x, y - 1)
  }
  const solid = new Uint8Array(mask)
  for (let i = 0; i < solid.length; i++) {
    if (!exterior[i] && bodyMask[i]) solid[i] = 1
  }
  return solid
}

function solidCoreMask(occ: Uint8Array, bodyMask: Uint8Array, width: number, height: number): Uint8Array {
  const masked = new Uint8Array(occ.length)
  for (let i = 0; i < occ.length; i++) masked[i] = occ[i] && bodyMask[i] ? 1 : 0
  // Close shading dips so dark interior beads do not shatter the cross-section into islands.
  const radius = Math.max(1, Math.round(Math.min(width, height) * 0.06))
  const closed = erodeMask(dilateMask(masked, width, height, radius), width, height, radius)
  const merged = new Uint8Array(masked)
  for (let i = 0; i < merged.length; i++) {
    if (closed[i] && bodyMask[i]) merged[i] = 1
  }
  return fillBodyInterior(merged, bodyMask, width, height)
}

export function generateModeA(
  voxels: VoxelModel,
  codes: Array<string | null>,
  params: InferenceParams,
  fallback: string,
): ModeAResult {
  const warnings: string[] = []
  const parts: Part[] = []
  const layerCount = Math.max(2, Math.min(10, params.layerCount))
  const axis = params.stackAxis
  let nextId = 1
  const id = () => `P${String(nextId++).padStart(2, '0')}`

  const fullSubject = subjectOccupancy(voxels)
  let bodyMask = new Uint8Array(fullSubject)
  for (let i = 0; i < bodyMask.length; i++) if (!codes[i]) bodyMask[i] = 0

  let accessoryParts: Part[] = []
  if (params.splitAccessories && axis === 'depth') {
    const extracted = detectAccessories(bodyMask, codes, voxels.frontRgb, voxels.width, voxels.height, 'A', nextId)
    accessoryParts = extracted.accessories
    nextId += accessoryParts.length
    // Only genuinely detached components leave the body mask. Overlay relief stays on the core.
    bodyMask = new Uint8Array(extracted.remainingMask)
  }

  const layerIds: string[] = []
  for (let layer = 0; layer < layerCount; layer++) {
    const plateW = voxels.width
    const plateH = axis === 'depth' ? voxels.height : voxels.depth
    // Back/core plates use the full subject occupancy so the cross-section stays solid.
    // Later bands keep cells that reach that thickness, then close and fill the core.
    const occ =
      axis === 'depth' && layer === 0
        ? bodyMask
        : layerOccupancy(voxels, layer, layerCount, axis)
    const masked =
      axis === 'depth'
        ? solidCoreMask(occ, bodyMask, plateW, plateH)
        : occ
    const layerCodes =
      axis === 'depth'
        ? codes
        : Array.from({ length: plateW * plateH }, (_, i) => codes[idx(i % plateW, Math.min(voxels.height - 1, Math.floor((layer + 0.5) * voxels.height / layerCount)), voxels.width)])
    let grid = paintLayer(masked, layerCodes, plateW, plateH, fallback)
    grid = fillGridHoles(grid, fallback)
    const cropped = cropGridToContentWithOrigin(grid, 0)
    cropped.grid = fillGridHoles(cropped.grid, fallback)
    if (cropped.grid.every((row) => row.every((c) => !c))) continue
    const partId = id()
    layerIds.push(partId)
    let part = makePart({
      id: partId,
      name: axis === 'depth' ? `主体分层 ${layer + 1}/${layerCount}（后→前）` : `水平切片 ${layer + 1}/${layerCount}（下→上）`,
      nameEn: axis === 'depth' ? `Body layer ${layer + 1}/${layerCount} (back to front)` : `Horizontal slice ${layer + 1}/${layerCount} (bottom to top)`,
      type: 'layer-plate',
      mode: 'A',
      grid: cropped.grid,
      originX: cropped.originX,
      originY: cropped.originY,
      orientation: axis === 'depth' ? 'front' : 'top',
      layerIndex: layer,
      markers: alignMarkers(cropped.grid[0].length, cropped.grid.length),
      notes: '核心层按主体占位做成实心连通截面。对齐十字仅用于定位。层间胶粘与二次熨烫未验证。',
      notesEn: 'Core layers are solid connected cross-sections of the subject. Cross marks are alignment only. Glue and re-iron are unverified.',
      unverified: true,
    })
    const repaired = repairPart(part, 2)
    part = refreshPartCounts({ ...repaired.part, grid: fillGridHoles(repaired.part.grid, fallback) })
    if (repaired.repairs) warnings.push(`${part.id} 连通性已自动修补 ${repaired.repairs} 格`)
    if (repaired.remainingFloaters > 0) {
      warnings.push(`${part.id} 核心层仍有分离块，未把碎裂截面伪装成完整主板`)
    }
    parts.push(part)
  }

  // Do not invent a relief plate that merely copies a front core layer.
  // Uncertain beads stay on the solid body layers unless a region is actually separate or protruding.

  for (const acc of accessoryParts) {
    const repaired = repairPart(acc)
    parts.push(repaired.part)
    if (repaired.repairs) warnings.push(`${acc.id} 配件连通性已修补`)
  }

  if (layerIds.length >= 2) {
    const peg = makePart({
      id: id(),
      name: '层间定位豆柱',
      nameEn: 'Inter-layer positioning peg',
      type: 'positioning-peg',
      mode: 'A',
      grid: pegGrid('BF06'),
      thickness: 1,
      orientation: 'front',
      notes: `共需 ${layerIds.length - 1} 组定位柱，用于相邻层对位。`,
      notesEn: `Need ${layerIds.length - 1} peg sets for adjacent-layer registration.`,
      unverified: true,
    })
    peg.connections = layerIds.slice(1).map((targetId, i) => ({
      targetId,
      type: 'peg',
      cells: [{ x: 1, y: 1 }],
      jointId: `PEG-${i + 1}`,
    }))
    parts.push(peg)

    const stopLen = Math.max(4, Math.min(10, Math.round(voxels.height / 4)))
    parts.push(
      makePart({
        id: id(),
        name: '左侧限位条',
        nameEn: 'Left side stop',
        type: 'side-stop',
        mode: 'A',
        grid: stripGrid(stopLen, 'BF06'),
        orientation: 'side',
        notes: '贴于叠层左侧，防止层间滑移。',
        notesEn: 'Attach to the left of the stack to limit slip.',
        unverified: true,
      }),
    )
    parts.push(
      makePart({
        id: id(),
        name: '右侧限位条',
        nameEn: 'Right side stop',
        type: 'side-stop',
        mode: 'A',
        grid: stripGrid(stopLen, 'BF06'),
        orientation: 'side',
        notes: '贴于叠层右侧，防止层间滑移。',
        notesEn: 'Attach to the right of the stack to limit slip.',
        unverified: true,
      }),
    )
  }

  const baseW = Math.max(8, Math.round(voxels.width * 0.7))
  const baseH = Math.max(3, Math.round(voxels.depth + 2))
  const base = emptyGrid(baseW, baseH)
  for (let y = 0; y < baseH; y++) for (let x = 0; x < baseW; x++) base[y][x] = fallback
  parts.push(
    makePart({
      id: id(),
      name: '底部支撑座',
      nameEn: 'Bottom support base',
      type: 'bottom-support',
      mode: 'A',
      grid: base.map((row) => row.map(() => 'BF04')),
      orientation: 'top',
      notes: '底部接触面偏小时使用，提高站立稳定性。实物防倾倒未验证。',
      notesEn: 'Use when the footprint is small. Tip resistance is unverified.',
      unverified: true,
    }),
  )

  if (layerCount >= 4) {
    const brace = emptyGrid(Math.max(4, Math.round(voxels.width * 0.35)), 2)
    for (let y = 0; y < 2; y++) for (let x = 0; x < brace[0].length; x++) brace[y][x] = 'BF04'
    parts.push(
      makePart({
        id: id(),
        name: '内部加强条',
        nameEn: 'Internal brace',
        type: 'internal-brace',
        mode: 'A',
        grid: brace,
        orientation: 'front',
        notes: '用于头身连接较窄或层数较多时的内部加强。',
        notesEn: 'Internal reinforcement for narrow neck joins or taller stacks.',
        unverified: true,
      }),
    )
  }

  for (let i = 0; i < layerIds.length - 1; i++) {
    const a = parts.find((p) => p.id === layerIds[i])
    const b = parts.find((p) => p.id === layerIds[i + 1])
    if (!a || !b) continue
    a.connections.push({ targetId: b.id, type: 'stack', cells: [{ x: 0, y: 0 }], jointId: `STACK-${i + 1}` })
    b.connections.push({ targetId: a.id, type: 'stack', cells: [{ x: 0, y: 0 }], jointId: `STACK-${i + 1}` })
  }

  return { parts, warnings }
}
