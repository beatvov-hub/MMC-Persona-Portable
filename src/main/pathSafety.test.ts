import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { portableRelativePath, safeChild, safeFileBaseName } from './pathSafety'

describe('クロスプラットフォームパス', () => {
  it('POSIX形式の相対パスを扱う', () => { expect(portableRelativePath('docs/persona.md')).toBe('docs/persona.md') })
  it('Windows形式を移植可能な区切りへ正規化する', () => { expect(portableRelativePath('docs\\persona.md')).toBe('docs/persona.md') })
  it('Windows絶対パスと親参照を拒否する', () => {
    expect(() => portableRelativePath('C:\\Users\\name\\secret.md')).toThrow(); expect(() => portableRelativePath('../secret.md')).toThrow()
  })
  it('識別子によるワークスペース脱出を拒否する', () => {
    expect(safeChild(path.resolve('/tmp/workspace'), 'profile-1', 'profile.json')).toContain('profile-1')
    expect(() => safeChild('/tmp/workspace', '..')).toThrow()
  })
  it('Windowsで禁止されるファイル名文字を除去する', () => { expect(safeFileBaseName('A/B:Profile?')).toBe('A_B_Profile_'); expect(safeFileBaseName('CON')).toBe('profile') })
  it('日本語名を保持し、長いファイル名を安全な長さへ制限する', () => { expect(safeFileBaseName('編集担当・アカリ')).toBe('編集担当・アカリ'); expect(Array.from(safeFileBaseName('長'.repeat(180))).length).toBe(100) })
})
