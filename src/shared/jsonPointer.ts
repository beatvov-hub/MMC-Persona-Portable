export type PointerOperation = 'add' | 'replace' | 'remove'

export const STABLE_ID_KEYS = ['relationshipId', 'sourceId', 'changeLogId', 'itemId', 'testId', 'proposalId', 'migrationId'] as const
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor'])
const MAX_ARRAY_INDEX = 1_000_000

function decodeSegment(segment: string) {
  if (/~(?![01])/u.test(segment)) throw new Error('JSON Pointerのエスケープが不正です。')
  return segment.replaceAll('~1', '/').replaceAll('~0', '~')
}

export function parseAndValidatePointer(pointer: string, options: { allowRoot?: boolean } = {}): string[] {
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) throw new Error('JSON Pointer形式のフィールドパスが必要です。')
  if (pointer === '/') {
    if (options.allowRoot) return []
    throw new Error('JSON Pointerに空のセグメントは使用できません。')
  }
  const segments = pointer.slice(1).split('/').map(decodeSegment)
  if (segments.some((segment) => segment.length === 0)) throw new Error('JSON Pointerに空のセグメントは使用できません。')
  if (segments.some((segment) => FORBIDDEN_SEGMENTS.has(segment))) throw new Error('危険なJSON Pointerセグメントが含まれています。')
  return segments
}

export function isSafeJsonPointer(pointer: string) {
  try { return !parseAndValidatePointer(pointer).includes('-') } catch { return false }
}

function stableIndex(array: unknown[], segment: string) {
  return array.findIndex((item) => item !== null && typeof item === 'object' && STABLE_ID_KEYS.some((key) => Object.hasOwn(item, key) && (item as Record<string, unknown>)[key] === segment))
}

function numericIndex(segment: string) {
  if (!/^(?:0|[1-9]\d*)$/u.test(segment)) return null
  const index = Number(segment)
  if (!Number.isSafeInteger(index) || index > MAX_ARRAY_INDEX) throw new Error('配列インデックスが大きすぎます。')
  return index
}

function existingArrayIndex(array: unknown[], segment: string) {
  if (segment === '-') throw new Error('配列末尾記号「-」はadd操作だけで使用できます。')
  const numeric = numericIndex(segment)
  if (numeric !== null) {
    if (numeric >= array.length) throw new Error('配列インデックスが範囲外です。')
    return numeric
  }
  const stable = stableIndex(array, segment)
  if (stable < 0) return null
  return stable
}

function traverseOwn(root: unknown, segments: string[]) {
  let current: unknown = root
  for (const segment of segments) {
    if (Array.isArray(current)) {
      const index = existingArrayIndex(current, segment)
      if (index === null) return { exists: false as const }
      current = current[index]
    } else if (current !== null && typeof current === 'object') {
      if (!Object.hasOwn(current, segment)) return { exists: false as const }
      current = (current as Record<string, unknown>)[segment]
    } else return { exists: false as const }
  }
  return { exists: true as const, value: current }
}

export function getOwnPointerValue(root: unknown, pointer: string): { exists: boolean; value?: unknown } {
  const result = traverseOwn(root, parseAndValidatePointer(pointer))
  return result.exists ? { exists: true, value: result.value } : { exists: false }
}

function parentForMutation(root: unknown, segments: string[]) {
  if (root === null || typeof root !== 'object') throw new Error('JSON Pointerの対象がオブジェクトではありません。')
  let current: unknown = root
  for (const segment of segments.slice(0, -1)) {
    if (Array.isArray(current)) {
      const index = existingArrayIndex(current, segment)
      if (index === null) throw new Error('対象配列要素が見つかりません。')
      current = current[index]
    } else if (current !== null && typeof current === 'object') {
      if (!Object.hasOwn(current, segment)) throw new Error('JSON Pointerの途中の項目が存在しません。')
      current = (current as Record<string, unknown>)[segment]
    } else throw new Error('JSON Pointerの途中の項目を辿れません。')
  }
  if (current === null || typeof current !== 'object') throw new Error('JSON Pointerの親項目がオブジェクトではありません。')
  return current as Record<string, unknown> | unknown[]
}

export function setOwnPointerValue(root: unknown, pointer: string, value: unknown, operation: Exclude<PointerOperation, 'remove'> = 'replace') {
  const segments = parseAndValidatePointer(pointer)
  const parent = parentForMutation(root, segments)
  const leaf = segments.at(-1)!
  const cloned = structuredClone(value)
  if (Array.isArray(parent)) {
    if (operation === 'add') {
      if (leaf === '-') { parent.push(cloned); return }
      const numeric = numericIndex(leaf)
      if (numeric !== null) {
        if (numeric > parent.length) throw new Error('配列インデックスが範囲外です。')
        parent.splice(numeric, 0, cloned); return
      }
      if (stableIndex(parent, leaf) >= 0) throw new Error('既存の配列要素にはaddできません。')
      parent.push(cloned); return
    }
    const index = existingArrayIndex(parent, leaf)
    if (index === null) throw new Error('対象配列要素が見つかりません。')
    parent[index] = cloned; return
  }
  if (operation === 'add') {
    if (Object.hasOwn(parent, leaf)) {
      const existing = parent[leaf]
      if (!Array.isArray(existing)) throw new Error('既存の非配列項目にはaddできません。replaceを使用してください。')
      existing.push(cloned); return
    }
    parent[leaf] = cloned; return
  }
  if (!Object.hasOwn(parent, leaf)) throw new Error('置換対象の項目が存在しません。')
  parent[leaf] = cloned
}

export function removeOwnPointerValue(root: unknown, pointer: string, options: { preserveShape?: boolean } = {}) {
  const segments = parseAndValidatePointer(pointer)
  const existing = traverseOwn(root, segments)
  if (!existing.exists) return
  const parent = parentForMutation(root, segments)
  const leaf = segments.at(-1)!
  if (Array.isArray(parent)) {
    const index = existingArrayIndex(parent, leaf)
    if (index === null) throw new Error('削除対象の配列要素が見つかりません。')
    parent.splice(index, 1); return
  }
  if (!Object.hasOwn(parent, leaf)) return
  if (!options.preserveShape) { delete parent[leaf]; return }
  const current = parent[leaf]
  if (typeof current === 'string') parent[leaf] = ''
  else if (Array.isArray(current)) parent[leaf] = []
  else if (typeof current === 'boolean') parent[leaf] = false
  else if (typeof current === 'number') parent[leaf] = 0
  else delete parent[leaf]
}
