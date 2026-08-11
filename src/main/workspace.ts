import { app, dialog } from 'electron'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
export { safeChild } from './pathSafety'

const appSettingsPath = () => path.join(app.getPath('userData'), 'app-settings.json')
let currentWorkspace: string | null = null

export async function loadWorkspace(): Promise<string | null> {
  if (currentWorkspace) return currentWorkspace
  try {
    const parsed = JSON.parse(await readFile(appSettingsPath(), 'utf8')) as { workspace?: string }
    if (parsed.workspace) {
      await access(parsed.workspace, constants.R_OK | constants.W_OK)
      currentWorkspace = path.resolve(parsed.workspace)
    }
  } catch { /* 初回起動または移動済み */ }
  return currentWorkspace
}

async function initializeWorkspace(folder: string) {
  const resolved = path.resolve(folder)
  await mkdir(resolved, { recursive: true })
  await access(resolved, constants.R_OK | constants.W_OK)
  await Promise.all([
    mkdir(path.join(resolved, 'profiles'), { recursive: true }),
    mkdir(path.join(resolved, 'knowledge', 'sources'), { recursive: true }),
    mkdir(path.join(resolved, 'knowledge', 'history'), { recursive: true }),
    mkdir(path.join(resolved, 'knowledge', 'exports'), { recursive: true }),
    mkdir(path.join(resolved, 'templates', 'markdown'), { recursive: true }),
    mkdir(path.join(resolved, 'templates', 'prompts'), { recursive: true }),
    mkdir(path.join(resolved, 'backups', 'plain'), { recursive: true }),
    mkdir(path.join(resolved, 'backups', 'encrypted'), { recursive: true }),
    mkdir(path.join(resolved, 'quarantine'), { recursive: true }),
    mkdir(path.join(resolved, 'migrations'), { recursive: true }),
    mkdir(path.join(resolved, 'templates', 'adapters'), { recursive: true })
  ])
  const settingsFile = path.join(resolved, 'settings.json')
  try { await access(settingsFile) } catch {
    await writeFile(settingsFile, JSON.stringify({ workspaceVersion: '1.5.0' }, null, 2) + '\n', 'utf8')
  }
  await mkdir(path.dirname(appSettingsPath()), { recursive: true })
  await writeFile(appSettingsPath(), JSON.stringify({ workspace: resolved }, null, 2) + '\n', 'utf8')
  currentWorkspace = resolved
  return resolved
}

export async function chooseWorkspace(create: boolean) {
  const result = await dialog.showOpenDialog({
    title: create ? 'ワークスペースを作成するフォルダを選択' : 'ワークスペースを選択',
    properties: ['openDirectory', ...(create ? ['createDirectory'] as const : [])],
    buttonLabel: create ? 'ここに作成' : '選択'
  })
  if (result.canceled || !result.filePaths[0]) return null
  return initializeWorkspace(result.filePaths[0])
}

export async function requireWorkspace() {
  const workspace = await loadWorkspace()
  if (!workspace) throw new Error('ワークスペースが選択されていません。設定からフォルダを選択してください。')
  return workspace
}
