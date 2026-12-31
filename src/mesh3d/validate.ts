import type { LayerSlice, ManufacturabilityReport, ManufacturingVoxel, ReassemblyReport, VerticalAxis } from './types.ts'
import { sliceAxes, voxelKey } from './slice.ts'

export function reassembleLayers(layers: LayerSlice[], axis: VerticalAxis): ManufacturingVoxel[] {
  const axes = sliceAxes(axis)
  const voxels: ManufacturingVoxel[] = []
  for (const layer of layers) {
    for (let row = 0; row < layer.height; row++) {
      for (let col = 0; col < layer.width; col++) {
        const colorId = layer.grid[row]?.[col]
        if (!colorId) continue
        const coord = { x: 0, y: 0, z: 0 }
        coord[axis] = layer.layer - 1
        coord[axes.col] = col
        coord[axes.row] = row
        voxels.push({ ...coord, colorId, layer: layer.layer, source: 'MODEL' })
      }
    }
  }
  return voxels
}

export function verifyReassembly(target: ManufacturingVoxel[], layers: LayerSlice[], axis: VerticalAxis, bomBeads: number): ReassemblyReport {
  const rebuilt = reassembleLayers(layers, axis)
  const owners = new Map<string, ManufacturingVoxel[]>()
  for (const voxel of rebuilt) {
    const key = voxelKey(voxel.x, voxel.y, voxel.z)
    const list = owners.get(key) ?? []
    list.push(voxel)
    owners.set(key, list)
  }
  const targetMap = new Map(target.map((voxel) => [voxelKey(voxel.x, voxel.y, voxel.z), voxel]))
  const missing = []
  const extra = []
  const duplicate = []
  const colorMismatch = []
  const layerMismatch = []
  for (const [key, list] of owners) {
    if (list.length > 1) {
      const [x, y, z] = key.split(',').map(Number)
      duplicate.push({ x, y, z })
    }
  }
  for (const voxel of target) {
    const key = voxelKey(voxel.x, voxel.y, voxel.z)
    const actual = owners.get(key)?.[0]
    if (!actual) missing.push({ x: voxel.x, y: voxel.y, z: voxel.z })
    else {
      if (actual.colorId !== voxel.colorId) {
        colorMismatch.push({ x: voxel.x, y: voxel.y, z: voxel.z, expectedColorId: voxel.colorId, actualColorId: actual.colorId })
      }
      if (actual.layer !== voxel.layer) {
        layerMismatch.push({ x: voxel.x, y: voxel.y, z: voxel.z, expectedLayer: voxel.layer, actualLayer: actual.layer })
      }
    }
  }
  for (const voxel of rebuilt) {
    const key = voxelKey(voxel.x, voxel.y, voxel.z)
    if (!targetMap.has(key)) extra.push({ x: voxel.x, y: voxel.y, z: voxel.z })
  }
  const reassembledBeads = owners.size
  const bomMismatch = bomBeads === reassembledBeads && bomBeads === target.length ? 0 : Math.abs(bomBeads - reassembledBeads) || Math.abs(bomBeads - target.length)
  const passed =
    missing.length === 0 &&
    extra.length === 0 &&
    duplicate.length === 0 &&
    colorMismatch.length === 0 &&
    layerMismatch.length === 0 &&
    bomMismatch === 0
  return {
    missing,
    extra,
    duplicate,
    colorMismatch,
    layerMismatch,
    bomMismatch,
    bodyBeads: target.length,
    reassembledBeads,
    passed,
  }
}

export function checkManufacturability(layers: LayerSlice[]): ManufacturabilityReport {
  const issues: ManufacturabilityReport['issues'] = []
  const layerContact: ManufacturabilityReport['layerContact'] = []
  for (const layer of layers) {
    const occupied: Array<{ x: number; y: number }> = []
    for (let y = 0; y < layer.height; y++) {
      for (let x = 0; x < layer.width; x++) if (layer.grid[y][x]) occupied.push({ x, y })
    }
    const below = layers.find((item) => item.layer === layer.layer - 1)
    let supported = 0
    for (const cell of occupied) {
      const neighbors = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].filter(([dx, dy]) => layer.grid[cell.y + dy]?.[cell.x + dx]).length
      if (neighbors === 0) {
        issues.push({
          kind: 'isolated',
          layer: layer.layer,
          x: cell.x,
          y: cell.y,
          detail: `第 ${layer.layer} 层 (${cell.x},${cell.y}) 为孤立豆，同层无邻接。`,
          detailEn: `Layer ${layer.layer} (${cell.x},${cell.y}) is an isolated bead with no in-layer neighbor.`,
        })
      } else if (neighbors === 1) {
        issues.push({
          kind: 'single-point',
          layer: layer.layer,
          x: cell.x,
          y: cell.y,
          detail: `第 ${layer.layer} 层 (${cell.x},${cell.y}) 仅单点连接。`,
          detailEn: `Layer ${layer.layer} (${cell.x},${cell.y}) has only a single-point connection.`,
        })
      }
      if (layer.layer > 1) {
        const supportedBelow = Boolean(below?.grid[cell.y]?.[cell.x])
        if (supportedBelow) supported++
        else {
          issues.push({
            kind: 'unsupported-bead',
            layer: layer.layer,
            x: cell.x,
            y: cell.y,
            detail: `第 ${layer.layer} 层 (${cell.x},${cell.y}) 下方无支撑。`,
            detailEn: `Layer ${layer.layer} (${cell.x},${cell.y}) has no bead directly below.`,
          })
        }
      } else {
        supported = occupied.length
      }
    }
    const contactRatio = occupied.length ? supported / occupied.length : 1
    layerContact.push({ layer: layer.layer, beads: occupied.length, supported, contactRatio })
    if (layer.layer > 1 && occupied.length > 0 && supported === 0) {
      issues.push({
        kind: 'floating-layer',
        layer: layer.layer,
        x: occupied[0].x,
        y: occupied[0].y,
        detail: `第 ${layer.layer} 层悬空：与下层接触面积为 0。`,
        detailEn: `Layer ${layer.layer} is floating: contact area with the layer below is 0.`,
      })
    } else if (layer.layer > 1 && occupied.length > 0 && contactRatio < 0.35) {
      issues.push({
        kind: 'low-contact',
        layer: layer.layer,
        x: occupied[0].x,
        y: occupied[0].y,
        detail: `第 ${layer.layer} 层层间接触比例 ${(contactRatio * 100).toFixed(1)}%，低于 35%。`,
        detailEn: `Layer ${layer.layer} contact ratio ${(contactRatio * 100).toFixed(1)}% is below 35%.`,
      })
    }
  }
  const blocking = issues.filter((issue) => issue.kind === 'floating-layer' || issue.kind === 'isolated' || issue.kind === 'unsupported-bead')
  return { issues, layerContact, passed: blocking.length === 0 }
}
