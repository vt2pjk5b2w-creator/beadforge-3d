import { makePart } from '../manufacturing/grid.ts'
import type { Part } from '../types/project.ts'
import type { LayerSlice, VerticalAxis } from './types.ts'

export function layersToParts(layers: LayerSlice[], axis: VerticalAxis): Part[] {
  return layers
    .filter((layer) => layer.beadCount > 0)
    .map((layer) => {
      const orientation = axis === 'y' ? 'top' : axis === 'x' ? 'side' : 'front'
      const pose =
        axis === 'y'
          ? { x: 0, y: layer.layer - 1, z: 0 }
          : axis === 'x'
            ? { x: layer.layer - 1, y: 0, z: 0 }
            : { x: 0, y: 0, z: layer.layer - 1 }
      return makePart({
        id: `L${String(layer.layer).padStart(2, '0')}`,
        name: `第 ${layer.layer} 层`,
        nameEn: `Layer ${layer.layer}`,
        type: 'layer-plate',
        mode: 'A',
        grid: layer.grid,
        orientation,
        layerIndex: layer.layer - 1,
        pose,
        markers: [
          { kind: 'align', x: 0, y: 0, w: 1, h: 1, label: '+' },
          { kind: 'align', x: Math.max(0, layer.width - 1), y: 0, w: 1, h: 1, label: '+' },
          { kind: 'align', x: 0, y: Math.max(0, layer.height - 1), w: 1, h: 1, label: '+' },
          { kind: 'align', x: Math.max(0, layer.width - 1), y: Math.max(0, layer.height - 1), w: 1, h: 1, label: '↑' },
        ],
        notes: '本体切片，未混入支撑件。',
        notesEn: 'Body slice. Supports are not mixed into the model.',
        unverified: true,
      })
    })
}
