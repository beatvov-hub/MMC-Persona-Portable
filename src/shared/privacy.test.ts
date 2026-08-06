import { describe, expect, it } from 'vitest'
import { createProfile, defaultFieldMetadata } from './profile'
import { privacySummary, sanitizeForExport } from './privacy'

describe('fieldMetadataと公開範囲', () => {
  it('公開範囲を保持しnever_exportを全出力から除外する', () => {
    const p = createProfile(); p.personality.speakingStyle = '秘密の話し方'; p.fieldMetadata['/personality/speakingStyle'] = { ...defaultFieldMetadata('never_export') }
    const output = sanitizeForExport(p, 'persona_pack', true)
    expect(output.personality.speakingStyle).toBe(''); expect(output.fieldMetadata['/personality/speakingStyle']).toBeUndefined()
  })
  it('Web向けはpublicだけを残して非公開情報源を除外する', () => {
    const p = createProfile(); p.identity.name = '公開名'; p.personality.summary = '社内説明';
    p.fieldMetadata['/identity/name'] = defaultFieldMetadata('public'); p.fieldMetadata['/personality/summary'] = defaultFieldMetadata('internal')
    p.sources.push({ sourceId: crypto.randomUUID(), name: '内部資料', type: 'local_file', location: '', purpose: '', priority: 3, reliability: 3, updateFrequency: '', lastCheckedAt: '', notes: '', isPublic: false, isCanonical: false })
    const output = sanitizeForExport(p, 'web'); expect(output.identity.name).toBe('公開名'); expect(output.personality.summary).toBe(''); expect(output.sources).toHaveLength(0)
  })
  it('プライバシー件数だけを報告し秘密本文を含めない', () => { const p = createProfile(); p.fieldMetadata['/world/privateInformation'] = defaultFieldMetadata('confidential'); const report = privacySummary(p, 'persona_pack'); expect(report.confidentialCount).toBe(1); expect(JSON.stringify(report)).not.toContain('秘密本文') })
  it('メタデータ未設定でも非公開情報と隠れた設定を安全側で除外する', () => { const p = createProfile(); p.world.privateInformation = ['秘密本文']; p.world.hiddenSettings = ['秘密設定']; const safe = sanitizeForExport(p, 'json', false); expect(safe.world.privateInformation).toEqual([]); expect(safe.world.hiddenSettings).toEqual([]); const included = sanitizeForExport(p, 'persona_pack', true); expect(included.world.privateInformation).toEqual(['秘密本文']) })
  it('危険なfieldMetadataパスを出力処理で拒否する', () => {
    const p = createProfile(); p.fieldMetadata['/constructor/prototype/toString'] = defaultFieldMetadata('never_export')
    expect(() => sanitizeForExport(p, 'persona_pack')).toThrow('危険なJSON Pointer')
    expect(Object.prototype.toString).toBeTypeOf('function')
  })
  it('削除済み項目を指す安全な古いmetadataは出力を妨げない', () => {
    const p = createProfile(); p.fieldMetadata[`/sources/${crypto.randomUUID()}/notes`] = defaultFieldMetadata('never_export')
    expect(() => sanitizeForExport(p, 'persona_pack')).not.toThrow()
  })
})
