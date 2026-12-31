# Data model

The editable project is a JSON document with:

- source crop and inference params
- palette configuration
- voxel occupancy / thickness
- part registry
- connections
- slot specification
- BOM
- completeness report
- export records
- optional `faceRefine` mini-bead plate (`FACE`) covering the front-face region; photo 5 mm builds store a 2× sub-grid

## Part

Each physical piece has a stable `P01`… ID plus:

`name`, `type`, `mode`, `width`, `height`, `thickness`, `beadCount`, `grid`, `colorCounts`, `connections`, `required`, `generated`, `exported`, `calibration`, `orientation`, `unverified`

Part IDs are assigned after generation and do not change when the overview is re-sorted.

## SlotSpec

`gridPitchMm`, `slotWidthCells`, `slotActualWidthMm`, `singlePanelThicknessMm`, `tongueLayerCount`, `tongueActualThicknessMm`, `clearanceMm`, `fitType`, `jointType`, `unverified`

`slotWidthCells = max(1, ceil((boardThickness * tongueLayers + clearance) / gridPitch))`

## Completeness

Sections: registration, connectivity, blueprint generation, silhouette round-trip, export inclusion, BOM reconciliation.

`blueprintCoverage = generated required parts / required parts`

`exportCoverage = exported required parts / required parts`

`coverage` remains the export coverage value. Export inclusion stays FAIL until a real export reconciliation runs. Output is marked complete only when export coverage is 100% and the silhouette, connectivity, and BOM checks pass. Physical assembly, ironing, and slot tolerance stay unverified.
