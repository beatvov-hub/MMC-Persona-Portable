import { describe, expect, it } from 'vitest'
import { createProfile, missingRequired, profileSchema } from './profile'

describe('profileSchema', () => {
  it('正常なプロフィールと配列項目を検証できる', () => {
    const profile = createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000001')
    profile.responsibilities.primary = ['プロフィールを管理する']
    profile.personality.values = ['正本を尊重する']
    expect(profileSchema.parse(profile).responsibilities.primary).toEqual(['プロフィールを管理する'])
  })

  it('必須構造がないJSONを拒否する', () => {
    expect(profileSchema.safeParse({ schemaVersion: '1.0.0' }).success).toBe(false)
  })

  it('未知フィールドを保持する', () => {
    const profile = { ...createProfile(), futureField: { enabled: true } }
    expect((profileSchema.parse(profile) as Record<string, unknown>).futureField).toEqual({ enabled: true })
  })

  it('必須項目の不足と該当タブを返す', () => {
    const missing = missingRequired(createProfile())
    expect(missing.some((item) => item.label === '名前' && item.tab === '基本情報')).toBe(true)
    expect(missing.some((item) => item.label === '話し方' && item.tab === '人格')).toBe(true)
  })
})
