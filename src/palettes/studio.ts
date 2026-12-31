import type { Palette, PaletteColor } from '../types/project.ts'

const studioColors: PaletteColor[] = [
  { code: 'BF01', name: 'Ivory', hex: '#F4EFE4' },
  { code: 'BF02', name: 'White', hex: '#F7F7F5' },
  { code: 'BF03', name: 'Warm Gray', hex: '#C8C2B8' },
  { code: 'BF04', name: 'Stone', hex: '#8E8880' },
  { code: 'BF05', name: 'Charcoal', hex: '#3A3632' },
  { code: 'BF06', name: 'Black', hex: '#1A1816' },
  { code: 'BF07', name: 'Blush', hex: '#F0C2B4' },
  { code: 'BF08', name: 'Peach', hex: '#F0A888' },
  { code: 'BF09', name: 'Coral', hex: '#E36A4A' },
  { code: 'BF10', name: 'Signal Red', hex: '#D1322C' },
  { code: 'BF11', name: 'Crimson', hex: '#9E1F2A' },
  { code: 'BF12', name: 'Wine', hex: '#6E1C2A' },
  { code: 'BF13', name: 'Butter', hex: '#F3D56A' },
  { code: 'BF14', name: 'Gold', hex: '#E0B03A' },
  { code: 'BF15', name: 'Amber', hex: '#D4892A' },
  { code: 'BF16', name: 'Clay', hex: '#B56A3A' },
  { code: 'BF17', name: 'Cocoa', hex: '#7A4A2A' },
  { code: 'BF18', name: 'Sand', hex: '#E6D3A8' },
  { code: 'BF19', name: 'Lime', hex: '#B7D24A' },
  { code: 'BF20', name: 'Leaf', hex: '#5E9A3A' },
  { code: 'BF21', name: 'Forest', hex: '#2F6A38' },
  { code: 'BF22', name: 'Mint', hex: '#8ED0B0' },
  { code: 'BF23', name: 'Teal', hex: '#2F8A86' },
  { code: 'BF24', name: 'Sky', hex: '#7EB6D9' },
  { code: 'BF25', name: 'Azure', hex: '#3A7EBE' },
  { code: 'BF26', name: 'Navy', hex: '#243E6A' },
  { code: 'BF27', name: 'Lilac', hex: '#C3A6D8' },
  { code: 'BF28', name: 'Violet', hex: '#7A4EA3' },
  { code: 'BF29', name: 'Pink', hex: '#E58AAD' },
  { code: 'BF30', name: 'Magenta', hex: '#C43A78' },
  { code: 'BF31', name: 'Skin Light', hex: '#F3D2B5' },
  { code: 'BF32', name: 'Skin Mid', hex: '#D9A57A' },
  { code: 'BF33', name: 'Skin Deep', hex: '#8C5A3A' },
  { code: 'BF34', name: 'Olive', hex: '#7A7A3A' },
  { code: 'BF35', name: 'Ice', hex: '#D7EEF2' },
  { code: 'BF36', name: 'Clear Smoke', hex: '#D9D4CC' },
]

export const STUDIO_PALETTE: Palette = {
  id: 'beadforge-studio',
  name: 'BeadForge Studio Original',
  brand: 'BeadForge',
  verification: 'verified',
  provenance: 'ORIGINAL',
  source: 'Original colors defined by this project for local matching. Not a brand catalog.',
  license: 'MIT, original to BeadForge 3D',
  colors: studioColors,
}

export const IMPORT_ONLY_BRANDS = [
  {
    id: 'mard-221',
    name: 'Mard 221',
    note: 'Import your own Mard 221 chart. Official HEX values are not bundled.',
  },
  {
    id: 'mard-72',
    name: 'Mard 72',
    note: 'Import your own Mard 72 chart. Official HEX values are not bundled.',
  },
  {
    id: 'mard-24',
    name: 'Mard 24',
    note: 'Import your own Mard 24 chart. Official HEX values are not bundled.',
  },
  {
    id: 'perler',
    name: 'Perler',
    note: 'Import your own Perler chart. Official HEX values are not bundled.',
  },
  {
    id: 'artkal-s',
    name: 'Artkal S',
    note: 'Import your own Artkal S chart. Official HEX values are not bundled.',
  },
  {
    id: 'artkal-c',
    name: 'Artkal C',
    note: 'Import your own Artkal C chart. Official HEX values are not bundled.',
  },
  {
    id: 'hama-midi',
    name: 'Hama midi',
    note: 'Import your own Hama midi chart. Official HEX values are not bundled.',
  },
  {
    id: 'hama-mini',
    name: 'Hama mini',
    note: 'Import your own Hama mini chart. Official HEX values are not bundled.',
  },
] as const
