# P0 verification report

Phase P0 covers GLB / STL / OBJ import, Three.js inspection, and the unified voxel schema. This report records import compatibility, preview checks, voxel counts, and coordinate consistency. It does not claim manufacturing or restoration accuracy.

## Import compatibility

Three.js `GLTFLoader`, `STLLoader`, and `OBJLoader` imported the cube fixtures in `public/p0/`.

| Format | Vertices | Faces | Bounding dimensions | Color source |
| --- | ---: | ---: | --- | --- |
| GLB | 8 | 12 | 1.000 x 1.000 x 1.000 | material |
| STL | 8 | 12 | 1.000 x 1.000 x 1.000 | none |
| OBJ | 8 | 12 | 1.000 x 1.000 x 1.000 | vertex |

Normalized preview bounds for all three formats: centered on X/Z, standing on Y=0, longest axis scaled to 2.

## Preview verification

The imported GLB cube stood in the Three.js viewport with orbit and zoom. Mesh stats showed format, vertex count, face count, and bounding dimensions. The same inspection path rendered STL and OBJ cubes.

After voxelizing the GLB at longest-axis resolution 32, the voxel viewport showed a 32 x 32 x 32 solid with `geometryStatus=INFERRED`.

A precomputed unified `voxel_model` JSON imported directly into the voxel preview: `dimensions=2 x 2 x 2`, `voxelCount=3`, `geometryStatus=INFERRED`, observed colors 2, inferred colors 1.

## Voxel count and coordinate consistency

Voxelization at resolution 32, measured for GLB, STL, and OBJ:

| Format | Dimensions [W, H, D] | voxelCount | Pitch | Out-of-bounds voxels | Observed colors | Inferred colors | geometryStatus |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| GLB | 32 x 32 x 32 | 32768 | 0.03125 | 0 | 2977 | 29791 | INFERRED |
| STL | 32 x 32 x 32 | 32768 | 0.03125 | 0 | 0 | 32768 | INFERRED |
| OBJ | 32 x 32 x 32 | 32768 | 0.03125 | 0 | 2977 | 29791 | INFERRED |

Every occupied voxel coordinate satisfied `0 <= x < W`, `0 <= y < H`, and `0 <= z < D`. `voxelCount` matched the occupied voxel list.

## Provenance

Mesh voxel occupancy is a discretization of the imported surface, so `geometryStatus` stays `INFERRED`. Surface colors sampled from GLB material or OBJ vertex color may be `OBSERVED`. Interior fill is `INFERRED`. The STL cube has no mesh color, so every voxel color stays `INFERRED`. Imported JSON cannot upgrade inferred labels to `OBSERVED`.

## Tests and build

- `npm test`: 11 files, 43 tests passed, including P0 import/normalize/voxel checks and the locked Phase 2A 50% / Phase 2B 5x5 estimation settings.
- `npm run lint`: passed.
- `npm run build`: passed.

Phase 2A occupancy and Phase 2B 5x5 sampling scripts were left unchanged.
