import { findComponents, isConnected } from './connectivity.ts'
import { occupiedMask } from './grid.ts'
import { findDuplicateIds, requiredParts } from './registry.ts'
import { reconcileBom } from './bom.ts'
import { projectFrontSilhouette, silhouetteFidelity } from './silhouette.ts'
import { reassemble } from './assembly3d.ts'
import { voxelGatePassed } from './validation.ts'
import type { AssembledModel, Bom, CheckItem, CompletenessReport, Part, QualitySnapshot, ValidationReport } from '../types/project.ts'

function item(id: string, ok: boolean, detail: string, detailEn: string): CheckItem {
  return { id, ok, detail, detailEn }
}

export function verifyCompleteness(
  parts: Part[],
  bom: Bom,
  exportedIds: string[] | null,
  quality?: QualitySnapshot | null,
  assembled?: AssembledModel | null,
  validation?: ValidationReport | null,
): CompletenessReport {
  const required = requiredParts(parts)
  const dups = findDuplicateIds(parts)
  const empty = parts.filter((p) => p.beadCount <= 0)
  const registration: CheckItem[] = [
    item('count', parts.length > 0, `零件总数 ${parts.length}`, `Part count ${parts.length}`),
    item('unique', dups.length === 0, dups.length ? `重复编号 ${dups.join(',')}` : '编号唯一', dups.length ? `Duplicate IDs ${dups.join(',')}` : 'IDs unique'),
    item('empty', empty.length === 0, empty.length ? `空零件 ${empty.map((p) => p.id).join(',')}` : '无空零件', empty.length ? `Empty parts ${empty.map((p) => p.id).join(',')}` : 'No empty parts'),
  ]

  const missingTargets: string[] = []
  const ids = new Set(parts.map((p) => p.id))
  for (const p of parts) {
    for (const c of p.connections) {
      if (!ids.has(c.targetId)) missingTargets.push(`${p.id}->${c.targetId}`)
    }
  }
  const disconnected = parts.filter((p) => p.required && p.beadCount > 0 && !isConnected(p.grid))
  const shatteredCores = parts.filter((p) => p.type === 'layer-plate' && p.beadCount > 0 && !isConnected(p.grid))
  const slotMismatch: string[] = []
  for (const p of parts) {
    for (const c of p.connections.filter((x) => x.type === 'slot-tab' && x.jointId)) {
      const other = parts.find((q) => q.id === c.targetId)
      const back = other?.connections.find((x) => x.jointId === c.jointId)
      if (!back) slotMismatch.push(`${p.id} ${c.jointId}`)
    }
  }
  const connectivity: CheckItem[] = [
    item('connected', disconnected.length === 0, disconnected.length ? `未连通 ${disconnected.map((p) => p.id).join(',')}` : '各零件单板连通', disconnected.length ? `Disconnected ${disconnected.map((p) => p.id).join(',')}` : 'Each plate is connected'),
    item(
      'core-solid',
      shatteredCores.length === 0,
      shatteredCores.length ? `核心层碎裂 ${shatteredCores.map((p) => p.id).join(',')}` : '核心层为连通截面',
      shatteredCores.length ? `Shattered core layers ${shatteredCores.map((p) => p.id).join(',')}` : 'Core layers are connected cross-sections',
    ),
    item('targets', missingTargets.length === 0, missingTargets.length ? `缺失连接目标 ${missingTargets.join(',')}` : '连接目标齐全', missingTargets.length ? `Missing targets ${missingTargets.join(',')}` : 'Connection targets exist'),
    item('slots', slotMismatch.length === 0, slotMismatch.length ? `槽舌编号不一致 ${slotMismatch.join(',')}` : '插槽与插舌编号对应', slotMismatch.length ? `Slot/tab mismatch ${slotMismatch.join(',')}` : 'Slot and tab IDs match'),
  ]

  const missingBlueprint = parts.filter((p) => !p.generated || p.grid.length === 0)
  const missingCodes = parts.filter((p) => p.grid.some((row) => row.some((cell) => cell === '')))
  const generatedRequired = required.filter((p) => p.generated && p.grid.length > 0 && p.beadCount > 0)
  const blueprintCoverage = required.length ? generatedRequired.length / required.length : 0
  const blueprints: CheckItem[] = [
    item('generated', missingBlueprint.length === 0, `已生成图纸 ${parts.filter((p) => p.generated).length}/${parts.length}`, `Blueprints generated ${parts.filter((p) => p.generated).length}/${parts.length}`),
    item('codes', missingCodes.length === 0, missingCodes.length ? '存在缺失色号' : '色号完整', missingCodes.length ? 'Missing color codes' : 'Color codes present'),
    item(
      'blueprint-coverage',
      blueprintCoverage === 1,
      `图纸覆盖率 ${(blueprintCoverage * 100).toFixed(1)}%`,
      `Blueprint coverage ${(blueprintCoverage * 100).toFixed(1)}%`,
    ),
  ]

  const exportVerified = exportedIds !== null
  const exportedSet = new Set(exportedIds ?? [])
  const missingExport = required.filter((p) => !exportedSet.has(p.id))
  const exportedRequiredCount = required.filter((p) => exportedSet.has(p.id)).length
  const exportCoverage = required.length ? exportedRequiredCount / required.length : 0
  const exportInclusion: CheckItem[] = [
    item(
      'coverage',
      exportVerified && missingExport.length === 0,
      !exportVerified
        ? '导出尚未核验，不能记为通过'
        : missingExport.length
          ? `缺失导出 ${missingExport.map((p) => p.id).join(',')}`
          : `必需零件导出 ${required.length}/${required.length}`,
      !exportVerified
        ? 'Export has not been verified and cannot be marked passed'
        : missingExport.length
          ? `Missing export ${missingExport.map((p) => p.id).join(',')}`
          : `Required export ${required.length}/${required.length}`,
    ),
  ]

  const bomCheck = reconcileBom(parts, bom)
  const bomItems: CheckItem[] = [
    item('reconcile', bomCheck.ok, bomCheck.detail, bomCheck.detail),
    item('calibration', true, `校准件豆数 ${bom.calibrationBeads}（不计入成品）`, `Calibration beads ${bom.calibrationBeads} (excluded from model)`),
  ]

  let silhouetteFidelityScore = 0
  const silhouette: CheckItem[] = []
  if (quality) {
    const gridMask = Uint8Array.from(quality.gridMask)
    const projected = projectFrontSilhouette(parts, quality.gridWidth, quality.gridHeight)
    const score = silhouetteFidelity(projected, gridMask)
    silhouetteFidelityScore = score.fidelity
    silhouette.push(
      item(
        'round-trip',
        score.recall >= 0.9 && score.fidelity >= 0.82,
        `轮廓回渲 IoU ${(score.fidelity * 100).toFixed(1)}%，召回 ${(score.recall * 100).toFixed(1)}%，缺失 ${score.missing}，多余 ${score.extra}`,
        `Silhouette round-trip IoU ${(score.fidelity * 100).toFixed(1)}%, recall ${(score.recall * 100).toFixed(1)}%, missing ${score.missing}, extra ${score.extra}`,
      ),
      item(
        'clipped',
        !quality.clippedSilhouette,
        quality.clippedSilhouette ? '前景轮廓贴到裁切边缘，主体可能被裁切' : '前景轮廓未贴裁切边缘',
        quality.clippedSilhouette ? 'Foreground silhouette touches the crop edge' : 'Foreground silhouette stays inside the crop',
      ),
      item(
        'holes',
        quality.interiorHoles === 0,
        quality.interiorHoles ? `前景蒙版仍有 ${quality.interiorHoles} 个内部空洞` : '前景蒙版无内部空洞',
        quality.interiorHoles ? `Foreground mask still has ${quality.interiorHoles} interior holes` : 'Foreground mask has no interior holes',
      ),
    )
  } else {
    silhouette.push(item('round-trip', false, '缺少轮廓回渲对照', 'Silhouette round-trip context missing'))
  }

  const rebuilt = reassemble(parts, assembled ?? null)
  const missingMate = parts.filter((part) => !part.calibration && (part.connections.length === 0 || !part.pose || !part.method))
  const assembly: CheckItem[] = [
    item(
      'collisions',
      rebuilt.collisions.length === 0,
      rebuilt.collisions.length ? `装配碰撞 ${rebuilt.collisions.length} 处` : '装配姿态无豆粒碰撞',
      rebuilt.collisions.length ? `Assembly collisions ${rebuilt.collisions.length}` : 'No bead collisions in the assembled pose',
    ),
    item(
      'mated',
      rebuilt.floating.length === 0 && missingMate.length === 0,
      rebuilt.floating.length || missingMate.length
        ? `未接合零件 ${[...rebuilt.floating, ...missingMate.map((part) => part.id)].join(',')}`
        : '每个零件都与邻件插接、卡槽或叠合',
      rebuilt.floating.length || missingMate.length
        ? `Unmated parts ${[...rebuilt.floating, ...missingMate.map((part) => part.id)].join(',')}`
        : 'Every part mates with a neighbor by peg, slot, or seated face',
    ),
    item('base-under-feet', rebuilt.baseUnderFeet, rebuilt.baseDetail, rebuilt.baseDetailEn),
    item('cog', rebuilt.cogInsideBase, rebuilt.cogDetail, rebuilt.cogDetailEn),
    item('reassembly', rebuilt.unionMatch && rebuilt.duplicates === 0, rebuilt.unionDetail, rebuilt.unionDetailEn),
    item(
      'auxiliaries',
      true,
      parts.some((part) => part.type === 'side-stop' || part.type === 'internal-brace')
        ? '保留的限位条或加强条已按承力需要留下'
        : '已省略左右限位条与内部加强条：不承担头-身-腿-脚竖向载荷，避免额外开槽削弱层板壁厚',
      parts.some((part) => part.type === 'side-stop' || part.type === 'internal-brace')
        ? 'Retained stops or brace were kept for the load path'
        : 'Side stops and internal brace omitted: they do not carry the head-body-leg-foot load, and extra slots would weaken wall thickness',
    ),
    item(
      'depth-estimate',
      true,
      '单图背面、侧面和厚度为估算，不是实测',
      'Single-photo back, side, and thickness are estimates, not measurements',
    ),
  ]
  const reassemblyPassed = assembly.every((check) => check.ok) && rebuilt.ok

  const registrationOk = registration.every((c) => c.ok)
  const connectivityOk = connectivity.every((c) => c.ok)
  const blueprintOk = blueprints.every((c) => c.ok)
  const silhouetteOk = silhouette.every((c) => c.ok)
  const assemblyOk = assembly.every((c) => c.ok) && reassemblyPassed
  const exportOk = exportVerified && missingExport.length === 0
  const bomOk = bomItems.every((c) => c.ok)
  const voxelOk = validation ? voxelGatePassed(validation) : false
  const frontOk = validation ? validation.frontGridMismatch.length === 0 : false
  const integrityPassed = registrationOk && connectivityOk && blueprintOk && bomOk && silhouetteOk && assemblyOk && voxelOk && frontOk
  const complete = integrityPassed && exportOk && exportCoverage === 1

  const manufacturingWarnings: string[] = []
  for (const p of parts) {
    const mask = occupiedMask(p.grid)
    const comps = findComponents(mask, p.width, p.height, false)
    if (comps.length > 1) manufacturingWarnings.push(`${p.id} 存在 ${comps.length} 个连通分量`)
    if (p.unverified) manufacturingWarnings.push(`${p.id} 结构未验证`)
  }
  manufacturingWarnings.push('单图背面、侧面和厚度为估算，不是实测')
  manufacturingWarnings.push('数字回装、碰撞与重心投影已单独核验；实物熨烫公差与真实载荷试验未实物验证')

  const emptyValidation: ValidationReport = {
    missingVoxels: [],
    extraVoxels: [],
    duplicateOwnership: [],
    bomMismatch: 1,
    frontGridMismatch: [],
    physicalVerification: 'PENDING',
    observedCount: 0,
    inferredCount: 0,
    engineeredCount: 0,
    uniqueReassembledVoxels: 0,
    totalBomBeads: 0,
  }

  return {
    validation: validation ?? emptyValidation,
    registration,
    connectivity,
    blueprints,
    exportInclusion,
    bom: bomItems,
    silhouette,
    assembly,
    assemblyParts: rebuilt.parts,
    requiredCount: required.length,
    exportedRequiredCount,
    coverage: exportCoverage,
    blueprintCoverage,
    exportCoverage,
    silhouetteFidelity: silhouetteFidelityScore,
    reassemblyPassed,
    complete,
    integrityPassed,
    exportVerified,
    manufacturingWarnings: [...new Set(manufacturingWarnings)].slice(0, 24),
    physicalVerificationPending: true,
  }
}

export function markExported(parts: Part[], ids: string[]): Part[] {
  const set = new Set(ids)
  return parts.map((p) => ({ ...p, exported: set.has(p.id) }))
}
