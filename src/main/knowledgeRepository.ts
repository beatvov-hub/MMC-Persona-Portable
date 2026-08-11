import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { knowledgeMarkdown, knowledgeSourceSchema, knowledgeToProfileSource, normalizeImportedKnowledge, type KnowledgeSource, type KnowledgeSummary, type RestoreKnowledgeRequest, type SaveKnowledgeRequest } from '../shared/knowledge'
import { requireWorkspace, safeChild } from './workspace'
import { listProfiles, readProfile } from './repository'

const pretty = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
const cleanTime = (iso: string) => iso.replaceAll(':', '-').replaceAll('.', '-')
const loadedFingerprints = new Map<string, string>()
const fingerprint = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

async function root() {
  const workspace = await requireWorkspace()
  const dir = safeChild(workspace, 'knowledge')
  await Promise.all([mkdir(safeChild(dir, 'sources'), { recursive: true }), mkdir(safeChild(dir, 'history'), { recursive: true }), mkdir(safeChild(dir, 'exports'), { recursive: true })])
  return dir
}

async function sourceFile(sourceId: string) { return safeChild(await root(), 'sources', `${sourceId}.json`) }

async function atomicWrite(file: string, content: string) {
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, content, 'utf8')
  await rename(temp, file)
}

async function readSourceFile(file: string): Promise<KnowledgeSource> {
  return normalizeImportedKnowledge(JSON.parse(await readFile(file, 'utf8')))
}

async function referenceCounts() {
  const counts = new Map<string, number>()
  for (const summary of await listProfiles()) {
    try {
      const profile = await readProfile(summary.profileId)
      for (const source of profile.sources) {
        if (!source.location.startsWith('knowledge://')) continue
        const id = source.location.slice('knowledge://'.length)
        counts.set(id, (counts.get(id) || 0) + 1)
      }
    } catch { /* broken profiles are diagnosed elsewhere */ }
  }
  return counts
}

export async function listKnowledgeSources(): Promise<KnowledgeSummary[]> {
  const dir = safeChild(await root(), 'sources')
  const counts = await referenceCounts()
  const output: KnowledgeSummary[] = []
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const source = await readSourceFile(safeChild(dir, name))
      output.push({
        sourceId: source.sourceId,
        title: source.meta.title,
        slug: source.meta.slug,
        contentType: source.meta.contentType,
        category: source.meta.category,
        status: source.meta.status,
        visibility: source.meta.visibility,
        updatedAt: source.meta.updatedAt,
        tags: source.meta.tags,
        referenceCount: counts.get(source.sourceId) || 0
      })
    } catch { /* invalid source is skipped in list */ }
  }
  return output.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function readKnowledgeSource(sourceId: string) {
  const file = await sourceFile(sourceId)
  const raw = await readFile(file, 'utf8')
  const source = await readSourceFile(file)
  loadedFingerprints.set(sourceId, fingerprint(raw))
  return source
}

export async function saveKnowledgeSource(request: SaveKnowledgeRequest) {
  const parsed = knowledgeSourceSchema.safeParse(request.source)
  if (!parsed.success) throw new Error(`Knowledgeを保存できません: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' / ')}`)

  const source = structuredClone(parsed.data)
  const file = await sourceFile(source.sourceId)
  let previous: KnowledgeSource | null = null
  try { previous = await readSourceFile(file) } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || (error as NodeJS.ErrnoException).code !== 'ENOENT') {
      try { await readFile(file); throw error } catch (probe) {
        if (probe instanceof Error && 'code' in probe && (probe as NodeJS.ErrnoException).code === 'ENOENT') previous = null
        else throw error
      }
    }
  }
  if (previous) {
    const loaded = loadedFingerprints.get(source.sourceId)
    if (request.expectedUpdatedAt && loaded && loaded !== fingerprint(await readFile(file, 'utf8'))) throw new Error('保存中にKnowledge JSONが外部変更されました。元データは変更されていません。')
    const historyName = `${previous.meta.slug || previous.sourceId}-${cleanTime(new Date().toISOString())}.json`
    await atomicWrite(safeChild(await root(), 'history', historyName), pretty(previous))
  }

  const now = new Date().toISOString()
  source.meta.updatedAt = now
  if (!previous) source.meta.createdAt = source.meta.createdAt || now
  source.changeLog.push({ changeLogId: randomUUID(), changedAt: now, reason: previous ? '保存' : '新規作成', summary: request.changeSummary || '', sections: request.changedSections || [] })
  const output = pretty(source)
  await atomicWrite(file, output)
  loadedFingerprints.set(source.sourceId, fingerprint(output))
  return source
}

export async function importKnowledgeText(name: string, content: string) {
  return saveKnowledgeSource({ source: normalizeImportedKnowledge({
    schemaVersion: '1.0.0',
    sourceId: '',
    meta: { title: name.replace(/\.(md|markdown|txt)$/i, ''), contentType: 'document' },
    content: { sections: [{ sectionId: randomUUID(), title: name.replace(/\.(md|markdown|txt)$/i, ''), body: content.replaceAll('\r\n', '\n'), tags: [] }] }
  }) })
}

export async function importKnowledgeJson(raw: string) {
  return saveKnowledgeSource({ source: normalizeImportedKnowledge(JSON.parse(raw)) })
}

export async function removeKnowledgeSource(sourceId: string) { await rm(await sourceFile(sourceId)) }

export async function listKnowledgeHistory(sourceId: string) {
  const dir = safeChild(await root(), 'history')
  const entries = []
  for (const name of await readdir(dir)) {
    try {
      const source = await readSourceFile(safeChild(dir, name))
      if (source.sourceId === sourceId) entries.push({ fileName: name, version: source.meta.slug, savedAt: source.meta.updatedAt, reason: source.changeLog.at(-1)?.reason || '', summary: source.changeLog.at(-1)?.summary || '', sections: source.changeLog.at(-1)?.sections || [] })
    } catch { /* skip */ }
  }
  return entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export async function readKnowledgeHistory(sourceId: string, fileName: string) {
  const source = await readSourceFile(safeChild(await root(), 'history', fileName))
  if (source.sourceId !== sourceId) throw new Error('指定した履歴はこのKnowledge Sourceのものではありません。')
  return source
}

export async function restoreKnowledgeSource(request: RestoreKnowledgeRequest) {
  const current = await readKnowledgeSource(request.sourceId)
  const source = await readKnowledgeHistory(request.sourceId, request.historyFile)
  source.changeLog = structuredClone(current.changeLog)
  source.meta.createdAt = current.meta.createdAt
  source.meta.updatedAt = current.meta.updatedAt
  return saveKnowledgeSource({ source, expectedUpdatedAt: current.meta.updatedAt, changeSummary: request.reason, changedSections: ['restore'] })
}

export async function knowledgeSourceAsProfileSource(sourceId: string) {
  return knowledgeToProfileSource(await readKnowledgeSource(sourceId))
}

export async function previewKnowledgeMarkdown(sourceId: string) {
  return knowledgeMarkdown(await readKnowledgeSource(sourceId))
}

export async function saveKnowledgeMarkdown(sourceId: string, destination?: string) {
  const source = await readKnowledgeSource(sourceId)
  const markdown = knowledgeMarkdown(source)
  const file = destination || safeChild(await root(), 'exports', `${source.meta.slug || source.sourceId}.md`)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, markdown.replaceAll('\r\n', '\n'), 'utf8')
  return file
}
