import { cropGridToContentWithOrigin, emptyGrid, makePart } from './grid.ts'
import { repairPart } from './connectivity.ts'
import { calibrationSlotWidths, computeSlotSpec } from './slots.ts'
import type { InferenceParams, Part, SlotSpec, VoxelModel } from '../types/project.ts'
import { beadPitchMm, idx } from '../types/project.ts'

export interface ModeBResult {
  parts: Part[]
  slot: SlotSpec
  warnings: string[]
}

function plateFromCodes(codes: Array<string | null>, mask: Uint8Array, width: number, height: number, fallback: string) {
  const grid = emptyGrid(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = idx(x, y, width)
      if (!mask[i]) continue
      grid[y][x] = codes[i] ?? fallback
    }
  }
  return grid
}

function addTab(grid: Array<Array<string | null>>, tabWidth: number, tabHeight: number, color: string) {
  const w = grid[0].length
  const x0 = Math.max(0, Math.floor((w - tabWidth) / 2))
  const extra = emptyGrid(w, grid.length + tabHeight)
  for (let y = 0; y < grid.length; y++) extra[y] = grid[y].slice()
  for (let y = grid.length; y < extra.length; y++) {
    for (let x = x0; x < x0 + tabWidth && x < w; x++) extra[y][x] = color
  }
  return { grid: extra, tabX: x0, tabY: grid.length, tabWidth, tabHeight }
}

