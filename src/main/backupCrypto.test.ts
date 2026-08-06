import { describe, expect, it } from 'vitest'
import { decryptBackup, encryptBackup } from './backupCrypto'

describe('AES-256-GCM暗号化バックアップ', () => {
  it('暗号化・復号でき、パスフレーズをヘッダーへ保存しない', async () => { const encrypted = await encryptBackup(new TextEncoder().encode('秘密データ'), 'long-passphrase', 'workspace'); expect(Buffer.from(encrypted).toString('utf8')).not.toContain('long-passphrase'); const result = await decryptBackup(encrypted, 'long-passphrase'); expect(new TextDecoder().decode(result.plaintext)).toBe('秘密データ'); expect(result.header.algorithm).toBe('aes-256-gcm') })
  it('誤ったパスフレーズで復号できない', async () => { const encrypted = await encryptBackup(new Uint8Array([1, 2, 3]), 'correct-passphrase', 'profile'); await expect(decryptBackup(encrypted, 'wrong-passphrase')).rejects.toThrow('復号できません') })
  it('改ざんを認証タグで検知する', async () => { const encrypted = await encryptBackup(new Uint8Array([1, 2, 3]), 'correct-passphrase', 'workspace'); const last = encrypted.length - 1; encrypted[last] = encrypted[last]! ^ 1; await expect(decryptBackup(encrypted, 'correct-passphrase')).rejects.toThrow('改ざん・破損') })
  it('暗号ヘッダーのscope改ざんも検知する', async () => { const encrypted = Buffer.from(await encryptBackup(new Uint8Array([1, 2, 3]), 'correct-passphrase', 'workspace')); const magicEnd = encrypted.indexOf(10); const headerEnd = encrypted.indexOf(10, magicEnd + 1); const header = JSON.parse(encrypted.subarray(magicEnd + 1, headerEnd).toString('utf8')); header.scope = 'profile'; const changed = Buffer.concat([encrypted.subarray(0, magicEnd + 1), Buffer.from(JSON.stringify(header) + '\n'), encrypted.subarray(headerEnd + 1)]); await expect(decryptBackup(changed, 'correct-passphrase')).rejects.toThrow('改ざん・破損') })
})
