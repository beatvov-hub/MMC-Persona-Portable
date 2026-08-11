import { z } from 'zod'
import { isSafeJsonPointer } from './jsonPointer'
import type { ProfileSource } from './profile'

export const KNOWLEDGE_SCHEMA_VERSION = '1.0.0' as const

const isoDate = z.string().datetime({ offset: true })
const optionalIsoDate = z.union([isoDate, z.literal('')])
const safePointer = z.string().refine(isSafeJsonPointer, '安全なJSON Pointer形式で入力してください')

export const knowledgeContentTypeSchema = z.enum(['company_profile', 'timeline', 'periodic_context', 'document'])
export const knowledgeVisibilitySchema = z.enum(['public', 'internal', 'confidential', 'never_export'])
export const knowledgeStatusSchema = z.enum(['draft', 'active', 'archived'])

export const knowledgeChangeLogSchema = z.object({
  changeLogId: z.uuid(), changedAt: isoDate, reason: z.string(), summary: z.string(), sections: z.array(z.string())
}).passthrough()

const companyProfileContentSchema = z.object({
  basicInfo: z.object({ name: z.string(), foundedAt: z.string(), representative: z.string(), representativeRole: z.string(), summary: z.string() }).passthrough(),
  business: z.object({ description: z.string(), positioning: z.string() }).passthrough(),
  philosophy: z.object({ managementPhilosophy: z.array(z.string()), corporatePhilosophy: z.string(), vision: z.string(), mission: z.array(z.string()), motto: z.string(), slogan: z.string() }).passthrough(),
  principles: z.array(z.string()),
  culture: z.object({ companyCulture: z.string(), commonRules: z.array(z.string()), benefits: z.array(z.string()), hiringPolicy: z.string() }).passthrough(),
  notes: z.array(z.string())
}).passthrough()

const timelineContentSchema = z.object({
  events: z.array(z.object({
    eventId: z.uuid(), date: z.string(), title: z.string(), summary: z.string(), details: z.array(z.string()), tags: z.array(z.string()), visibility: knowledgeVisibilitySchema
  }).passthrough())
}).passthrough()

const periodicContextContentSchema = z.object({
  period: z.object({ label: z.string(), from: z.string(), to: z.string() }).passthrough(),
  sections: z.array(z.object({ sectionId: z.uuid(), title: z.string(), items: z.array(z.string()) }).passthrough())
}).passthrough()

const documentContentSchema = z.object({
  sections: z.array(z.object({ sectionId: z.uuid(), title: z.string(), body: z.string(), tags: z.array(z.string()) }).passthrough())
}).passthrough()

export const knowledgeSourceSchema = z.object({
  schemaVersion: z.literal(KNOWLEDGE_SCHEMA_VERSION),
  sourceId: z.uuid(),
  meta: z.object({
    title: z.string(), slug: z.string(), contentType: knowledgeContentTypeSchema, category: z.string(), description: z.string(),
    status: knowledgeStatusSchema, visibility: knowledgeVisibilitySchema, isCanonical: z.boolean(), tags: z.array(z.string()),
    createdAt: isoDate, updatedAt: isoDate, validFrom: optionalIsoDate, validUntil: optionalIsoDate, reviewAt: optionalIsoDate
  }).passthrough(),
  usage: z.object({
    allowGeneralUse: z.boolean(), allowPersonaUse: z.boolean(), allowLoungeUse: z.boolean(), allowArticleUse: z.boolean(),
    allowExternalAI: z.boolean(), allowPackExport: z.boolean()
  }).passthrough(),
  content: z.union([companyProfileContentSchema, timelineContentSchema, periodicContextContentSchema, documentContentSchema]),
  changeLog: z.array(knowledgeChangeLogSchema)
}).passthrough()

