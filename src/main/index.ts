import { app, BrowserWindow, clipboard, dialog, ipcMain } from 'electron'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { profileSchema, type ApiResult, type MarkdownKind, type MarkdownOptions, type Profile } from '../shared/profile'
import { chooseWorkspace, loadWorkspace, requireWorkspace, safeChild } from './workspace'
import { createBackup, duplicateProfile, inspectProfile, listHistory, listProfiles, migrateStoredProfile, readHistory, removeProfile, restoreProfile, saveProfile } from './repository'
import { generateMarkdown } from './markdown'
import { isDuplicateProfile, parseImportedProfile } from './importProfile'
import { safeFileBaseName } from './pathSafety'
import { assertPersonaPackImportable, createPersonaPack, inspectPersonaPack } from './personaPack'
import { sanitizeForExport } from '../shared/privacy'
import { listMigrationRuns, readMigrationRun, saveMigrationRun, saveTestSet } from './migrationTestRepository'
import { archiveProposal, importProposal } from './proposalRepository'
import { createEncryptedBackup, restoreEncryptedBackup } from './encryptedBackupService'
import { diagnoseWorkspace, repairWorkspace } from './diagnostics'
import { MAX_ARCHIVE_BYTES, readArchiveFileSafely } from './safeArchive'
import { importKnowledgeJson, importKnowledgeText, knowledgeSourceAsProfileSource, listKnowledgeHistory, listKnowledgeSources, previewKnowledgeMarkdown, readKnowledgeHistory, readKnowledgeSource, removeKnowledgeSource, restoreKnowledgeSource, saveKnowledgeMarkdown, saveKnowledgeSource } from './knowledgeRepository'

let mainWindow: BrowserWindow | null = null
let rendererDirty = false
const packImportCandidates = new Map<string, Profile>()

function result<T>(operation: () => Promise<T>): Promise<ApiResult<T>> {
  return operation().then((data) => ({ ok: true, data })).catch((error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : '予期しないエラーが発生しました。' }))
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 860, minHeight: 640,
    backgroundColor: '#f7f4ee',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      nodeIntegration: false, contextIsolation: true, sandbox: true
    }
  })
  mainWindow.on('close', (event) => {
    if (!rendererDirty) return
    const choice = dialog.showMessageBoxSync(mainWindow!, { type: 'warning', buttons: ['編集に戻る', '保存せず終了'], defaultId: 0, cancelId: 0,
      title: '未保存の変更', message: '保存されていない変更があります。', detail: '終了すると、最後に保存した後の入力内容は失われます。' })
    if (choice === 0) event.preventDefault()
    else rendererDirty = false
  })
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  if (process.env['ELECTRON_RENDERER_URL']) void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
}