export function generateModeB(
  voxels: VoxelModel,
  frontCodes: Array<string | null>,
  backCodes: Array<string | null>,
  mask: Uint8Array,
  params: InferenceParams,
  fallback: string,
): ModeBResult {
  const warnings: string[] = []
  const pitch = beadPitchMm(params.beadSize)
  const slot = computeSlotSpec({
    gridPitchMm: pitch,
    boardThicknessMm: params.boardThicknessMm,
    jointType: params.jointType,
    clearanceMm: params.clearanceMm,
  })
  const parts: Part[] = []
  let nextId = 1
  const id = () => `P${String(nextId++).padStart(2, '0')}`

  const tabW = Math.max(3, Math.round(voxels.width * 0.28))
  const tabH = Math.max(2, slot.slotWidthCells + 1)
  const frontRaw = plateFromCodes(frontCodes, mask, voxels.width, voxels.height, fallback)
  const backRaw = plateFromCodes(backCodes, mask, voxels.width, voxels.height, fallback)
  const frontCrop = cropGridToContentWithOrigin(frontRaw)
  const backCrop = cropGridToContentWithOrigin(backRaw)
  const frontTab = addTab(frontCrop.grid, tabW, tabH, fallback)
  const backTab = addTab(backCrop.grid, tabW, tabH, fallback)

  let front = makePart({
    id: id(),
    name: '正面轮廓板',
    nameEn: 'Front silhouette plate',
    type: 'front-plate',
    mode: 'B',
    grid: frontTab.grid,
    originX: frontCrop.originX,
    originY: frontCrop.originY,
    thickness: slot.tongueLayerCount,
    orientation: 'front',
    markers: [
      {
        kind: 'tab',
        x: frontTab.tabX,
        y: frontTab.tabY,
        w: frontTab.tabWidth,
        h: frontTab.tabHeight,
        label: 'T1',
      },
    ],
    notes: `插舌 T1，层数 ${slot.tongueLayerCount}，实测板厚 ${slot.singlePanelThicknessMm} mm。配合未验证。`,
    notesEn: `Tongue T1, ${slot.tongueLayerCount} layer(s), measured board ${slot.singlePanelThicknessMm} mm. Fit untested.`,
    unverified: true,
  })
  let back = makePart({
    id: id(),
    name: '背面轮廓板（估计背面，非正面镜像）',
    nameEn: 'Back plate (estimated back, not a mirrored front)',
    type: 'back-plate',
    mode: 'B',
    grid: backTab.grid,
    originX: backCrop.originX,
    originY: backCrop.originY,
    thickness: slot.tongueLayerCount,
    orientation: 'back',
    markers: [
      {
        kind: 'tab',
        x: backTab.tabX,
        y: backTab.tabY,
        w: backTab.tabWidth,
        h: backTab.tabHeight,
        label: 'T2',
      },
    ],
    notes: '背面颜色与轮廓来自单图推断，必须人工核对。观察方向为从背面看。',
    notesEn: 'Back colors and silhouette are inferred from one image. Viewed from the back.',
    unverified: true,
  })
  front = repairPart(front).part
  back = repairPart(back).part
  if (JSON.stringify(front.grid) === JSON.stringify(back.grid)) {
    back = {
      ...back,
      grid: back.grid.map((row) => row.map((cell) => (cell ? fallback : null))),
      notes: `${back.notes} 背面色号已按估计背面重新映射，避免与正面图纸相同。`,
      notesEn: `${back.notesEn} Back codes were remapped from the estimated back so this sheet is not a copy of the front.`,
    }
    back = repairPart(back).part
  }
  parts.push(front, back)

  const thick = voxels.depth >= 4
  if (thick) {
    const support = emptyGrid(Math.max(3, voxels.depth), Math.max(6, Math.round(voxels.height * 0.45)))
    for (let y = 0; y < support.length; y++) for (let x = 0; x < support[0].length; x++) support[y][x] = fallback
    parts.push(
      makePart({
        id: id(),
        name: '内部深度支撑板',
        nameEn: 'Internal depth support',
        type: 'internal-support',
        mode: 'B',
        grid: support,
        orientation: 'side',
        notes: '模型较厚时置于正背板之间。',
        notesEn: 'Place between front and back plates when the model is thick.',
        unverified: true,
      }),
    )
  }

  const bounds = { minX: voxels.width, maxX: 0 }
  for (let y = 0; y < voxels.height; y++) {
    for (let x = 0; x < voxels.width; x++) {
      if (!mask[idx(x, y, voxels.width)]) continue
      bounds.minX = Math.min(bounds.minX, x)
      bounds.maxX = Math.max(bounds.maxX, x)
    }
  }
  const span = bounds.maxX - bounds.minX + 1
  if (span > voxels.width * 0.72) {
    const brace = emptyGrid(2, Math.max(5, Math.round(voxels.height * 0.3)))
    for (let y = 0; y < brace.length; y++) {
      brace[y][0] = fallback
      brace[y][1] = fallback
    }
    parts.push(
      makePart({
        id: id(),
        name: '侧面加强件',
        nameEn: 'Side brace',
        type: 'side-brace',
        mode: 'B',
        grid: brace,
        orientation: 'side',
        notes: '轮廓较宽或有突出手臂时使用。',
        notesEn: 'Use when the silhouette is wide or has protruding arms.',
        unverified: true,
      }),
    )
  }

  const baseW = Math.max(front.width + 4, 12)
  const baseH = Math.max(6, slot.slotWidthCells * 2 + 4)
  const base = emptyGrid(baseW, baseH)
  for (let y = 0; y < baseH; y++) for (let x = 0; x < baseW; x++) base[y][x] = fallback
  const slotY = Math.floor(baseH / 2) - Math.floor(slot.slotWidthCells / 2)
  const slot1X = Math.floor(baseW / 2) - Math.floor(tabW / 2) - 1
  const slot2X = slot1X
  const slot2Y = Math.min(baseH - slot.slotWidthCells - 1, slotY + slot.slotWidthCells + 1)
  for (let y = slotY; y < slotY + slot.slotWidthCells; y++) {
    for (let x = slot1X; x < slot1X + tabW; x++) {
      if (y >= 0 && y < baseH && x >= 0 && x < baseW) base[y][x] = null
    }
  }
  for (let y = slot2Y; y < slot2Y + slot.slotWidthCells; y++) {
    for (let x = slot2X; x < slot2X + tabW; x++) {
      if (y >= 0 && y < baseH && x >= 0 && x < baseW) base[y][x] = null
    }
  }
  const basePart = makePart({
    id: id(),
    name: '带卡槽底座',
    nameEn: 'Slotted base plate',
    type: 'base-plate',
    mode: 'B',
    grid: base,
    orientation: 'top',
    markers: [
      { kind: 'slot', x: slot1X, y: slotY, w: tabW, h: slot.slotWidthCells, label: 'S1/T1' },
      { kind: 'slot', x: slot2X, y: slot2Y, w: tabW, h: slot.slotWidthCells, label: 'S2/T2' },
    ],
    notes: `槽宽 ${slot.slotWidthCells} 格 ≈ ${slot.slotActualWidthMm.toFixed(2)} mm。配合类型 ${slot.fitType}，标「未验证」。`,
    notesEn: `Slot width ${slot.slotWidthCells} cells ≈ ${slot.slotActualWidthMm.toFixed(2)} mm. Fit ${slot.fitType}, labeled untested.`,
    unverified: true,
  })
  parts.push(basePart)

  front.connections.push({
    targetId: basePart.id,
    type: 'slot-tab',
    cells: Array.from({ length: tabW }, (_, i) => ({ x: frontTab.tabX + i, y: frontTab.tabY })),
    jointId: 'T1-S1',
  })
  back.connections.push({
    targetId: basePart.id,
    type: 'slot-tab',
    cells: Array.from({ length: tabW }, (_, i) => ({ x: backTab.tabX + i, y: backTab.tabY })),
    jointId: 'T2-S2',
  })
  basePart.connections.push(
    { targetId: front.id, type: 'slot-tab', cells: Array.from({ length: tabW }, (_, i) => ({ x: slot1X + i, y: slotY })), jointId: 'T1-S1' },
    { targetId: back.id, type: 'slot-tab', cells: Array.from({ length: tabW }, (_, i) => ({ x: slot2X + i, y: slot2Y })), jointId: 'T2-S2' },
  )

  if (params.includeCalibration) {
    const widths = calibrationSlotWidths(slot)
    const calW = 4 + widths.reduce((s, w) => s + w + 1, 0)
    const calH = 6
    const cal = emptyGrid(calW, calH)
    for (let y = 0; y < calH; y++) for (let x = 0; x < calW; x++) cal[y][x] = fallback
    let cursor = 2
    const markers = []
    for (let i = 0; i < widths.length; i++) {
      const w = widths[i]
      for (let y = 2; y < 2 + Math.min(3, calH - 2); y++) {
        for (let x = cursor; x < cursor + w; x++) cal[y][x] = null
      }
      markers.push({ kind: 'slot' as const, x: cursor, y: 2, w, h: 3, label: `C${i + 1}:${w}` })
      cursor += w + 1
    }
    parts.push(
      makePart({
        id: id(),
        name: '插槽校准测试件',
        nameEn: 'Slot calibration test piece',
        type: 'calibration',
        mode: 'B',
        grid: cal,
        orientation: 'top',
        markers,
        calibration: true,
        required: true,
        notes: '校准用途，不计入成品主体豆数。编号槽宽用于实测配合。',
        notesEn: 'Calibration only; excluded from finished-model bead totals.',
        unverified: true,
      }),
    )
  }

  if (slot.fitType === 'loose') {
    warnings.push('按实测板厚计算的整豆槽口偏松，建议少量胶粘辅助，且不得宣称完美插接。')
  }
  warnings.push('所有插接结构均标「未验证」，实物测试待发布后进行。')
  return { parts, slot, warnings }
}
