import { access, copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { migrateProfile } from '../shared/migration'
import { inspectPersonaPack } from './personaPack'
import { requireWorkspace } from './workspace'
import { readArchiveFileSafely } from './safeArchive'

export type DiagnosticSeverity = 'error' | 'warning' | 'review'
export interface DiagnosticIssue { issueId: string; severity: DiagnosticSeverity; code: string; relativePath: string; detail: string; proposedAction: 'create' | 'quarantine' | 'none' }
const invalidWindows = /[<>:"|?*]/
const id = (code: string, relative: string) => `${code}:${relative}`
async function exists(file: string) { try { await access(file); return true } catch { return false } }

export async function diagnoseWorkspace() {
  const workspace = await requireWorkspace(); const issues: DiagnosticIssue[] = []; const push = (severity: DiagnosticSeverity, code: string, relativePath: string, detail: string, proposedAction: DiagnosticIssue['proposedAction']) => issues.push({ issueId: id(code, relativePath), severity, code, relativePath, detail, proposedAction })
  try { await access(workspace, constants.R_OK | constants.W_OK) } catch { push('error', 'permission', '.', 'ワークスペースの読み書き権限がありません。', 'none') }
  const settings = path.join(workspace, 'settings.json'); if (!await exists(settings)) push('warning', 'settings_missing', 'settings.json', 'settings.jsonがありません。', 'create'); else try { JSON.parse(await readFile(settings, 'utf8')) } catch { push('error', 'settings_invalid', 'settings.json', 'settings.jsonが壊れています。', 'quarantine') }
  const profilesDir = path.join(workspace, 'profiles'); if (!await exists(profilesDir)) push('error', 'profiles_missing', 'profiles', 'profilesディレクトリがありません。', 'create')
  const seen = new Map<string, string>()
  if (await exists(profilesDir)) for (const entry of await readdir(profilesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue; const relativeRoot = path.posix.join('profiles', entry.name); if (invalidWindows.test(entry.name)) push('warning', 'invalid_name', relativeRoot, 'Windowsで扱えない文字を含む名前です。', 'quarantine')
    const file = path.join(profilesDir, entry.name, 'profile.json'); if (!await exists(file)) { push('error', 'orphan_history', relativeRoot, 'profile.jsonがなく、履歴等が孤立しています。', 'quarantine'); continue }
    try { const raw = JSON.parse(await readFile(file, 'utf8')); const inspected = migrateProfile(raw); if (inspected.requiresMigration) push('review', 'schema_old', path.posix.join(relativeRoot, 'profile.json'), `Schema ${inspected.sourceVersion}です。`, 'none'); const previous = seen.get(inspected.profile.profileId); if (previous) push('error', 'duplicate_id', relativeRoot, `profileIdが${previous}と重複しています。`, 'none'); else seen.set(inspected.profile.profileId, relativeRoot); for (const source of inspected.profile.sources) if (/^(?:[A-Za-z]:[\\/]|\/)/.test(source.location)) push('review', 'external_reference', path.posix.join(relativeRoot, 'profile.json'), `情報源「${source.name}」が絶対パスです。`, 'none') } catch (error) { push('error', 'profile_invalid', path.posix.join(relativeRoot, 'profile.json'), error instanceof Error ? error.message : 'profile.jsonが不正です。', 'quarantine') }
    const history = path.join(profilesDir, entry.name, 'history'); if (await exists(history)) for (const name of await readdir(history)) if (name.endsWith('.json')) try { migrateProfile(JSON.parse(await readFile(path.join(history, name), 'utf8'))) } catch { push('warning', 'history_invalid', path.posix.join(relativeRoot, 'history', name), '履歴JSONが不正です。', 'quarantine') }
    const packs = path.join(profilesDir, entry.name, 'packs'); if (await exists(packs)) for (const name of await readdir(packs)) if (/\.(mpp|zip)$/i.test(name)) try { const check = inspectPersonaPack(await readArchiveFileSafely(path.join(packs, name))); if (!check.valid) push('error', 'checksum_mismatch', path.posix.join(relativeRoot, 'packs', name), `checksum不一致: ${check.mismatches.join('、')}`, 'quarantine') } catch { push('warning', 'manifest_invalid', path.posix.join(relativeRoot, 'packs', name), 'Packのmanifestまたは構造が不正です。', 'quarantine') }
  }
  async function findTemps(directory: string, prefix = '') { for (const entry of await readdir(directory, { withFileTypes: true })) { const relative = path.posix.join(prefix, entry.name); if (relative.startsWith('quarantine') || relative.startsWith('backups')) continue; if (entry.isDirectory()) await findTemps(path.join(directory, entry.name), relative); else if (entry.name.endsWith('.tmp')) push('warning', 'temp_file', relative, '保存処理の一時ファイルが残っています。', 'quarantine') } }
  await findTemps(workspace)
  return { checkedAt: new Date().toISOString(), workspace, issues, counts: { error: issues.filter((item) => item.severity === 'error').length, warning: issues.filter((item) => item.severity === 'warning').length, review: issues.filter((item) => item.severity === 'review').length } }
}

function resolveRelative(workspace: string, relative: string) { const value = path.resolve(workspace, ...relative.split('/')); if (value !== path.resolve(workspace) && !value.startsWith(path.resolve(workspace) + path.sep)) throw new Error('ワークスペース外の修復対象です。'); return value }
export async function repairWorkspace(issueIds: string[]) {
  const diagnosis = await diagnoseWorkspace(); const selected = diagnosis.issues.filter((issue) => issueIds.includes(issue.issueId) && issue.proposedAction !== 'none'); const workspace = await requireWorkspace(); const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-'); const backupDir = path.join(workspace, 'backups', 'plain', `repair-${stamp}`); const quarantine = path.join(workspace, 'quarantine', stamp); await mkdir(backupDir, { recursive: true }); await mkdir(quarantine, { recursive: true }); const results: string[] = []
  for (const issue of selected) {
    const target = resolveRelative(workspace, issue.relativePath)
    if (issue.proposedAction === 'create') {
      if (issue.code === 'settings_missing') { await writeFile(target, JSON.stringify({ workspaceVersion: '1.4.0' }, null, 2) + '\n', 'utf8'); results.push('settings.jsonを作成') }
      else { await mkdir(target, { recursive: true }); results.push(`${issue.relativePath}を作成`) }
    } else if (await exists(target)) {
      const backup = path.join(backupDir, issue.relativePath.replaceAll('/', '__')); try { await copyFile(target, backup) } catch { /* directories are preserved by quarantine move */ }
      const destination = path.join(quarantine, issue.relativePath.replaceAll('/', '__')); await rename(target, destination); results.push(`${issue.relativePath}を隔離`)
      if (issue.code === 'settings_invalid') await writeFile(path.join(workspace, 'settings.json'), JSON.stringify({ workspaceVersion: '1.4.0' }, null, 2) + '\n', 'utf8')
    }
  }
  return { backupDir, quarantine, results }
}
