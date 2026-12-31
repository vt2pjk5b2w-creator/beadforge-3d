# Architecture

BeadForge 3D is a static Vite + React + TypeScript app. All inference, manufacturing, validation, and export run in the browser.

## Layers

1. **Input** — upload, immediate black-bar extract, padded subject framing, border-flood mask brushes, sample rasters
2. **Inference** — foreground mask, distance transform, shading relief, voxel volume, `DepthEstimator`
3. **Manufacturing** — Mode A slicing / accessories / supports; Mode B plates / slots / base
4. **Validation** — part registry, solid core connectivity, silhouette round-trip, blueprint coverage, export coverage, BOM reconciliation
5. **Output** — Three.js preview, 5×5 MARD-coded Canvas blueprints, overlay alignment charts, piece-by-piece assembly guide, exploded assembly, PNG / PDF / JSON / CSV

## DepthEstimator

```ts
interface DepthEstimator {
  source: 'heuristic' | 'ml'
  estimate(input: DepthInput): DepthField
}
```

MVP ships `HeuristicDepthEstimator` only. `MlDepthEstimatorPlaceholder` reserves the phase-2 ONNX / transformers.js path and is not required on CPU.

## Workers

`src/workers/pipeline.worker.ts` can run `runPipeline` off the main thread. The UI currently invokes the same pure function so tests and the app share one implementation.

## Coordinates

- Image: x right, y down
- Volume: x columns, y rows, z thickness (0 = back when stacking depth)
- Mode A default stack axis is **depth** (front-to-back), matching Q-version layered figurines
- Optional height axis produces horizontal slices
