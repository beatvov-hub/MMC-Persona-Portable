import { readFile, stat } from 'node:fs/promises'
import { unzipSync } from 'fflate'

export interface ArchiveLimits {
  maxArchiveBytes: number
  maxFileCount: number
  maxEntryUncompressedBytes: number
  maxTotalUncompressedBytes: number
  maxCompressionRatio: number
  maxPathLength: number
  maxDirectoryDepth: number
}

export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxArchiveBytes: 64 * 1024 * 1024,
  maxFileCount: 1_000,
  maxEntryUncompressedBytes: 32 * 1024 * 1024,
  maxTotalUncompressedBytes: 128 * 1024 * 1024,
  maxCompressionRatio: 200,
  maxPathLength: 240,
  maxDirectoryDepth: 16
}

export const MAX_ARCHIVE_BYTES = ARCHIVE_LIMITS.maxArchiveBytes
export const MAX_FILE_COUNT = ARCHIVE_LIMITS.maxFileCount
export const MAX_ENTRY_UNCOMPRESSED_BYTES = ARCHIVE_LIMITS.maxEntryUncompressedBytes
export const MAX_TOTAL_UNCOMPRESSED_BYTES = ARCHIVE_LIMITS.maxTotalUncompressedBytes
export const MAX_COMPRESSION_RATIO = ARCHIVE_LIMITS.maxCompressionRatio
export const MAX_PATH_LENGTH = ARCHIVE_LIMITS.maxPathLength
export const MAX_DIRECTORY_DEPTH = ARCHIVE_LIMITS.maxDirectoryDepth

export interface ArchiveEntryMetadata {
  name: string
  compressedSize: number
  uncompressedSize: number
  directory: boolean
}

const decoder = new TextDecoder('utf-8', { fatal: true })
const u16 = (view: DataView, offset: number) => view.getUint16(offset, true)
const u32 = (view: DataView, offset: number) => view.getUint32(offset, true)

function mergedLimits(overrides?: Partial<ArchiveLimits>): ArchiveLimits { return { ...ARCHIVE_LIMITS, ...overrides } }

export function validateArchiveEntryPath(name: string, overrides?: Partial<ArchiveLimits>) {
  const limits = mergedLimits(overrides)
  if (!name || name.includes('\0')) throw new Error('アーカイブに空またはNUL文字を含むファイルパスがあります。')
  if (name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/u.test(name)) throw new Error('アーカイブに絶対パスまたはWindowsドライブパスが含まれています。')
  if (new TextEncoder().encode(name).length > limits.maxPathLength) throw new Error('アーカイブ内のファイルパスが長すぎます。')
  const pathName = name.endsWith('/') ? name.slice(0, -1) : name
  const segments = pathName.split('/')
  if (!pathName || segments.some((segment) => !segment || segment === '.' || segment === '..')) throw new Error('アーカイブにZip Slipにつながる不正なファイルパスがあります。')
  if (segments.some((segment) => ['__proto__', 'prototype', 'constructor'].includes(segment))) throw new Error('アーカイブに安全でないファイル名セグメントが含まれています。')
  if (segments.length > limits.maxDirectoryDepth) throw new Error('アーカイブ内のディレクトリ階層が上限を超えています。')
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView) {
  const minimum = Math.max(0, bytes.length - 65_557)
  for (let offset = bytes.length - 22; offset >= minimum; offset--) {
    if (u32(view, offset) !== 0x06054b50) continue
    const commentLength = u16(view, offset + 20)
    if (offset + 22 + commentLength === bytes.length) return offset
  }
  throw new Error('ZIPの中央ディレクトリが見つかりません。')
}