function registerIpc() {
  ipcMain.handle('workspace:current', () => loadWorkspace())
  ipcMain.handle('workspace:choose', () => result(async () => {
    const selected = await chooseWorkspace(false); if (!selected) throw new Error('ワークスペースの選択をキャンセルしました。'); return selected
  }))
  ipcMain.handle('workspace:create', () => result(async () => {
    const selected = await chooseWorkspace(true); if (!selected) throw new Error('ワークスペースの作成をキャンセルしました。'); return selected
  }))
  ipcMain.handle('profiles:list', () => result(listProfiles))
  ipcMain.handle('profiles:read', (_event, id: string) => result(() => inspectProfile(id)))
  ipcMain.handle('profiles:migrate', (_event, id: string) => result(() => migrateStoredProfile(id)))
  ipcMain.handle('profiles:save', (_event, request) => result(() => saveProfile(request)))
  ipcMain.handle('profiles:remove', (_event, id: string) => result(() => removeProfile(id)))
  ipcMain.handle('profiles:duplicate', (_event, id: string) => result(() => duplicateProfile(id)))
  ipcMain.handle('profiles:backup', (_event, id: string) => result(() => createBackup(id)))
  ipcMain.handle('profiles:history', (_event, id: string) => result(() => listHistory(id)))
  ipcMain.handle('profiles:readHistory', (_event, id: string, file: string) => result(() => readHistory(id, file)))
  ipcMain.handle('profiles:restore', (_event, request) => result(() => restoreProfile(request)))
  ipcMain.handle('transfer:chooseImport', () => result(async () => {
    const selected = await dialog.showOpenDialog({ title: 'プロフィールJSONを選択', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (selected.canceled || !selected.filePaths[0]) throw new Error('インポートをキャンセルしました。')
    const imported = parseImportedProfile(await readFile(selected.filePaths[0], 'utf8'))
    const duplicate = isDuplicateProfile(imported.profile, await listProfiles())
    return { profile: imported.profile, duplicate, warnings: imported.warnings }
  }))
  ipcMain.handle('transfer:pasteImport', (_event, raw: string) => result(async () => {
    const imported = parseImportedProfile(raw)
    const duplicate = isDuplicateProfile(imported.profile, await listProfiles())
    return { profile: imported.profile, duplicate, warnings: imported.warnings }
  }))
  ipcMain.handle('transfer:exportJson', (_event, profile: Profile) => result(async () => {
    const parsed = profileSchema.parse(sanitizeForExport(profile, 'json', false))
    const selected = await dialog.showSaveDialog({ title: 'JSONを書き出す', defaultPath: `${safeFileBaseName(parsed.identity.displayName || parsed.identity.name || parsed.profileId)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (selected.canceled || !selected.filePath) throw new Error('JSON書き出しをキャンセルしました。')
    await writeFile(selected.filePath, JSON.stringify(parsed, null, 2) + '\n', 'utf8'); return selected.filePath
  }))
  ipcMain.handle('transfer:previewMarkdown', (_event, profile: Profile, kind: MarkdownKind, options: MarkdownOptions) => result(async () => generateMarkdown(profileSchema.parse(profile), kind, options)))
  ipcMain.handle('transfer:saveMarkdown', (_event, profileId: string, kind: MarkdownKind, markdown: string, destination: 'workspace' | 'dialog') => result(async () => {
    const names: Record<MarkdownKind, string> = { full: 'full-profile.md', ai: 'ai-context.md', web: 'web-profile.md' }
    let output: string
    if (destination === 'workspace') {
      const root = path.join(await requireWorkspace(), 'profiles'); output = safeChild(root, profileId, 'exports', names[kind]); await mkdir(path.dirname(output), { recursive: true })
    } else {
      const selected = await dialog.showSaveDialog({ title: 'Markdownを書き出す', defaultPath: names[kind], filters: [{ name: 'Markdown', extensions: ['md'] }] })
      if (selected.canceled || !selected.filePath) throw new Error('Markdown書き出しをキャンセルしました。'); output = selected.filePath
    }
    await writeFile(output, markdown.replaceAll('\r\n', '\n'), 'utf8'); return output
  }))
  ipcMain.handle('transfer:saveGenerated', (_event, profileId: string, suggestedName: string, content: string, destination: 'workspace' | 'dialog') => result(async () => {
    const extension = suggestedName.toLowerCase().endsWith('.json') ? 'json' : 'md'; const fileName = `${safeFileBaseName(suggestedName.replace(/\.(md|json)$/i, ''))}.${extension}`; let output: string
    if (destination === 'workspace') { output = safeChild(path.join(await requireWorkspace(), 'profiles'), profileId, 'exports', fileName); await mkdir(path.dirname(output), { recursive: true }) }
    else { const selected = await dialog.showSaveDialog({ title: '生成物を書き出す', defaultPath: fileName, filters: [{ name: extension === 'json' ? 'JSON' : 'Markdown', extensions: [extension] }] }); if (selected.canceled || !selected.filePath) throw new Error('書き出しをキャンセルしました。'); output = selected.filePath }
    await writeFile(output, content.replaceAll('\r\n', '\n'), 'utf8'); return output
  }))
  ipcMain.handle('packs:save', (_event, profile: Profile, includeConfidential: boolean, destination: 'workspace' | 'dialog') => result(async () => {
    const parsed = profileSchema.parse(profile); const pack = createPersonaPack(parsed, { includeConfidential, applicationVersion: app.getVersion() }); const name = `${safeFileBaseName(parsed.identity.displayName || parsed.identity.name || parsed.profileId)}-${parsed.meta.profileVersion}.mpp`; let output: string
    if (destination === 'workspace') { output = safeChild(path.join(await requireWorkspace(), 'profiles'), parsed.profileId, 'packs', name); await mkdir(path.dirname(output), { recursive: true }) }
    else { const selected = await dialog.showSaveDialog({ title: 'Persona Packを書き出す', defaultPath: name, filters: [{ name: 'Persona Pack', extensions: ['mpp', 'zip'] }] }); if (selected.canceled || !selected.filePath) throw new Error('Persona Pack書き出しをキャンセルしました。'); output = selected.filePath }
    await writeFile(output, pack.bytes); return { path: output, manifest: pack.manifest, privacyReport: pack.privacyReport }
  }))
  ipcMain.handle('packs:inspect', () => result(async () => {
    const selected = await dialog.showOpenDialog({ title: 'Persona Packを選択', properties: ['openFile'], filters: [{ name: 'Persona Pack', extensions: ['mpp', 'zip'] }] }); if (selected.canceled || !selected.filePaths[0]) throw new Error('Persona Packの選択をキャンセルしました。')
    const inspection = inspectPersonaPack(await readArchiveFileSafely(selected.filePaths[0])); packImportCandidates.clear(); let importToken: string | undefined
    if (inspection.valid) { importToken = randomUUID(); packImportCandidates.set(importToken, assertPersonaPackImportable(inspection)) }
    return { ...inspection, duplicate: isDuplicateProfile(inspection.profile, await listProfiles()), importToken }
  }))
  ipcMain.handle('packs:importCandidate', (_event, token: string) => result(async () => {
    const candidate = packImportCandidates.get(token)
    if (!candidate) throw new Error('このPersona Packは未検証または整合性検証に失敗しているため取り込めません。プロフィールは変更されていません。Packを選び直してください。')
    packImportCandidates.delete(token); return structuredClone(candidate)
  }))
  ipcMain.handle('migrationLab:saveTestSet', (_event, profileId, tests) => result(() => saveTestSet(profileId, tests)))
  ipcMain.handle('migrationLab:saveRun', (_event, profileId, run) => result(() => saveMigrationRun(profileId, run)))
  ipcMain.handle('migrationLab:listRuns', (_event, profileId) => result(() => listMigrationRuns(profileId)))
  ipcMain.handle('migrationLab:readRun', (_event, profileId, runId) => result(() => readMigrationRun(profileId, runId)))
  ipcMain.handle('proposals:choose', (_event, profile: Profile) => result(async () => { const selected = await dialog.showOpenDialog({ title: 'proposal.jsonを選択', properties: ['openFile'], filters: [{ name: 'Proposal JSON', extensions: ['json'] }] }); if (selected.canceled || !selected.filePaths[0]) throw new Error('提案の選択をキャンセルしました。'); return importProposal(profileSchema.parse(profile), selected.filePaths[0]) }))
  ipcMain.handle('proposals:archive', (_event, profileId, proposal, decisions) => result(() => archiveProposal(profileId, proposal, decisions)))
  ipcMain.handle('encryptedBackup:create', (_event, scope: 'workspace' | 'profile', profileId: string | undefined, passphrase: string, destination: 'workspace' | 'dialog') => result(async () => {
    const bytes = await createEncryptedBackup(scope, passphrase, profileId); const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-'); const name = `${scope === 'profile' ? profileId : 'workspace'}-${stamp}.mppb`; let output: string
    if (destination === 'workspace') { output = safeChild(path.join(await requireWorkspace(), 'backups', 'encrypted'), name); await mkdir(path.dirname(output), { recursive: true }) }
    else { const selected = await dialog.showSaveDialog({ title: '暗号化バックアップを保存', defaultPath: name, filters: [{ name: 'MMC encrypted backup', extensions: ['mppb'] }] }); if (selected.canceled || !selected.filePath) throw new Error('暗号化バックアップをキャンセルしました。'); output = selected.filePath }
    await writeFile(output, bytes); return output
  }))
  ipcMain.handle('encryptedBackup:restore', (_event, passphrase: string) => result(async () => {
    const selected = await dialog.showOpenDialog({ title: '暗号化バックアップを選択', properties: ['openFile'], filters: [{ name: 'MMC encrypted backup', extensions: ['mppb'] }] }); if (selected.canceled || !selected.filePaths[0]) throw new Error('復元をキャンセルしました。')
    const parent = await dialog.showOpenDialog({ title: '新しい復元フォルダを作る場所を選択', properties: ['openDirectory', 'createDirectory'] }); if (parent.canceled || !parent.filePaths[0]) throw new Error('復元先の選択をキャンセルしました。')
    const restored = await restoreEncryptedBackup(await readArchiveFileSafely(selected.filePaths[0], MAX_ARCHIVE_BYTES + 64 * 1024), passphrase, parent.filePaths[0]); return { destination: restored.destination, fileCount: restored.fileCount, scope: restored.header.scope }
  }))
  ipcMain.handle('diagnostics:run', () => result(diagnoseWorkspace))
  ipcMain.handle('diagnostics:repair', (_event, issueIds: string[]) => result(() => repairWorkspace(issueIds)))
  ipcMain.handle('textImport:choose', () => result(async () => { const selected = await dialog.showOpenDialog({ title: 'Markdownまたはテキストを選択', properties: ['openFile'], filters: [{ name: 'Text', extensions: ['md', 'markdown', 'txt'] }] }); if (selected.canceled || !selected.filePaths[0]) throw new Error('読み込みをキャンセルしました。'); return { name: path.basename(selected.filePaths[0]), content: await readFile(selected.filePaths[0], 'utf8') } }))
  ipcMain.handle('knowledge:list', () => result(listKnowledgeSources))
  ipcMain.handle('knowledge:read', (_event, sourceId: string) => result(() => readKnowledgeSource(sourceId)))
  ipcMain.handle('knowledge:save', (_event, request) => result(() => saveKnowledgeSource(request)))
  ipcMain.handle('knowledge:remove', (_event, sourceId: string) => result(() => removeKnowledgeSource(sourceId)))
  ipcMain.handle('knowledge:history', (_event, sourceId: string) => result(() => listKnowledgeHistory(sourceId)))
  ipcMain.handle('knowledge:readHistory', (_event, sourceId: string, fileName: string) => result(() => readKnowledgeHistory(sourceId, fileName)))
  ipcMain.handle('knowledge:restore', (_event, request) => result(() => restoreKnowledgeSource(request)))
  ipcMain.handle('knowledge:importText', () => result(async () => { const selected = await dialog.showOpenDialog({ title: 'Knowledgeへ追加するテキストを選択', properties: ['openFile'], filters: [{ name: 'Text', extensions: ['md', 'markdown', 'txt'] }] }); if (selected.canceled || !selected.filePaths[0]) throw new Error('読み込みをキャンセルしました。'); return importKnowledgeText(path.basename(selected.filePaths[0]), await readFile(selected.filePaths[0], 'utf8')) }))
  ipcMain.handle('knowledge:importJson', () => result(async () => { const selected = await dialog.showOpenDialog({ title: 'Knowledge JSONを選択', properties: ['openFile'], filters: [{ name: 'Knowledge JSON', extensions: ['json'] }] }); if (selected.canceled || !selected.filePaths[0]) throw new Error('読み込みをキャンセルしました。'); return importKnowledgeJson(await readFile(selected.filePaths[0], 'utf8')) }))
  ipcMain.handle('knowledge:asProfileSource', (_event, sourceId: string) => result(() => knowledgeSourceAsProfileSource(sourceId)))
  ipcMain.handle('knowledge:previewMarkdown', (_event, sourceId: string) => result(() => previewKnowledgeMarkdown(sourceId)))
  ipcMain.handle('knowledge:saveMarkdown', (_event, sourceId: string) => result(() => saveKnowledgeMarkdown(sourceId)))
  ipcMain.handle('transfer:copy', (_event, text: string) => result(async () => { clipboard.writeText(text) }))
  ipcMain.on('app:setDirty', (_event, dirty: boolean) => { rendererDirty = dirty })
}

app.whenReady().then(() => { registerIpc(); createWindow(); app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() }) })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
