import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path'
let workspace = ''
vi.mock('./workspace', () => ({ requireWorkspace: async () => workspace }))
import { diagnoseWorkspace, repairWorkspace } from './diagnostics'

describe('ワークスペース診断・修復', () => {
  beforeEach(async () => { workspace = await mkdtemp(path.join(os.tmpdir(), 'mmc-diagnostic-')) }); afterEach(async () => rm(workspace, { recursive: true, force: true }))
  it('settings破損とprofiles不足を検出する', async () => { await writeFile(path.join(workspace, 'settings.json'), '{bad', 'utf8'); const report = await diagnoseWorkspace(); expect(report.issues.some((item) => item.code === 'settings_invalid')).toBe(true); expect(report.issues.some((item) => item.code === 'profiles_missing')).toBe(true) })
  it('確認対象だけバックアップして修復・隔離する', async () => { await writeFile(path.join(workspace, 'settings.json'), '{bad', 'utf8'); const report = await diagnoseWorkspace(); const ids = report.issues.filter((item) => ['settings_invalid', 'profiles_missing'].includes(item.code)).map((item) => item.issueId); const repaired = await repairWorkspace(ids); expect(repaired.results.length).toBe(2); expect(JSON.parse(await readFile(path.join(workspace, 'settings.json'), 'utf8')).workspaceVersion).toBe('1.4.0'); await mkdir(path.join(workspace, 'profiles'), { recursive: true }) })
})
