# BeadForge 3D · 立体拼豆工坊

Browser-local generator for physically intended 3D Perler bead blueprints. Import a closed mesh, or start from one 3D-style photo, then export part sheets, assembly guides, BOM, and an interactive preview.

纯浏览器本地运行：无需注册、无需 API key、无需服务器。图片和模型不会上传。

## Features

- True 3D mesh import for GLB / STL / OBJ, plus unified voxel JSON
- Compact Buildable default of 28 beads on the longest edge, with 32 / 40 / 48 / 60 still available
- Recommended round-figure assembly: solid primary-axis slices with 2 mm alignment rods
- Optional Solid Sub-Parts and Hollow / Interlocking modes
- Experimental single-photo and multi-view silhouette modes
- **5×5 bold-grid MARD-coded blueprints**: every fifth line is thicker, each occupied cell shows a centered palette code with black or white text chosen from bead luminance, and every sheet includes a color legend with bead counts
- **Optional 2× mini-bead face refinement**: on 5 mm photo builds, 2.6 mm mini beads cover the front-face region at 2× resolution and stay inside the colors already used on that face. Mesh builds already use 2.6 mm beads, so the same option crops a dedicated front-face plate without inventing a smaller pitch
- **LEGO-style piece-by-piece assembly guide**: previously placed pieces are muted, the new piece is highlighted and pulled out, stacked pieces use a solid arrow, glued pieces use a dashed arrow, and dependents are ordered after their supports
- **2D overlay alignment charts**: smaller outer, glued, or face plates mark the starting bead with `★` and the `(left-column X, top-row Y)` offset on the underlying piece
- Compact multi-plate PDF/canvas layout packing 4–6 small plates per page
- MARD 221 `COMMUNITY_REFERENCE` table plus the original studio palette; other brand charts stay user-imported
- PNG / PDF / JSON / CSV export
- Bilingual UI (Simplified Chinese default)

## Risk disclaimer

1. A single image cannot uniquely determine the back, occlusions, or interior. Manual edits are provided; automatic reconstruction is not guaranteed.
2. Geometry and connectivity can be checked. Ironed-plate strength, mini-bead face fit, rod fit, and tip resistance are not guaranteed without material tests.

**Physical assembly testing is pending.** Algorithm tests cover part coverage, BOM reconciliation, slot/tab IDs, blueprint packing, and export completeness.

## Quick start

```bash
npm install
npm test
npm run lint
npm run build
npm run dev
```

Open the local Vite URL, stay in **真 3D 模型主模式** for mesh import, or switch to the experimental photo mode.

## Blueprint notes

- Default blueprint palette in the studio is MARD 221. Those HEX values are community screen references, not official MARD RGB.
- Face refinement is optional and off by default. Photo mode resamples the confirmed front image at 2× inside the detected face region. Mesh mode projects the +Z front surface and crops the face region at the existing 2.6 mm pitch, using only colors already present.
- Face overlay and assembly glue steps attach only to a real front-facing parent. Horizontal photo slices and mesh Y/X slices keep the standalone FACE sheet and show a Chinese note instead of a mismatched alignment chart.
- When 2.6 mm mini-bead face refinement is enabled, the UI, FACE blueprint, and PDF export include a dry-fit reminder: two 2.6 mm beads measure 5.2 mm versus one 5.0 mm bead (+4%, about 3.8 mm drift across a 19-bead face width).
- Overlay charts use 1-based left-column and top-row offsets. The star marks the starting bead of the smaller piece.
- Compact 28-bead primary-axis builds are intended to stay near a short PDF packet. Optional solid sub-part modes can emit many more plates.

## Palettes

The MIT license covers the application code. The built-in `BeadForge Studio Original` palette is original to this project. The built-in MARD 221 table is tagged `COMMUNITY_REFERENCE` from the MIT `HansBug/pindou-color-data` community chart. Other brand charts stay user-imported. See `THIRD_PARTY_NOTICES.md`.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md)
- [docs/MVP_ACCEPTANCE.md](docs/MVP_ACCEPTANCE.md)

## License

MIT for the application. Palette data keep their own source and license notes.
