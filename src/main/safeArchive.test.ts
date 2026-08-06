import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { inspectZipArchive, safeUnzipArchive } from './safeArchive'

describe('安全なZIP検査', () => {
  it('正常なZIPを事前検査して展開する', () => {
    const files = safeUnzipArchive(zipSync({ 'folder/profile.json': strToU8('{}') }))
    expect(Object.keys(files)).toEqual(['folder/profile.json'])
  })

  it.each(['../escape.json', '/absolute.json', 'C:/windows.json', 'a/../../escape.json'])('危険なパスを拒否する: %s', (name) => {
    expect(() => inspectZipArchive(zipSync({ [name]: strToU8('x') }))).toThrow(/Zip Slip|絶対パス/)
  })
  it('オブジェクトprototypeを汚染し得るファイル名を拒否する', () => {
    expect(() => inspectZipArchive(zipSync({ '__proto__/polluted.txt': strToU8('x') }))).toThrow('安全でないファイル名')
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
  it('復元時の曖昧さを避けるため明示的なディレクトリエントリを拒否する', () => {
    expect(() => inspectZipArchive(zipSync({ 'folder/': strToU8('') }))).toThrow('ディレクトリエントリ')
  })

  it('大文字小文字だけが異なる重複パスを拒否する', () => {
    expect(() => inspectZipArchive(zipSync({ 'A.json': strToU8('1'), 'a.json': strToU8('2') }))).toThrow('重複パス')
  })

  it('ファイル数・個別・合計サイズの上限を小さなfixtureで検証する', () => {
    const three = zipSync({ 'a': strToU8('1'), 'b': strToU8('2'), 'c': strToU8('3') })
    expect(() => inspectZipArchive(three, { maxFileCount: 2 })).toThrow('ファイル数')
    const two = zipSync({ 'a': strToU8('1234'), 'b': strToU8('5678') }, { level: 0 })
    expect(() => inspectZipArchive(two, { maxEntryUncompressedBytes: 3 })).toThrow('展開後サイズ')
    expect(() => inspectZipArchive(two, { maxTotalUncompressedBytes: 7 })).toThrow('合計サイズ')
  })

  it('圧縮ファイルサイズ・圧縮率・パス長・階層上限を検証する', () => {
    const compressed = zipSync({ 'a.txt': strToU8('a'.repeat(1_000)) }, { level: 9 })
    expect(() => inspectZipArchive(compressed, { maxArchiveBytes: compressed.length - 1 })).toThrow('圧縮ファイルサイズ')
    expect(() => inspectZipArchive(compressed, { maxCompressionRatio: 2 })).toThrow('圧縮率')
    expect(() => inspectZipArchive(zipSync({ 'long-name.txt': strToU8('x') }), { maxPathLength: 5 })).toThrow('長すぎ')
    expect(() => inspectZipArchive(zipSync({ 'a/b/c.txt': strToU8('x') }), { maxDirectoryDepth: 2 })).toThrow('階層')
  })

  it('Unix symlink属性を持つ項目を拒否する', () => {
    const bytes = Buffer.from(zipSync({ 'link': strToU8('target') }, { level: 0 }))
    const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    bytes.writeUInt16LE((3 << 8) | 20, central + 4)
    bytes.writeUInt32LE((0o120777 * 65_536) >>> 0, central + 38)
    expect(() => inspectZipArchive(bytes)).toThrow('シンボリックリンク')
  })
})
