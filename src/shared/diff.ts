import type { Profile } from './profile'

export type DiffKind = 'added' | 'changed' | 'removed' | 'reordered' | 'type_changed'
export interface DiffEntry { kind: DiffKind; path: string; label: string; before?: unknown; after?: unknown; secret: boolean; section: string }

const idKeys = ['relationshipId', 'sourceId', 'changeLogId', 'itemId', 'testId', 'proposalId', 'migrationId']
const labels: Record<string, string> = {
  identity: '基本情報', responsibilities: '仕事', personality: '人格', relationships: '関係性', world: '世界観', sources: '情報源', currentContext: '現在の文脈', changeLog: '更新履歴', fieldMetadata: 'フィールドメタデータ', migrationTests: '引っ越しテスト', proposalHistory: '提案履歴',
  name: '名前', position: '役職', organization: '所属', primary: '担当業務', speakingStyle: '話し方', catchphrases: '口癖', description: '説明', careerHistory: '経歴', timeline: '時系列', privateInformation: '非公開情報', hiddenSettings: '隠れた設定'
}
const secretPrefixes = ['/world/privateInformation', '/world/hiddenSettings', '/currentContext/operationNotes', '/currentContext/handoverNotes']

function valueType(value: unknown) { return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value }
function idKey(values: unknown[]) { return idKeys.find((key) => values.some((item) => item && typeof item === 'object' && key in (item as object))) }
function encode(segment: string) { return segment.replaceAll('~', '~0').replaceAll('/', '~1') }
function pathLabel(path: string) { const parts = path.split('/').filter(Boolean); return parts.map((part) => labels[part] || part).join(' › ') || 'プロフィール全体' }
function section(path: string) { const first = path.split('/').filter(Boolean)[0] || 'root'; return labels[first] || first }
function make(kind: DiffKind, path: string, before?: unknown, after?: unknown): DiffEntry { return { kind, path: path || '/', label: pathLabel(path), before, after, secret: secretPrefixes.some((prefix) => path.startsWith(prefix)), section: section(path) } }

export function structuredDiff(before: unknown, after: unknown, path = ''): DiffEntry[] {
  if (Object.is(before, after)) return []
  if (before === undefined) return [make('added', path, undefined, after)]
  if (after === undefined) return [make('removed', path, before, undefined)]
  if (valueType(before) !== valueType(after)) return [make('type_changed', path, before, after)]
  if (Array.isArray(before) && Array.isArray(after)) {
    const key = idKey([...before, ...after])
    if (key) {
      const oldMap = new Map(before.map((value) => [(value as any)?.[key], value])); const newMap = new Map(after.map((value) => [(value as any)?.[key], value])); const output: DiffEntry[] = []
      for (const [id, value] of oldMap) output.push(...structuredDiff(value, newMap.get(id), `${path}/${encode(String(id))}`))
      for (const [id, value] of newMap) if (!oldMap.has(id)) output.push(make('added', `${path}/${encode(String(id))}`, undefined, value))
      const oldOrder = before.map((value: any) => value?.[key]); const newOrder = after.map((value: any) => value?.[key])
      if (oldOrder.length === newOrder.length && oldOrder.every((id) => newMap.has(id)) && JSON.stringify(oldOrder) !== JSON.stringify(newOrder)) output.push(make('reordered', path, oldOrder, newOrder))
      return output
    }
    if (before.length === after.length && before.every((item) => after.some((candidate) => JSON.stringify(candidate) === JSON.stringify(item))) && JSON.stringify(before) !== JSON.stringify(after)) return [make('reordered', path, before, after)]
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [make('changed', path, before, after)]
  }
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    const keys = new Set([...Object.keys(before as object), ...Object.keys(after as object)]); const output: DiffEntry[] = []
    for (const key of keys) output.push(...structuredDiff((before as any)[key], (after as any)[key], `${path}/${encode(key)}`))
    return output
  }
  return [make('changed', path, before, after)]
}

function decode(segment: string) { return segment.replaceAll('~1', '/').replaceAll('~0', '~') }
function findArrayIndex(array: unknown[], segment: string) {
  const numeric = /^\d+$/.test(segment) ? Number(segment) : -1
  if (numeric >= 0 && numeric < array.length) return numeric
  return array.findIndex((item) => item && typeof item === 'object' && idKeys.some((key) => (item as any)[key] === segment))
}

function readPointer(root: any, pointer: string): { exists: boolean; value?: unknown } {
  let current = root
  for (const raw of pointer.split('/').slice(1)) {
    const segment = decode(raw)
    if (Array.isArray(current)) { const index = findArrayIndex(current, segment); if (index < 0) return { exists: false }; current = current[index] }
    else if (current && typeof current === 'object' && segment in current) current = current[segment]
    else return { exists: false }
  }
  return { exists: true, value: structuredClone(current) }
}

function applyPointer(target: any, source: any, pointer: string) {
  const parts = pointer.split('/').slice(1).map(decode); if (!parts.length) return structuredClone(source)
  let targetNode = target; let sourceNode = source
  for (let i = 0; i < parts.length - 1; i++) {
    const segment = parts[i]!
    if (Array.isArray(targetNode)) {
      let index = findArrayIndex(targetNode, segment); const sourceIndex = Array.isArray(sourceNode) ? findArrayIndex(sourceNode, segment) : -1
      if (index < 0 && sourceIndex >= 0) { targetNode.push(structuredClone(sourceNode[sourceIndex])); index = targetNode.length - 1 }
      if (index < 0) return target; targetNode = targetNode[index]; sourceNode = sourceIndex >= 0 ? sourceNode[sourceIndex] : undefined
    } else { if (!(segment in targetNode)) targetNode[segment] = {}; targetNode = targetNode[segment]; sourceNode = sourceNode?.[segment] }
  }
  const leaf = parts.at(-1)!; const sourceValue = readPointer(source, pointer)
  if (Array.isArray(targetNode)) {
    const index = findArrayIndex(targetNode, leaf)
    if (!sourceValue.exists) { if (index >= 0) targetNode.splice(index, 1) }
    else if (index >= 0) targetNode[index] = sourceValue.value
    else targetNode.push(sourceValue.value)
  } else if (!sourceValue.exists) delete targetNode[leaf]
  else targetNode[leaf] = sourceValue.value
  return target
}

export function restoreSelectedFields(current: Profile, source: Profile, paths: string[]): Profile {
  let output: any = structuredClone(current)
  for (const pointer of [...paths].sort((a, b) => a.split('/').length - b.split('/').length)) output = applyPointer(output, source, pointer)
  return output as Profile
}
