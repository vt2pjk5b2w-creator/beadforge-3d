import { describe, expect, it } from 'vitest'
import { isConnected, repairGridConnectivity } from '../src/manufacturing/connectivity.ts'

describe('connectivity repair', () => {
  it('detects a floating bead and reconnects it', () => {
    const grid = [
      ['BF10', 'BF10', null, null],
      ['BF10', 'BF10', null, 'BF10'],
      [null, null, null, null],
    ]
    expect(isConnected(grid)).toBe(false)
    const repaired = repairGridConnectivity(grid)
    expect(repaired.repairs).toBeGreaterThan(0)
    expect(isConnected(repaired.grid)).toBe(true)
  })
})
