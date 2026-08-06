import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

let workspace = ''
vi.mock('./workspace', async () => { const safety = await import('./pathSafety'); return { requireWorkspace: async () => workspace, safeChild: safety.safeChild } })
import { createEncryptedBackup, restoreEncryptedBackup } from './encryptedBackupService'
import { encryptBackup } from './backupCrypto'
import { strToU8, zipSync } from 'fflate'

describe('暗号化バックアップサービス', () => {
  beforeEach(async () => { workspace = await mkdtemp(path.join(os.tmpdir(), 'mmc-encrypted-')); await mkdir(path.join(workspace, 'profiles', 'profile-1'), { recursive: true }); await writeFile(path.join(workspace, 'profiles', 'profile-1', 'profile.json'), '平文の秘密', 'utf8') })
  afterEach(async () => { await rm(workspace, { recursive: true, force: true }) })
  it('平文一時ファイルなしでプロフィール一式を暗号化し、新規フォルダへ復元する', async () => {
    const encrypted = await createEncryptedBackup('profile', 'correct-passphrase', 'profile-1'); expect(Buffer.from(encrypted).toString('utf8')).not.toContain('平文の秘密')
    const parent = path.join(workspace, 'restore-parent'); await mkdir(parent); const restored = await restoreEncryptedBackup(encrypted, 'correct-passphrase', parent)
    expect(await readFile(path.join(restored.destination, 'profiles', 'profile-1', 'profile.json'), 'utf8')).toBe('平文の秘密'); expect(restored.fileCount).toBe(2)
  })
  it('誤ったパスフレーズでは復元先を作らない', async () => {
    const encrypted = await createEncryptedBackup('workspace', 'correct-passphrase'); const parent = path.join(workspace, 'empty-parent'); await mkdir(parent)
    await expect(restoreEncryptedBackup(encrypted, 'wrong-passphrase', parent)).rejects.toThrow('復号できません'); expect(await readdir(parent)).toEqual([])
  })
  it('暗号化されていても危険なZIPパスは復元前に拒否する', async () => {
    const archive = zipSync({ '../escape.txt': strToU8('bad') })
    const encrypted = await encryptBackup(archive, 'correct-passphrase', 'workspace')
    const parent = path.join(workspace, 'safe-parent'); await mkdir(parent)
    await expect(restoreEncryptedBackup(encrypted, 'correct-passphrase', parent)).rejects.toThrow('Zip Slip')
    expect(await readdir(parent)).toEqual([])
  })
})
