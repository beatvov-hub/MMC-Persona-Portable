import type { Profile } from './profile'
import { getOwnPointerValue, parseAndValidatePointer, removeOwnPointerValue, setOwnPointerValue, STABLE_ID_KEYS } from './jsonPointer'

export type DiffKind = 'added' | 'changed' | 'removed' | 'reordered' | 'type_changed'
export interface DiffEntry { kind: DiffKind; path: string; label: string; before?: unknown; after?: unknown; secret: boolean; section: string }

const idKeys = [...STABLE_ID_KEYS]
const labels: Record<string, string> = {
  identity: '基本情報', responsibilities: '仕事', personality: '人格', relationships: '関係性', world: '世界観', sources: '情報源', currentContext: '現在の文脈', changeLog: '更新履歴', fieldMetadata: 'フィールドメタデータ', migrationTests: '引っ越しテスト', proposalHistory: '提案履歴',
  name: '名前', position: '役職', organization: '所属', primary: '担当業務', speakingStyle: '話し方', catchphrases: '口癖', description: '説明', careerHistory: '経歴', timeline: '時系列', privateInformation: '非公開情報', hiddenSettings: '隠れた設定'
}
const secretPrefixes = ['/world/privateInformation', '/world/hiddenSettings', '/currentContext/operationNotes', '/currentContext/handoverNotes']

function valueType(value: unknown) { return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value }
function idKey(values: unknown[]) { return idKeys.find((key) => values.some((item) => item && typeof item === 'object' && Object.hasOwn(item, key))) }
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

export function restoreSelectedFields(current: Profile, source: Profile, paths: string[]): Profile {
  let output: Profile = structuredClone(current)
  for (const pointer of [...paths].sort((a, b) => a.split('/').length - b.split('/').length)) {
    const parts = parseAndValidatePointer(pointer, { allowRoot: true })
    if (!parts.length) { output = structuredClone(source); continue }
    const sourceValue = getOwnPointerValue(source, pointer)
    const currentValue = getOwnPointerValue(output, pointer)
    if (!sourceValue.exists) {
      if (currentValue.exists) removeOwnPointerValue(output, pointer)
    } else setOwnPointerValue(output, pointer, sourceValue.value, currentValue.exists ? 'replace' : 'add')
  }
  return output
}
