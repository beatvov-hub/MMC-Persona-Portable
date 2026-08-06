import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCallback } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)
const MAGIC = 'MMC-PERSONA-BACKUP\n'
export interface BackupHeader { formatVersion: '1.0.0'; algorithm: 'aes-256-gcm'; kdf: 'scrypt'; salt: string; nonce: string; authTag: string; createdAt: string; scope: 'workspace' | 'profile'; profileId?: string }
function authenticatedHeader(header: Omit<BackupHeader, 'authTag'> | BackupHeader) { return Buffer.from(JSON.stringify({ formatVersion: header.formatVersion, algorithm: header.algorithm, kdf: header.kdf, salt: header.salt, nonce: header.nonce, createdAt: header.createdAt, scope: header.scope, ...(header.profileId ? { profileId: header.profileId } : {}) }), 'utf8') }

export async function encryptBackup(plaintext: Uint8Array, passphrase: string, scope: BackupHeader['scope'], profileId?: string) {
  if (passphrase.length < 10) throw new Error('パスフレーズは10文字以上にしてください。')
  const salt = randomBytes(16); const nonce = randomBytes(12); const key = await scrypt(passphrase, salt, 32) as Buffer
  const base = { formatVersion: '1.0.0' as const, algorithm: 'aes-256-gcm' as const, kdf: 'scrypt' as const, salt: salt.toString('base64'), nonce: nonce.toString('base64'), createdAt: new Date().toISOString(), scope, ...(profileId ? { profileId } : {}) }
  const cipher = createCipheriv('aes-256-gcm', key, nonce); cipher.setAAD(authenticatedHeader(base)); const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]); const authTag = cipher.getAuthTag()
  const header: BackupHeader = { ...base, authTag: authTag.toString('base64') }
  return Buffer.concat([Buffer.from(MAGIC + JSON.stringify(header) + '\n', 'utf8'), ciphertext])
}

export async function decryptBackup(encrypted: Uint8Array, passphrase: string): Promise<{ header: BackupHeader; plaintext: Uint8Array }> {
  const buffer = Buffer.from(encrypted); const magic = Buffer.from(MAGIC); if (!buffer.subarray(0, magic.length).equals(magic)) throw new Error('MMC暗号化バックアップ形式ではありません。')
  const headerEnd = buffer.indexOf(10, magic.length); if (headerEnd < 0) throw new Error('暗号化バックアップのヘッダーが壊れています。')
  let header: BackupHeader; try { header = JSON.parse(buffer.subarray(magic.length, headerEnd).toString('utf8')) } catch { throw new Error('暗号化バックアップのヘッダーを解析できません。') }
  if (header.formatVersion !== '1.0.0' || header.algorithm !== 'aes-256-gcm' || header.kdf !== 'scrypt') throw new Error('対応していない暗号化バックアップ形式です。')
  try {
    const key = await scrypt(passphrase, Buffer.from(header.salt, 'base64'), 32) as Buffer; const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(header.nonce, 'base64')); decipher.setAAD(authenticatedHeader(header)); decipher.setAuthTag(Buffer.from(header.authTag, 'base64'))
    return { header, plaintext: Buffer.concat([decipher.update(buffer.subarray(headerEnd + 1)), decipher.final()]) }
  } catch { throw new Error('復号できません。パスフレーズが違うか、バックアップが改ざん・破損しています。元データは変更していません。') }
}