export type KnowledgeSource = z.infer<typeof knowledgeSourceSchema>
export type KnowledgeContentType = z.infer<typeof knowledgeContentTypeSchema>
export type KnowledgeVisibility = z.infer<typeof knowledgeVisibilitySchema>
export type KnowledgeStatus = z.infer<typeof knowledgeStatusSchema>
export type KnowledgeChangeLog = z.infer<typeof knowledgeChangeLogSchema>

export interface KnowledgeSummary {
  sourceId: string
  title: string
  slug: string
  contentType: KnowledgeContentType
  category: string
  status: KnowledgeStatus
  visibility: KnowledgeVisibility
  updatedAt: string
  tags: string[]
  referenceCount: number
}

export interface SaveKnowledgeRequest {
  source: KnowledgeSource
  expectedUpdatedAt?: string
  changeSummary?: string
  changedSections?: string[]
}

export interface RestoreKnowledgeRequest { sourceId: string; historyFile: string; reason: string }

export function safeKnowledgeSlug(value: string) {
  const normalized = value.trim().toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9ぁ-んァ-ン一-龥ー]+/g, '-').replace(/^-+|-+$/g, '')
  return normalized || 'knowledge-source'
}

export function createKnowledgeSourceFromText(name: string, content: string, now = new Date().toISOString(), id = crypto.randomUUID()): KnowledgeSource {
  const title = name.replace(/\.(md|markdown|txt)$/i, '')
  return {
    schemaVersion: KNOWLEDGE_SCHEMA_VERSION,
    sourceId: id,
    meta: {
      title,
      slug: safeKnowledgeSlug(title),
      contentType: 'document',
      category: inferKnowledgeCategory(title),
      description: '',
      status: 'active',
      visibility: 'internal',
      isCanonical: true,
      tags: [],
      createdAt: now,
      updatedAt: now,
      validFrom: '',
      validUntil: '',
      reviewAt: ''
    },
    usage: { allowGeneralUse: true, allowPersonaUse: true, allowLoungeUse: true, allowArticleUse: true, allowExternalAI: false, allowPackExport: true },
    content: { sections: [{ sectionId: crypto.randomUUID(), title, body: content.replaceAll('\r\n', '\n'), tags: [] }] },
    changeLog: [{ changeLogId: crypto.randomUUID(), changedAt: now, reason: 'テキスト取り込み', summary: `${name}から作成`, sections: ['content'] }]
  }
}

export function createEmptyKnowledgeSource(contentType: KnowledgeContentType, now = new Date().toISOString(), id = crypto.randomUUID()): KnowledgeSource {
  const source = createKnowledgeSourceFromText('新しい情報源', '', now, id)
  source.meta.contentType = contentType
  source.meta.title = contentType === 'company_profile' ? '会社・プロジェクト概要' : contentType === 'timeline' ? '沿革・履歴' : contentType === 'periodic_context' ? '期間情報' : '文書・ルール'
  source.meta.slug = safeKnowledgeSlug(source.meta.title)
  source.content = contentType === 'company_profile' ? {
    basicInfo: { name: '', foundedAt: '', representative: '', representativeRole: '', summary: '' },
    business: { description: '', positioning: '' },
    philosophy: { managementPhilosophy: [], corporatePhilosophy: '', vision: '', mission: [], motto: '', slogan: '' },
    principles: [], culture: { companyCulture: '', commonRules: [], benefits: [], hiringPolicy: '' }, notes: []
  } : contentType === 'timeline' ? { events: [] } : contentType === 'periodic_context' ? { period: { label: '', from: '', to: '' }, sections: [] } : { sections: [] }
  return source
}

export function knowledgeToProfileSource(source: KnowledgeSource): ProfileSource {
  return {
    sourceId: crypto.randomUUID(),
    name: source.meta.title || source.sourceId,
    type: 'internal_document',
    location: `knowledge://${source.sourceId}`,
    purpose: 'Knowledge Libraryの参照',
    priority: source.meta.isCanonical ? 5 : 3,
    reliability: source.meta.isCanonical ? 5 : 3,
    updateFrequency: 'as_needed',
    lastCheckedAt: source.meta.updatedAt,
    notes: '',
    isPublic: source.meta.visibility === 'public',
    isCanonical: source.meta.isCanonical
  }
}

