import { describe, expect, it } from 'vitest'
import { createProfile } from '../shared/profile'
import { isDuplicateProfile, parseImportedProfile } from './importProfile'

describe('JSONインポート', () => {
  it('正常なJSONを読み込む', () => { expect(parseImportedProfile(JSON.stringify(createProfile())).profile.schemaVersion).toBe('1.4.0') })
  it('壊れたJSONを安全に拒否する', () => { expect(() => parseImportedProfile('{oops')).toThrow('JSONを解析できません') })
  it('Windows由来のCRLF JSONをUTF-8として読み込む', () => { const raw = JSON.stringify(createProfile(), null, 2).replaceAll('\n', '\r\n'); expect(parseImportedProfile(raw).profile.schemaVersion).toBe('1.4.0') })
  it('重複profileIdを検出する', () => {
    const id = '00000000-0000-4000-8000-000000000005'; const profile = createProfile('2026-08-06T00:00:00.000Z', id)
    expect(isDuplicateProfile(profile, [{ profileId: id }])).toBe(true)
  })
})
