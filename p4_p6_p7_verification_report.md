# P4 / P6 / P7 verification report

This report covers the MARD community palette, ironable panel split, and exploded assembly view. It does not claim official MARD RGB, manufacturing accuracy, or physical fit.

## P4 — MARD `COMMUNITY_REFERENCE` palette and color cap

- Built-in MARD 221 table: `A1..A26`, `B1..B32`, `C1..C29`, `D1..D26`, `E1..E24`, `F1..F25`, `G1..G21`, `H1..H23`, `M1..M15`.
- Source: MIT `HansBug/pindou-color-data` `mard-221-github/colors.json`. Provenance is tagged `COMMUNITY_REFERENCE`. Official MARD RGB is not claimed.
- Matching uses CIEDE2000. An exact `A1` swatch maps back to `A1` with deltaE ≈ 0.
- Practical cap: Full / Top-37 / Top-25 by coverage. Studio 36-color palette remains available.
- UI shows `COMMUNITY_REFERENCE` next to the MARD option.

## P6 — ironable parts, rods, order, BOM

Verified on a 6×6×6 unified voxel cube (`voxelCount=216`) imported as `voxel_model` JSON, Y axis:

| Check | Result |
| --- | --- |
| Parts | `P01`–`P06`, one island per layer |
| Assembly order | `P01,P02,P03,P04,P05,P06` bottom-to-top |
| Beads | 216; sum of part beads = model beads |
| Rods | `R01 uv=(1,1)`, `R02 uv=(4,4)`, non-collinear |
| Rod span | `[0..5]`, 6 beads / 15.6 mm at 2.6 mm pitch / 2 mm rod |
| Provenance | `geometryStatus=INFERRED`, `physicalFitVerified=false` |

Disconnected islands on one layer are numbered as distinct parts. Hole markers appear on the 2D part diagram with row/column coordinates and color codes.

## P7 — exploded assembly view

- Explosion slider runs from 0% assembled to 100% exploded.
- Assembled view shows the stacked cube with two connector rods.
- Exploded view separates `P01`–`P06` along Y and draws rod cylinders through the alignment holes.
- Selecting `P03` opens its 6×6 coordinate/color-code diagram and BOM slice (`F5=36`, holes `R01@(1,1)`, `R02@(4,4)`).

## Tests and build

- `npm test`: 12 files, 50 tests passed, including locked Phase 2A 50%, Phase 2B 5×5, and P0 import/voxel checks.
- `npm run lint`: passed.
- `npm run build`: passed.

Phase 2A occupancy and Phase 2B 5×5 sampling scripts were left unchanged.