export function knowledgeMarkdown(source: KnowledgeSource) {
  const header = `# ${source.meta.title || '名称未設定'}\n\n> ${source.meta.contentType} / ${source.meta.visibility} / updated ${source.meta.updatedAt}\n\n`
  const content: any = source.content
  if (Array.isArray(content.sections)) return header + content.sections.map((section: any) => `## ${section.title || '無題'}\n\n${section.body ?? (section.items || []).map((item: string) => `- ${item}`).join('\n')}`).join('\n\n') + '\n'
  if (Array.isArray(content.events)) return header + content.events.map((event: any) => `## ${event.date}\n\n### ${event.title || '無題'}\n\n${event.summary}\n\n${(event.details || []).map((item: string) => `- ${item}`).join('\n')}`).join('\n\n') + '\n'
  const c = content
  return `${header}## 基本情報\n\n${c.basicInfo.summary}\n\n## 事業\n\n${c.business.description}\n\n## 理念\n\n${[...c.philosophy.managementPhilosophy, c.philosophy.corporatePhilosophy, c.philosophy.vision, ...c.philosophy.mission].filter(Boolean).map((item) => `- ${item}`).join('\n')}\n`
}

export function normalizeImportedKnowledge(input: unknown, now = new Date().toISOString(), makeId = () => crypto.randomUUID()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Knowledge JSONのルートはオブジェクトである必要があります。')
  const raw = structuredClone(input as Record<string, any>)
  if (raw.schemaVersion !== KNOWLEDGE_SCHEMA_VERSION) throw new Error(`Knowledge Schema ${String(raw.schemaVersion || 'unknown')} は読み込めません。`)
  if (!raw.sourceId) raw.sourceId = makeId()
  else if (!z.uuid().safeParse(raw.sourceId).success) throw new Error('sourceIdはUUID形式で入力してください。')
  raw.meta = raw.meta && typeof raw.meta === 'object' ? raw.meta : {}
  if (!raw.meta.createdAt) raw.meta.createdAt = now
  if (!raw.meta.updatedAt) raw.meta.updatedAt = raw.meta.createdAt
  raw.meta.title ||= '名称未設定'
  raw.meta.slug ||= safeKnowledgeSlug(raw.meta.title)
  raw.meta.contentType ||= 'document'
  raw.meta.category ||= inferKnowledgeCategory(raw.meta.title)
  raw.meta.description ||= ''
  raw.meta.status ||= 'active'
  raw.meta.visibility ||= 'internal'
  raw.meta.isCanonical ??= true
  raw.meta.tags = Array.isArray(raw.meta.tags) ? raw.meta.tags.filter((tag: unknown): tag is string => typeof tag === 'string') : []
  raw.meta.validFrom ||= ''; raw.meta.validUntil ||= ''; raw.meta.reviewAt ||= ''
  raw.usage ||= {}
  raw.usage = { allowGeneralUse: true, allowPersonaUse: true, allowLoungeUse: true, allowArticleUse: true, allowExternalAI: false, allowPackExport: true, ...raw.usage }
  raw.content ||= { sections: [] }
  raw.changeLog = Array.isArray(raw.changeLog) ? raw.changeLog : []
  return knowledgeSourceSchema.parse(raw)
}

export function validateKnowledgeReferences(paths: string[]) {
  return paths.filter((value) => value.startsWith('knowledge://') && !z.uuid().safeParse(value.slice('knowledge://'.length)).success)
}

export function isSafeKnowledgePointer(path: string) {
  return safePointer.safeParse(path).success
}

function inferKnowledgeCategory(title: string) {
  if (title.includes('会社概要')) return '会社'
  if (title.includes('沿革')) return '履歴'
  if (title.includes('ラウンジ')) return '現在情報'
  if (title.includes('通貨') || title.includes('制度')) return '制度'
  return '文書'
}