export function inspectZipArchive(bytes: Uint8Array, overrides?: Partial<ArchiveLimits>): ArchiveEntryMetadata[] {
  const limits = mergedLimits(overrides)
  if (bytes.byteLength > limits.maxArchiveBytes) throw new Error('アーカイブの圧縮ファイルサイズが上限を超えています。')
  if (bytes.byteLength < 22) throw new Error('ZIPファイルが短すぎるか壊れています。')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocd = findEndOfCentralDirectory(bytes, view)
  const diskNumber = u16(view, eocd + 4); const centralDisk = u16(view, eocd + 6)
  const diskEntries = u16(view, eocd + 8); const totalEntries = u16(view, eocd + 10)
  const centralSize = u32(view, eocd + 12); const centralOffset = u32(view, eocd + 16)
  if (diskNumber !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) throw new Error('分割ZIPは安全のため読み込めません。')
  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error('ZIP64形式は安全のため読み込めません。')
  if (totalEntries > limits.maxFileCount) throw new Error('アーカイブ内のファイル数が上限を超えています。')
  if (centralOffset + centralSize > eocd) throw new Error('ZIPの中央ディレクトリ位置が不正です。')

  const entries: ArchiveEntryMetadata[] = []
  const names = new Set<string>()
  let totalUncompressed = 0; let offset = centralOffset
  for (let index = 0; index < totalEntries; index++) {
    if (offset + 46 > centralOffset + centralSize || u32(view, offset) !== 0x02014b50) throw new Error('ZIPの中央ディレクトリ項目が不正です。')
    const madeBy = u16(view, offset + 4); const flags = u16(view, offset + 8); const method = u16(view, offset + 10)
    const compressedSize = u32(view, offset + 20); const uncompressedSize = u32(view, offset + 24)
    const nameLength = u16(view, offset + 28); const extraLength = u16(view, offset + 30); const commentLength = u16(view, offset + 32)
    const externalAttributes = u32(view, offset + 38); const localOffset = u32(view, offset + 42)
    const next = offset + 46 + nameLength + extraLength + commentLength
    if (next > centralOffset + centralSize) throw new Error('ZIPのファイル名または拡張領域が不正です。')
    if (flags & 1) throw new Error('ZIP内で個別暗号化されたファイルは読み込めません。')
    if (method !== 0 && method !== 8) throw new Error('未対応のZIP圧縮方式が含まれています。')
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) throw new Error('ZIP64項目は安全のため読み込めません。')
    let name: string
    try { name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)) } catch { throw new Error('ZIP内のファイル名がUTF-8として不正です。') }
    validateArchiveEntryPath(name, limits)
    if (name.endsWith('/')) throw new Error('アーカイブに明示的なディレクトリエントリが含まれています。ファイルだけを含む形式で再生成してください。')
    const folded = name.toLocaleLowerCase('en-US')
    if (names.has(folded)) throw new Error('アーカイブに大文字小文字だけが異なる重複パスがあります。')
    names.add(folded)
    const unixMode = externalAttributes >>> 16; const host = madeBy >>> 8
    if (host === 3 && (unixMode & 0o170000) === 0o120000) throw new Error('アーカイブにシンボリックリンクが含まれています。')
    if (uncompressedSize > limits.maxEntryUncompressedBytes) throw new Error(`アーカイブ内の「${name}」は展開後サイズが上限を超えています。`)
    totalUncompressed += uncompressedSize
    if (totalUncompressed > limits.maxTotalUncompressedBytes) throw new Error('アーカイブの展開後合計サイズが上限を超えています。')
    const ratio = uncompressedSize === 0 ? 0 : uncompressedSize / Math.max(1, compressedSize)
    if (ratio > limits.maxCompressionRatio) throw new Error(`アーカイブ内の「${name}」は圧縮率が異常です。`)
    if (localOffset + 30 > centralOffset || u32(view, localOffset) !== 0x04034b50) throw new Error('ZIPのローカルファイルヘッダーが不正です。')
    const localNameLength = u16(view, localOffset + 26); const localExtraLength = u16(view, localOffset + 28)
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength
    if (dataOffset + compressedSize > centralOffset) throw new Error('ZIPの圧縮データ位置が不正です。')
    let localName: string
    try { localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)) } catch { throw new Error('ZIP内のローカルファイル名が不正です。') }
    if (localName !== name) throw new Error('ZIP内でファイル名情報が一致しません。')
    entries.push({ name, compressedSize, uncompressedSize, directory: name.endsWith('/') })
    offset = next
  }
  if (offset !== centralOffset + centralSize) throw new Error('ZIPの中央ディレクトリサイズが一致しません。')
  return entries
}

export function safeUnzipArchive(bytes: Uint8Array, overrides?: Partial<ArchiveLimits>): Record<string, Uint8Array> {
  const entries = inspectZipArchive(bytes, overrides)
  let files: Record<string, Uint8Array>
  try { files = unzipSync(bytes) } catch { throw new Error('安全検査後にZIPを展開できませんでした。ファイルが壊れています。') }
  const expected = new Map(entries.map((entry) => [entry.name, entry]))
  if (Object.keys(files).length !== entries.length) throw new Error('ZIPのファイル一覧が中央ディレクトリと一致しません。')
  for (const [name, content] of Object.entries(files)) {
    const entry = expected.get(name)
    if (!entry || content.byteLength !== entry.uncompressedSize) throw new Error(`ZIP内の「${name}」は申告された展開後サイズと一致しません。`)
  }
  return files
}

export async function readArchiveFileSafely(file: string, maxBytes = MAX_ARCHIVE_BYTES) {
  const information = await stat(file)
  if (!information.isFile()) throw new Error('選択されたアーカイブが通常ファイルではありません。')
  if (information.size > maxBytes) throw new Error('アーカイブの圧縮ファイルサイズが上限を超えています。')
  return new Uint8Array(await readFile(file))
}
