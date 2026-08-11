import { describe, expect, it } from 'vitest'
import { createProfile, profileSchema } from './profile'
import { migrateProfile } from './migration'

const ids = Array.from({ length: 20 }, (_, index) => `00000000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`)

function legacy() {
  const current = createProfile('2026-08-06T00:00:00.000Z', ids[0]) as any
  current.schemaVersion = '1.0.0'; current.world.careerHistory = ['編集者']; current.world.timeline = ['2025年 配属']
  delete current.fieldMetadata; delete current.migrationTests; delete current.proposalHistory; delete current.healthCheckSettings; delete current.migrationHistory
  return current
}

describe('Schema migration', () => {
  it('1.0.0を1.4.0へ移行し安定IDと領域を追加する', () => {
    let i = 1; const migrated = migrateProfile(legacy(), { makeId: () => ids[i++]!, now: '2026-08-06T01:00:00.000Z', backupFile: 'migrations/original.json' })
    expect(profileSchema.parse(migrated.profile).schemaVersion).toBe('1.4.0')
    expect(migrated.profile.world.careerHistory[0]?.itemId).toBeTruthy(); expect(migrated.profile.fieldMetadata['/personality/speakingStyle']?.sourceType).toBe('migrated')
    expect(migrated.profile.migrationHistory[0]?.backupFile).toBe('migrations/original.json')
  })
  it('現在Schemaへ二重適用しない', () => { const result = migrateProfile(createProfile()); expect(result.requiresMigration).toBe(false); expect(result.appliedMigrations).toHaveLength(0) })
  it('現行Schemaの空profileIdと日時を取り込み時に補完する', () => {
    const profile = createProfile('2026-08-06T00:00:00.000Z', ids[0]) as any
    profile.profileId = ''; profile.meta.createdAt = ''; profile.meta.updatedAt = ''
    const migrated = migrateProfile(profile, { makeId: () => ids[1]!, now: '2026-08-08T12:00:00.000Z' })
    expect(migrated.requiresMigration).toBe(true)
    expect(migrated.profile.profileId).toBe(ids[1])
    expect(migrated.profile.meta.createdAt).toBe('2026-08-08T12:00:00.000Z')
    expect(migrated.profile.meta.updatedAt).toBe('2026-08-08T12:00:00.000Z')
    expect(migrated.warnings).toEqual(expect.arrayContaining(['profileIdに安定IDを追加しました。', 'createdAtに現在日時を追加しました。', 'updatedAtに現在日時を追加しました。']))
  })
  it('不正な旧データを拒否する', () => { const broken = legacy(); delete broken.personality; expect(() => migrateProfile(broken)).toThrow('必須構造') })
})
