export const BUILD_SIZE_MIN = 24
export const BUILD_SIZE_MAX = 60
export const DEFAULT_BUILD_BEADS = 28
export const BEAD_PITCH_MM = 2.6

export interface BuildSizePreset {
  id: 'compact' | 'standard' | 'large' | 'xlarge' | 'display'
  beads: number
  labelZh: string
  labelEn: string
  recommended: boolean
}

export const BUILD_SIZE_PRESETS: BuildSizePreset[] = [
  {
    id: 'compact',
    beads: 28,
    labelZh: '紧凑可拼（28 豆，约 2.5k–4.8k 豆）',
    labelEn: 'Compact Buildable (28 beads, ~2.5k–4.8k beads)',
    recommended: true,
  },
  {
    id: 'standard',
    beads: 32,
    labelZh: '标准（32 豆）',
    labelEn: 'Standard (32 beads)',
    recommended: false,
  },
  {
    id: 'large',
    beads: 40,
    labelZh: '较大（40 豆）',
    labelEn: 'Large (40 beads)',
    recommended: false,
  },
  {
    id: 'xlarge',
    beads: 48,
    labelZh: '大号（48 豆）',
    labelEn: 'Extra large (48 beads)',
    recommended: false,
  },
  {
    id: 'display',
    beads: 60,
    labelZh: '展示（60 豆）',
    labelEn: 'Display (60 beads)',
    recommended: false,
  },
]

export function clampBuildBeads(value: number, min = BUILD_SIZE_MIN, max = BUILD_SIZE_MAX): number {
  if (!Number.isFinite(value)) return DEFAULT_BUILD_BEADS
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function presetIdForBeads(beads: number): BuildSizePreset['id'] | 'custom' {
  return BUILD_SIZE_PRESETS.find((preset) => preset.beads === beads)?.id ?? 'custom'
}

export function longestEdgeCm(beads: number, pitchMm = BEAD_PITCH_MM): number {
  return (beads * pitchMm) / 10
}

export const RECOMMENDED_ASSEMBLY = {
  mode: 'layers' as const,
  jointMode: 'rods' as const,
  labelZh: '实体主轴切片 + 2 mm 定位杆（圆形/有机造型推荐）',
  labelEn: 'Solid Primary-Axis Slices + Alignment Rods (recommended for round figures)',
}
