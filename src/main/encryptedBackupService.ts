import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { decryptBackup, encryptBackup } from './backupCrypto'
import { requireWorkspace, safeChild } from './workspace'

async function collect(directory: string, prefix: string, output: Record<string, Uint8Array>, excludeEncrypted: boolean) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name); if (excludeEncrypted && relative.startsWith('backups/encrypted')) continue
    const absolute = path.join(directory, entry.name); if (entry.isDirectory()) await collect(absolute, relative, output, excludeEncrypted); else if (entry.isFile()) output[relative] = new Uint8Array(await readFile(absolute))
  }
}

export async function createEncryptedBackup(scope: 'workspace' | 'profile', passphrase: string, profileId?: string) {
  const workspace = await requireWorkspace(); const files: Record<string, Uint8Array> = {}
  if (scope === 'profile') { if (!profileId) throw new Error('プロフィールが選択されていません。'); await collect(safeChild(path.join(workspace, 'profiles'), profileId), path.posix.join('profiles', profileId), files, false) }
  else await collect(workspace, '', files, true)
  files['backup-info.json'] = strToU8(JSON.stringify({ scope, profileId, createdAt: new Date().toISOString() }, null, 2))
  return encryptBackup(zipSync(files, { level: 6 }), passphrase, scope, profileId)
}

export async function restoreEncryptedBackup(bytes: Uint8Array, passphrase: string, selectedParent: string) {
  const decrypted = await decryptBackup(bytes, passphrase); let files: Record<string, Uint8Array>
  try { files = unzipSync(decrypted.plaintext) } catch { throw new Error('復号後のバックアップ内容が壊れています。復元先は変更していません。') }
  const names = Object.keys(files); if (names.some((name) => !name || name.startsWith('/') || name.includes('..') || name.includes('\\'))) throw new Error('バックアップに不正なパスが含まれています。復元を中止しました。')
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-'); const destination = path.join(selectedParent, `MMC-Persona-Restored-${stamp}`); await mkdir(destination, { recursive: false })
  for (const [name, content] of Object.entries(files)) { const target = path.resolve(destination, ...name.split('/')); if (!target.startsWith(path.resolve(destination) + path.sep)) throw new Error('復元先外のパスを検出しました。'); await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, content) }
  return { destination, header: decrypted.header, fileCount: names.length }
}
