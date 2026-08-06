import { describe, expect, it } from 'vitest'
import { createProfile } from './profile'
import { restoreSelectedFields, structuredDiff } from './diff'

describe('構造化差分と部分復元', () => {
  it('追加・変更・削除・型変更を検出する', () => {
    const diff = structuredDiff({ a: 1, b: 'old', c: true, e: 'text' }, { a: 2, c: true, d: 3, e: [] })
    expect(diff.map((item) => item.kind)).toEqual(expect.arrayContaining(['changed', 'removed', 'added', 'type_changed']))
  })
  it('安定IDで同一要素を識別し並べ替えを検出する', () => {
    const a = { relationshipId: 'id-a', description: 'old' }, b = { relationshipId: 'id-b', description: 'same' }
    const diff = structuredDiff([a, b], [b, { ...a, description: 'new' }], '/relationships')
    expect(diff.some((item) => item.kind === 'reordered')).toBe(true); expect(diff.some((item) => item.path === '/relationships/id-a/description')).toBe(true)
  })
  it('指定フィールドだけ過去値へ戻す', () => {
    const old = createProfile(); old.personality.speakingStyle = '丁寧'; old.identity.position = '編集者'
    const current = structuredClone(old); current.personality.speakingStyle = '簡潔'; current.identity.position = 'CTO'
    const restored = restoreSelectedFields(current, old, ['/personality/speakingStyle'])
    expect(restored.personality.speakingStyle).toBe('丁寧'); expect(restored.identity.position).toBe('CTO')
  })
  it('部分復元で危険なPointerと配列範囲外を拒否する', () => {
    const current = createProfile(); const source = structuredClone(current)
    expect(() => restoreSelectedFields(current, source, ['/constructor/prototype/toString'])).toThrow('危険なJSON Pointer')
    expect(() => restoreSelectedFields(current, source, ['/sources/999999999999999999999'])).toThrow('大きすぎ')
  })
})
