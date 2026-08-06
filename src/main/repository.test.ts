import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createProfile } from '../shared/profile'

let workspace = ''
vi.mock('./workspace', async () => {
  const safety = await import('./pathSafety')
  return { requireWorkspace: async () => workspace, safeChild: safety.safeChild }
})
import { inspectProfile, listHistory, migrateStoredProfile, readProfile, restoreProfile, saveProfile } from './repository'

describe('プロフィール保存', () => {
  beforeEach(async () => { workspace = await mkdtemp(path.join(os.tmpdir(), 'mmc-persona-test-')) })
  afterEach(async () => { await rm(workspace, { recursive: true, force: true }) })

  it('新規プロフィールを保存して再読込できる', async () => {
    const id = '00000000-0000-4000-8000-000000000006'; const saved = await saveProfile({ profile: createProfile('2026-08-06T00:00:00.000Z', id) })
    expect((await readProfile(saved.profileId)).profileId).toBe(id)
  })

  it('更新前JSONを履歴へ残し、VersionとchangeLogを更新する', async () => {
    const first = await saveProfile({ profile: createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000007') })
    first.meta.profileVersion = '1.1.0'; first.meta.updateReason = '役割を更新'; first.identity.position = '案内役'
    const second = await saveProfile({ profile: first, expectedUpdatedAt: first.meta.updatedAt, changeSummary: '役職を追加', changedSections: ['基本情報'] })
    expect(second.meta.profileVersion).toBe('1.1.0'); expect(second.changeLog.at(-1)?.summary).toBe('役職を追加')
    const history = await listHistory(second.profileId); expect(history).toHaveLength(1); expect(history[0]?.version).toBe('1.0.0')
    const raw = await readFile(path.join(workspace, 'profiles', second.profileId, 'profile.json'), 'utf8'); expect(raw.endsWith('\n')).toBe(true)
  })

  it('同じVersionの上書きを警告する', async () => {
    const first = await saveProfile({ profile: createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000008') })
    await expect(saveProfile({ profile: first, expectedUpdatedAt: first.meta.updatedAt })).rejects.toThrow('VERSION_DUPLICATE')
    expect(await readdir(path.join(workspace, 'profiles', first.profileId))).toContain('profile.json')
  })

  it('読込後の外部変更を検出して正本を上書きしない', async () => {
    const saved = await saveProfile({ profile: createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000009') })
    const loaded = await readProfile(saved.profileId)
    const file = path.join(workspace, 'profiles', saved.profileId, 'profile.json'); const raw = await readFile(file, 'utf8')
    await writeFile(file, raw.replace('"name": ""', '"name": "外部編集"'), 'utf8')
    loaded.meta.profileVersion = '1.1.0'
    await expect(saveProfile({ profile: loaded, expectedUpdatedAt: loaded.meta.updatedAt })).rejects.toThrow('外部変更')
    expect(await readFile(file, 'utf8')).toContain('外部編集')
  })

  it('旧Schemaを確認後に移行し、元JSONをバックアップする', async () => {
    const current = createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000010') as any
    current.schemaVersion = '1.0.0'; current.world.careerHistory = ['旧経歴']; current.world.timeline = []
    delete current.fieldMetadata; delete current.migrationTests; delete current.proposalHistory; delete current.healthCheckSettings; delete current.migrationHistory
    const dir = path.join(workspace, 'profiles', current.profileId); await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'profile.json'), JSON.stringify(current, null, 2), 'utf8')
    expect((await inspectProfile(current.profileId)).requiresMigration).toBe(true)
    const migrated = await migrateStoredProfile(current.profileId); expect(migrated.profile.schemaVersion).toBe('1.4.0')
    expect((await readdir(path.join(workspace, 'migrations'))).length).toBe(1); expect((await inspectProfile(current.profileId)).requiresMigration).toBe(false)
  })

  it('過去版の全体復元前に現在版を履歴へ残し復元元を記録する', async () => {
    const first = createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000011'); first.identity.position = '編集者'
    const saved = await saveProfile({ profile: first }); saved.meta.profileVersion = '1.1.0'; saved.meta.updateReason = '昇格'; saved.identity.position = '主任'
    const current = await saveProfile({ profile: saved, expectedUpdatedAt: saved.meta.updatedAt }); const history = await listHistory(current.profileId)
    const restored = await restoreProfile({ profileId: current.profileId, historyFile: history[0]!.fileName, newVersion: '1.2.0', reason: '以前の役割へ復元', restoredBy: 'director' })
    expect(restored.identity.position).toBe('編集者'); expect(restored.changeLog.at(-1)?.restoreSourceVersion).toBe('1.0.0'); expect((await listHistory(current.profileId)).length).toBe(2)
    expect(restored.changeLog.slice(0, -1)).toEqual(current.changeLog)
    expect(restored.changeLog.at(-1)).toMatchObject({ operation: 'restore', restoredFromVersion: '1.0.0', previousCurrentVersion: '1.1.0', restoreSourceFile: history[0]!.fileName, restoreTarget: 'プロフィール本文全体', changedBy: 'director' })
  })

  it('複数Version後に初版へ復元しても中間changeLogをすべて維持する', async () => {
    let current = await saveProfile({ profile: createProfile('2026-08-06T00:00:00.000Z', '00000000-0000-4000-8000-000000000012') })
    current.identity.position = 'v1.0の役割'
    for (const version of ['1.1.0', '1.2.0', '1.3.0', '1.4.0']) {
      current.meta.profileVersion = version; current.meta.updateReason = `${version}へ更新`; current.identity.position = `${version}の役割`
      current = await saveProfile({ profile: current, expectedUpdatedAt: current.meta.updatedAt })
    }
    const history = await listHistory(current.profileId); const initial = history.find((entry) => entry.version === '1.0.0')!
    const restored = await restoreProfile({ profileId: current.profileId, historyFile: initial.fileName, newVersion: '1.4.1', reason: '初版の人格へ全体復元', restoredBy: 'auditor' })
    expect(restored.identity.position).toBe('')
    expect(restored.changeLog.slice(0, -1).map((entry) => entry.version)).toEqual(['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0'])
    expect(restored.changeLog.at(-1)).toMatchObject({ version: '1.4.1', operation: 'restore', restoredFromVersion: '1.0.0', previousCurrentVersion: '1.4.0' })
    expect((await listHistory(current.profileId)).some((entry) => entry.version === '1.4.0')).toBe(true)
  })
})
