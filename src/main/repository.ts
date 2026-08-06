import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { missingRequired, profileSchema, type HistoryEntry, type Profile, type ProfileSummary, type RestoreProfileRequest, type SaveProfileRequest } from '../shared/profile'
import { migrateProfile, type MigrationPreview } from '../shared/migration'
import { requireWorkspace, safeChild } from './workspace'

const pretty = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
const cleanTime = (iso: string) => iso.replaceAll(':', '-').replaceAll('.', '-')
const loadedFingerprints = new Map<string, string>()
const fingerprint = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

async function profileDir(id: string) { return safeChild(path.join(await requireWorkspace(), 'profiles'), id) }

async function readProfileFile(file: string): Promise<Profile> {
  const inspected = await inspectProfileFile(file)
  if (inspected.requiresMigration) throw new Error('MIGRATION_REQUIRED')
  return inspected.profile
}

async function inspectProfileFile(file: string): Promise<MigrationPreview> {
  let parsed: unknown
  try { parsed = JSON.parse(await readFile(file, 'utf8')) } catch (error) {
    throw new Error(`JSONを読み込めませんでした。元データは変更されていません。${error instanceof Error ? ` ${error.message}` : ''}`)
  }
  return migrateProfile(parsed)
}

export async function listProfiles(): Promise<ProfileSummary[]> {
  const root = path.join(await requireWorkspace(), 'profiles')
  await mkdir(root, { recursive: true })
  const entries = await readdir(root, { withFileTypes: true })
  const results: ProfileSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const inspected = await inspectProfileFile(safeChild(root, entry.name, 'profile.json')); const p = inspected.profile
      results.push({ profileId: p.profileId, name: p.identity.displayName || p.identity.name || '名称未設定', organization: p.identity.organization,
        position: p.identity.position, memberNumber: p.identity.memberNumber, profileVersion: p.meta.profileVersion, updatedAt: p.meta.updatedAt,
        schemaVersion: inspected.sourceVersion, requiresMigration: inspected.requiresMigration, status: p.meta.status, updateReason: p.meta.updateReason, missingCount: missingRequired(p).length })
    } catch { /* 壊れた個別ファイルは一覧全体を止めない */ }
  }
  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function readProfile(id: string) {
  const file = safeChild(await profileDir(id), 'profile.json')
  const raw = await readFile(file, 'utf8'); const profile = await readProfileFile(file)
  loadedFingerprints.set(id, fingerprint(raw)); return profile
}

export async function inspectProfile(id: string) {
  const file = safeChild(await profileDir(id), 'profile.json'); const raw = await readFile(file, 'utf8')
  const preview = await inspectProfileFile(file); loadedFingerprints.set(id, fingerprint(raw)); return preview
}

async function atomicWrite(file: string, content: string) {
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, content, 'utf8')
  await rename(temp, file)
}

export async function saveProfile(request: SaveProfileRequest): Promise<Profile> {
  const parsed = profileSchema.safeParse(request.profile)
  if (!parsed.success) throw new Error(`入力内容を保存できません: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' / ')}`)
  const profile = structuredClone(parsed.data)
  if (profile.meta.status === 'active' && missingRequired(profile).length) throw new Error('「利用可能」にするには必須項目をすべて入力してください。')
  const dir = await profileDir(profile.profileId)
  const file = safeChild(dir, 'profile.json')
  await mkdir(path.join(dir, 'history'), { recursive: true })
  await mkdir(path.join(dir, 'exports'), { recursive: true })
  await Promise.all([
    mkdir(path.join(dir, 'proposals', 'pending'), { recursive: true }), mkdir(path.join(dir, 'proposals', 'reviewed'), { recursive: true }), mkdir(path.join(dir, 'proposals', 'rejected'), { recursive: true }),
    mkdir(path.join(dir, 'migration-tests', 'runs'), { recursive: true }), mkdir(path.join(dir, 'packs'), { recursive: true })
  ])
  let previous: Profile | null = null
  try { previous = await readProfileFile(file) } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || (error as NodeJS.ErrnoException).code !== 'ENOENT') {
      try { await readFile(file); throw error } catch (probe) {
        if (probe instanceof Error && 'code' in probe && (probe as NodeJS.ErrnoException).code === 'ENOENT') previous = null
        else throw error
      }
    }
  }
  if (previous) {
    const loaded = loadedFingerprints.get(profile.profileId)
    if (request.expectedUpdatedAt && loaded && loaded !== fingerprint(await readFile(file, 'utf8'))) throw new Error('保存中にファイルが外部変更されました。既存データは変更していません。一覧から再読み込みしてください。')
    if (request.expectedUpdatedAt && previous.meta.updatedAt !== request.expectedUpdatedAt) throw new Error('保存中にファイルが外部変更されました。既存データは変更していません。一覧から再読み込みしてください。')
    if (previous.meta.profileVersion === profile.meta.profileVersion && !request.allowSameVersion) throw new Error('VERSION_DUPLICATE')
    const historyName = `${previous.meta.profileVersion}-${cleanTime(new Date().toISOString())}.json`
    await atomicWrite(safeChild(dir, 'history', historyName), pretty(previous))
  }
  const now = new Date().toISOString()
  profile.meta.updatedAt = now
  if (!previous) profile.meta.createdAt = profile.meta.createdAt || now
  if (!previous || previous.meta.profileVersion !== profile.meta.profileVersion) {
    profile.changeLog.push({ changeLogId: randomUUID(), version: profile.meta.profileVersion, changedAt: now, reason: profile.meta.updateReason,
      changedBy: request.changedBy || 'user', summary: request.changeSummary || '', sections: request.changedSections || [], approvedBy: request.approvedBy,
      restoreSourceVersion: request.restoreSourceVersion, operation: request.operation, restoredFromVersion: request.restoreSourceVersion,
      previousCurrentVersion: request.previousCurrentVersion, restoreSourceFile: request.restoreSourceFile, restoreTarget: request.restoreTarget })
  }
  const output = pretty(profile)
  await atomicWrite(file, output); loadedFingerprints.set(profile.profileId, fingerprint(output))
  return profile
}

