import type { MeshPipelineResult } from './types.ts'

export function meshReportText(result: MeshPipelineResult, lang: 'zh' | 'en'): string {
  const zh = lang === 'zh'
  const health = result.health
  const lines = [
    zh ? '报告 A · 数字回拼可逆性校验' : 'Report A · Digital reassembly reversibility',
    `missing=${result.reassembly.missing.length} extra=${result.reassembly.extra.length} duplicate=${result.reassembly.duplicate.length} colorMismatch=${result.reassembly.colorMismatch.length} layerMismatch=${result.reassembly.layerMismatch.length} bomMismatch=${result.reassembly.bomMismatch}`,
    `bodyBeads=${result.reassembly.bodyBeads} reassembledBeads=${result.reassembly.reassembledBeads} passed=${result.reassembly.passed}`,
    '',
    zh ? '报告 B · 物理可制造性检查' : 'Report B · Physical manufacturability',
    `passed=${result.manufacturability.passed} issues=${result.manufacturability.issues.length}`,
    ...result.manufacturability.layerContact.map(
      (layer) => `layer ${layer.layer}: beads=${layer.beads} supported=${layer.supported} contact=${(layer.contactRatio * 100).toFixed(1)}%`,
    ),
    ...result.manufacturability.issues.slice(0, 40).map((issue) => `${issue.kind} L${issue.layer} (${issue.x},${issue.y}) ${zh ? issue.detail : issue.detailEn}`),
    '',
    zh ? '网格体检' : 'Mesh health',
    `closed=${health.closed} watertight=${health.watertight} boundaryEdges=${health.boundaryEdges} nonManifoldEdges=${health.nonManifoldEdges} inconsistentNormalEdges=${health.inconsistentNormalEdges} selfIntersectionPairs=${health.selfIntersectionPairs}`,
    `bbox=${health.bbox.size.x.toFixed(3)} x ${health.bbox.size.y.toFixed(3)} x ${health.bbox.size.z.toFixed(3)}`,
    ...(zh ? health.notes : health.notesEn),
    '',
    zh ? '体素占据' : 'Voxel occupancy',
    zh ? result.occupancyRule : result.occupancyRuleEn,
    `voxelSize=${result.voxelSize.toFixed(4)} grid=${result.gridSize.x}x${result.gridSize.y}x${result.gridSize.z}`,
    `material=${result.materialCount} cavity=${result.cavityCount} exterior=${result.exteriorCount}`,
    zh ? result.thinWallDetail : result.thinWallDetailEn,
    '',
    zh ? '颜色量化' : 'Color quantization',
    zh ? result.color.note : result.color.noteEn,
    `meanDeltaE=${result.color.meanDeltaE.toFixed(2)} maxDeltaE=${result.color.maxDeltaE.toFixed(2)} meanRGB=${result.color.meanRgbDistance.toFixed(2)} maxRGB=${result.color.maxRgbDistance.toFixed(2)} exactMatchClaimed=${result.color.exactMatchClaimed}`,
    `engineeredSupports=${result.engineeredVoxels.length}`,
    zh ? '本体与 ENGINEERED 支撑件分开记录。本次未把支撑件写入本体体素。' : 'Body voxels and ENGINEERED supports are recorded separately. Supports were not written into the body voxels.',
  ]
  return lines.join('\n')
}

export function meshBomCsv(result: MeshPipelineResult): string {
  const counts: Record<string, number> = {}
  for (const voxel of result.bodyVoxels) counts[voxel.colorId] = (counts[voxel.colorId] ?? 0) + 1
  const rows = ['code,count,source']
  for (const [code, count] of Object.entries(counts).sort((a, b) => b[1] - a[1])) rows.push(`${code},${count},MODEL`)
  rows.push(`MODEL_TOTAL,${result.bodyVoxels.length},MODEL`)
  rows.push(`ENGINEERED_TOTAL,${result.engineeredVoxels.length},ENGINEERED`)
  return rows.join('\n')
}
