import { describe, expect, it } from 'vitest'
import { createProfile, profileSchema } from './profile'
import { migrateProfile } from './migration'

const ids = Array.from({ length: 30 }, (_, index) => `00000000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`)

function legacy() {
  const current = createProfile('2026-08-06T00:00:00.000Z', ids[0]) as any
  current.schemaVersion = '1.0.0'
  current.world.careerHistory = ['edited']
  current.world.timeline = ['2025 opened']
  delete current.fieldMetadata
  delete current.migrationTests
  delete current.proposalHistory
  delete current.healthCheckSettings
  delete current.migrationHistory
  return current
}

describe('Schema migration', () => {
  it('1.0.0を1.4.0へ移行し安定IDと項目を追加する', () => {
    let i = 1
    const migrated = migrateProfile(legacy(), { makeId: () => ids[i++]!, now: '2026-08-06T01:00:00.000Z', backupFile: 'migrations/original.json' })
    expect(profileSchema.parse(migrated.profile).schemaVersion).toBe('1.4.0')
    expect(migrated.profile.world.careerHistory[0]?.itemId).toBeTruthy()
    expect(migrated.profile.fieldMetadata['/personality/speakingStyle']?.sourceType).toBe('migrated')
    expect(migrated.profile.migrationHistory[0]?.backupFile).toBe('migrations/original.json')
  })

  it('現在Schemaへ二重適用しない', () => {
    const result = migrateProfile(createProfile())
    expect(result.requiresMigration).toBe(false)
    expect(result.appliedMigrations).toHaveLength(0)
  })

  it('現在Schemaの空profileIdと日時を取り込み時に補完する', () => {
    const profile = createProfile('2026-08-06T00:00:00.000Z', ids[0]) as any
    profile.profileId = ''
    profile.meta.createdAt = ''
    profile.meta.updatedAt = ''
    const migrated = migrateProfile(profile, { makeId: () => ids[1]!, now: '2026-08-08T12:00:00.000Z' })
    expect(migrated.requiresMigration).toBe(true)
    expect(migrated.profile.profileId).toBe(ids[1])
    expect(migrated.profile.meta.createdAt).toBe('2026-08-08T12:00:00.000Z')
    expect(migrated.profile.meta.updatedAt).toBe('2026-08-08T12:00:00.000Z')
  })

  it('AIが返しがちな1.4.0の管理用項目不足を補完する', () => {
    const profile = createProfile('2026-08-06T00:00:00.000Z', ids[0]) as any
    delete profile.fieldMetadata
    delete profile.migrationTests
    delete profile.proposalHistory
    delete profile.healthCheckSettings
    delete profile.migrationHistory
    profile.world.careerHistory = ['career text']
    profile.world.timeline = ['timeline text']
    const migrated = migrateProfile(profile, { makeId: () => ids[2]!, now: '2026-08-08T12:00:00.000Z' })
    expect(profileSchema.parse(migrated.profile).schemaVersion).toBe('1.4.0')
    expect(migrated.profile.world.careerHistory[0]?.text).toBe('career text')
    expect(migrated.profile.healthCheckSettings.sourceStaleDays).toBe(180)
  })

  it('AI出力に多い空メタ情報・文章配列・dot形式metadataを補正する', () => {
    const profile = createProfile('2026-08-06T00:00:00.000Z', ids[0]) as any
    profile.profileId = ''
    profile.meta.profileVersion = ''
    profile.meta.createdAt = ''
    profile.meta.updatedAt = ''
    profile.meta.status = ''
    profile.relationships = ['所長との関係メモ']
    profile.sources = ['AI社員プロフィール.txt']
    profile.fieldMetadata = { 'identity.name': { sourceType: 'imported_markdown', reviewStatus: 'needs_review' } }
    const migrated = migrateProfile(profile, { makeId: () => ids[3]!, now: '2026-08-08T12:00:00.000Z' })
    expect(profileSchema.parse(migrated.profile).schemaVersion).toBe('1.4.0')
    expect(migrated.profile.meta.profileVersion).toBe('1.0.0')
    expect(migrated.profile.meta.status).toBe('draft')
    expect(migrated.profile.relationships[0]?.description).toBe('所長との関係メモ')
    expect(migrated.profile.sources[0]?.location).toBe('AI社員プロフィール.txt')
    expect(migrated.profile.fieldMetadata['/identity/name']?.sourceType).toBe('imported_markdown')
  })

  it('不完全な1.4.0は自動移行対象外ではなく検証エラーとして説明する', () => {
    const broken = createProfile('2026-08-06T00:00:00.000Z', ids[0]) as any
    broken.identity.name = 123
    expect(() => migrateProfile(broken)).toThrow('Schema 1.4.0 のJSONとして読み込めません')
  })

  it('不正な旧データを拒否する', () => {
    const broken = legacy()
    delete broken.personality
    expect(() => migrateProfile(broken)).toThrow('必須構造')
  })
})