export async function removeProfile(id: string) { await rm(await profileDir(id), { recursive: true }) }

export async function duplicateProfile(id: string): Promise<Profile> {
  const copy = structuredClone(await readProfile(id))
  const now = new Date().toISOString()
  copy.profileId = randomUUID(); copy.identity.name = `${copy.identity.name}（コピー）`; copy.meta.status = 'draft'
  copy.meta.createdAt = now; copy.meta.updatedAt = now; copy.meta.updateReason = 'プロフィールを複製'; copy.changeLog = []
  return saveProfile({ profile: copy, allowSameVersion: true, changeSummary: '複製して新規作成' })
}

export async function createBackup(id: string) {
  const workspace = await requireWorkspace()
  const source = safeChild(await profileDir(id), 'profile.json')
  const targetDir = path.join(workspace, 'backups', 'plain')
  await mkdir(targetDir, { recursive: true })
  const target = safeChild(targetDir, `${id}-${cleanTime(new Date().toISOString())}.json`)
  await copyFile(source, target)
  return target
}

export async function listHistory(id: string): Promise<HistoryEntry[]> {
  const dir = safeChild(await profileDir(id), 'history')
  await mkdir(dir, { recursive: true })
  const files = (await readdir(dir)).filter((name) => name.endsWith('.json'))
  const output: HistoryEntry[] = []
  for (const fileName of files) {
    try { const p = (await inspectProfileFile(safeChild(dir, fileName))).profile; const log = [...p.changeLog].reverse().find((entry) => entry.version === p.meta.profileVersion); output.push({ fileName, version: p.meta.profileVersion, savedAt: p.meta.updatedAt, reason: p.meta.updateReason, summary: log?.summary, changedBy: log?.changedBy, sections: log?.sections }) } catch { /* skip invalid history */ }
  }
  return output.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export async function readHistory(id: string, fileName: string) { return (await inspectProfileFile(safeChild(await profileDir(id), 'history', fileName))).profile }

export async function migrateStoredProfile(id: string): Promise<MigrationPreview> {
  const workspace = await requireWorkspace(); const dir = await profileDir(id); const file = safeChild(dir, 'profile.json'); const raw = await readFile(file, 'utf8')
  const initial = migrateProfile(JSON.parse(raw)); if (!initial.requiresMigration) return initial
  const migrationsDir = path.join(workspace, 'migrations'); await mkdir(migrationsDir, { recursive: true })
  const backupName = `${id}-schema-${initial.sourceVersion}-${cleanTime(new Date().toISOString())}.json`; const backup = safeChild(migrationsDir, backupName)
  await atomicWrite(backup, raw.endsWith('\n') ? raw : `${raw}\n`)
  const migrated = migrateProfile(JSON.parse(raw), { backupFile: path.posix.join('migrations', backupName) })
  const output = pretty(migrated.profile); await atomicWrite(file, output); loadedFingerprints.set(id, fingerprint(output)); return migrated
}

export async function restoreProfile(request: RestoreProfileRequest): Promise<Profile> {
  const current = await readProfile(request.profileId); const source = await readHistory(request.profileId, request.historyFile)
  const restored = structuredClone(source); restored.profileId = current.profileId; restored.meta.createdAt = current.meta.createdAt
  restored.changeLog = structuredClone(current.changeLog)
  restored.meta.profileVersion = request.newVersion; restored.meta.updateReason = request.reason; restored.meta.updatedAt = current.meta.updatedAt
  return saveProfile({ profile: restored, expectedUpdatedAt: current.meta.updatedAt, changeSummary: `本文をVersion ${source.meta.profileVersion}から復元。監査履歴は維持。`,
    changedSections: ['全体復元'], approvedBy: request.restoredBy, changedBy: request.restoredBy, restoreSourceVersion: source.meta.profileVersion,
    restoreSourceFile: request.historyFile, previousCurrentVersion: current.meta.profileVersion, operation: 'restore', restoreTarget: 'プロフィール本文全体' })
}
