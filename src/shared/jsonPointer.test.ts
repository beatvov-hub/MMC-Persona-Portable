import { describe, expect, it } from 'vitest'
import { getOwnPointerValue, isSafeJsonPointer, parseAndValidatePointer, removeOwnPointerValue, setOwnPointerValue } from './jsonPointer'

describe('安全なJSON Pointer', () => {
  const dangerous = ['/__proto__/polluted', '/constructor/prototype/toString', '/prototype/example', '/personality/__proto__/x']

  it.each(dangerous)('危険セグメントを読み書き削除で拒否する: %s', (pointer) => {
    const value = { personality: { speakingStyle: '丁寧' } }
    expect(() => getOwnPointerValue(value, pointer)).toThrow('危険なJSON Pointer')
    expect(() => setOwnPointerValue(value, pointer, 'x')).toThrow('危険なJSON Pointer')
    expect(() => removeOwnPointerValue(value, pointer)).toThrow('危険なJSON Pointer')
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
    expect(Object.prototype.toString).toBeTypeOf('function')
  })

  it('継承プロパティを辿らない', () => {
    const inherited = Object.create({ secret: { value: 1 } })
    expect(getOwnPointerValue(inherited, '/secret/value')).toEqual({ exists: false })
    expect(() => setOwnPointerValue(inherited, '/secret/value', 2)).toThrow('途中の項目が存在しません')
  })

  it('不正エスケープと空セグメントを拒否する', () => {
    expect(() => parseAndValidatePointer('/identity/~2name')).toThrow('エスケープ')
    expect(() => parseAndValidatePointer('/identity//name')).toThrow('空のセグメント')
  })

  it('配列の範囲外・巨大index・removeでの末尾記号を拒否する', () => {
    const value = { items: ['a'] }
    expect(() => getOwnPointerValue(value, '/items/2')).toThrow('範囲外')
    expect(() => getOwnPointerValue(value, '/items/999999999999999999999')).toThrow('大きすぎ')
    expect(() => removeOwnPointerValue(value, '/items/-')).toThrow('add操作だけ')
  })

  it('通常のown propertyとadd末尾記号を処理する', () => {
    const value = { items: ['a'], nested: { text: 'old' } }
    expect(getOwnPointerValue(value, '/nested/text')).toEqual({ exists: true, value: 'old' })
    setOwnPointerValue(value, '/nested/text', 'new')
    setOwnPointerValue(value, '/items/-', 'b', 'add')
    expect(value).toEqual({ items: ['a', 'b'], nested: { text: 'new' } })
    expect(isSafeJsonPointer('/items/-')).toBe(false)
  })
})
