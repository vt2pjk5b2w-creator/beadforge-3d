import type { Part } from '../types/project.ts'

export function assignStableIds(parts: Part[]): Part[] {
  const idMap = new Map<string, string>()
  const next = parts.map((part, i) => {
    const id = `P${String(i + 1).padStart(2, '0')}`
    idMap.set(part.id, id)
    return { ...part, id }
  })
  return next.map((part) => ({
    ...part,
    connections: part.connections.map((c) => ({
      ...c,
      targetId: idMap.get(c.targetId) ?? c.targetId,
    })),
  }))
}

export function findDuplicateIds(parts: Part[]): string[] {
  const seen = new Set<string>()
  const dup: string[] = []
  for (const p of parts) {
    if (seen.has(p.id)) dup.push(p.id)
    seen.add(p.id)
  }
  return dup
}

export function requiredParts(parts: Part[]): Part[] {
  return parts.filter((p) => p.required)
}
