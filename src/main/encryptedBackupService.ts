import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { decryptBackup, encryptBackup } from './backupCrypto'
import { requireWorkspace, safeChild } from './workspace'
import { ARCHIVE_LIMITS, inspectZipArchive, safeUnzipArchive, validateArchiveEntryPath } from './safeArchive'

interface CollectionState { fileCount: number; totalBytes: number }

async function collect(directory: string, prefix: string, output: Record<string, Uint8Array>, excludeEncrypted: boolean, state: CollectionState) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name); if (excludeEncrypted && relative.startsWith('backups/encrypted')) continue
    validateArchiveEntryPath(relative)
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) await collect(absolute, relative, output, excludeEncrypted, state)
    else if (entry.isFile()) {
      const information = await stat(absolute)
      state.fileCount++; state.totalBytes += information.size
      if (state.fileCount >= ARCHIVE_LIMITS.maxFileCount) throw new Error('バックアップ対象のファイル数が上限を超えています。')
      if (information.size > ARCHIVE_LIMITS.maxEntryUncompressedBytes) throw new Error(`バックアップ対象の「${relative}」が1ファイルの上限を超えています。`)
      if (state.totalBytes > ARCHIVE_LIMITS.maxTotalUncompressedBytes) throw new Error('バックアップ対象の合計サイズが上限を超えています。')
      output[relative] = new Uint8Array(await readFile(absolute))
    }
  }
}

export async function createEncryptedBackup(scope: 'workspace' | 'profile', passphrase: string, profileId?: string) {
  const workspace = await requireWorkspace(); const files: Record<string, Uint8Array> = {}; const state = { fileCount: 0, totalBytes: 0 }
  if (scope === 'profile') { if (!profileId) throw new Error('プロフィールが選択されていません。'); await collect(safeChild(path.join(workspace, 'profiles'), profileId), path.posix.join('profiles', profileId), files, false, state) }
  else await collect(workspace, '', files, true, state)
  const info = strToU8(JSON.stringify({ scope, profileId, createdAt: new Date().toISOString() }, null, 2)); state.fileCount++; state.totalBytes += info.byteLength
  if (state.fileCount > ARCHIVE_LIMITS.maxFileCount || state.totalBytes > ARCHIVE_LIMITS.maxTotalUncompressedBytes) throw new Error('バックアップ内容がアーカイブ上限を超えています。')
  files['backup-info.json'] = info
  const archive = zipSync(files, { level: 6 }); inspectZipArchive(archive)
  return encryptBackup(archive, passphrase, scope, profileId)
}

export async function restoreEncryptedBackup(bytes: Uint8Array, passphrase: string, selectedParent: string) {
  const decrypted = await decryptBackup(bytes, passphrase); let files: Record<string, Uint8Array>
  try { files = safeUnzipArchive(decrypted.plaintext) } catch (error) { throw new Error(`復号後のバックアップを安全に展開できません。復元先は変更していません。${error instanceof Error ? ` ${error.message}` : ''}`) }
  const names = Object.keys(files)
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-'); const destination = path.join(selectedParent, `MMC-Persona-Restored-${stamp}`); await mkdir(destination, { recursive: false })
  for (const [name, content] of Object.entries(files)) { const target = path.resolve(destination, ...name.split('/')); if (!target.startsWith(path.resolve(destination) + path.sep)) throw new Error('復元先外のパスを検出しました。'); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, content) }
  return { destination, header: decrypted.header, fileCount: names.length }
}
