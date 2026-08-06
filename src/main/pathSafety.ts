import path from 'node:path'

export function safeChild(root: string, ...segments: string[]) {
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\') || segment.includes('\0')) throw new Error('不正なファイル名または識別子です。')
  }
  const resolvedRoot = path.resolve(root)
  const candidate = path.resolve(resolvedRoot, ...segments)
  if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) throw new Error('ワークスペース外のパスは使用できません。')
  return candidate
}

export function portableRelativePath(value: string) {
  const normalized = value.replaceAll('\\', '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized) || normalized.split('/').includes('..')) throw new Error('ワークスペース外を指すパスは保存できません。')
  return normalized.split('/').filter((part) => part && part !== '.').join('/')
}

export function safeFileBaseName(value: string) {
  const forbidden = '<>:"/\\|?*'
  const portable = Array.from(value, (character) => character.charCodeAt(0) < 32 || forbidden.includes(character) ? '_' : character).join('')
  const cleaned = portable.replace(/[. ]+$/g, '').trim().slice(0, 100)
  const reserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i
  return !cleaned || reserved.test(cleaned) ? 'profile' : cleaned
}
