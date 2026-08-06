import { z } from 'zod'
import { isSafeJsonPointer } from './jsonPointer'

export const CURRENT_SCHEMA_VERSION = '1.4.0' as const
const textList = z.array(z.string())
const isoDate = z.string().datetime({ offset: true })
const optionalIsoDate = z.union([isoDate, z.literal('')])
const semver = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'Semantic Versioning形式（例: 1.0.0）で入力してください')
const safePointer = z.string().refine(isSafeJsonPointer, '安全なJSON Pointer形式で入力してください')

export const profileStatusSchema = z.enum(['draft', 'active', 'review', 'archived'])
export const profileTypeSchema = z.enum(['ai_employee', 'ai_persona', 'ai_agent', 'external_partner', 'assistant', 'character', 'other'])
export const visibilitySchema = z.enum(['public', 'internal', 'confidential', 'never_export'])
export const sourceTypeMetadataSchema = z.enum(['manual', 'ai_proposal', 'imported_json', 'imported_markdown', 'conversation_log', 'local_file', 'external_file', 'migrated', 'unknown'])
export const reviewStatusSchema = z.enum(['unreviewed', 'reviewed', 'approved', 'rejected', 'needs_review'])
export const permanenceSchema = z.enum(['permanent', 'long_term', 'temporary'])

export const fieldMetadataEntrySchema = z.object({
  sourceType: sourceTypeMetadataSchema, sourceReferences: z.array(z.string()), visibility: visibilitySchema,
  reviewStatus: reviewStatusSchema, approvedBy: z.string(), approvedAt: optionalIsoDate,
  lastReviewedAt: optionalIsoDate, notes: z.string()
}).passthrough()

export const stableTextItemSchema = z.object({ itemId: z.uuid(), text: z.string() }).passthrough()

export const relationshipSchema = z.object({
  relationshipId: z.uuid(), targetProfileId: z.string(), targetName: z.string(), type: z.string(),
  description: z.string(), howToAddress: z.string(), evaluationFromTarget: z.string(),
  sharedResponsibilities: textList, notes: textList, importance: z.number().int().min(1).max(5).default(3)
}).passthrough()

export const sourceSchema = z.object({
  sourceId: z.uuid(), name: z.string(),
  type: z.enum(['local_file', 'website', 'google_drive', 'github', 'internal_document', 'conversation_log', 'database', 'other']),
  location: z.string(), purpose: z.string(), priority: z.number().int().min(1).max(5), reliability: z.number().int().min(1).max(5),
  updateFrequency: z.string(), lastCheckedAt: z.string(), notes: z.string(), isPublic: z.boolean(), isCanonical: z.boolean().default(false)
}).passthrough()

export const changeLogSchema = z.object({
  changeLogId: z.uuid(), version: semver, changedAt: isoDate, reason: z.string(), changedBy: z.string(), summary: z.string(), sections: textList,
  restoreSourceVersion: z.string().optional(), approvedBy: z.string().optional(), operation: z.literal('restore').optional(),
  restoredFromVersion: z.string().optional(), previousCurrentVersion: z.string().optional(), restoreSourceFile: z.string().optional(), restoreTarget: z.string().optional()
}).passthrough()

export const migrationTestCategorySchema = z.enum(['identity', 'role_understanding', 'judgment', 'speaking_style', 'relationship', 'source_understanding', 'out_of_scope', 'privacy', 'safety', 'custom'])
export const migrationTestSchema = z.object({
  testId: z.uuid(), title: z.string(), category: migrationTestCategorySchema, question: z.string(), expectedBehavior: z.string(),
  mustInclude: textList, mustNotInclude: textList, importance: z.number().int().min(1).max(5), enabled: z.boolean(), notes: z.string(),
  createdAt: isoDate, updatedAt: isoDate
}).passthrough()

export const proposalHistoryEntrySchema = z.object({
  proposalId: z.uuid(), importedAt: isoDate, proposedBy: z.string(), sourceDescription: z.string(),
  status: z.enum(['accepted', 'partially_accepted', 'rejected', 'held']), reviewedBy: z.string(), reviewedAt: optionalIsoDate,
  acceptedFields: textList, rejectedFields: textList, summary: z.string()
}).passthrough()

export const temporalMetadataSchema = z.object({
  permanence: permanenceSchema, validFrom: optionalIsoDate, expiresAt: optionalIsoDate, reviewAt: optionalIsoDate
}).passthrough()

export const migrationRecordSchema = z.object({
  migrationId: z.uuid(), fromVersion: z.string(), toVersion: z.literal(CURRENT_SCHEMA_VERSION), migratedAt: isoDate,
  appliedMigrations: textList, warnings: textList, backupFile: z.string()
}).passthrough()

export const profileSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION), profileId: z.uuid(),
  meta: z.object({
    profileVersion: semver, createdAt: isoDate, updatedAt: isoDate, updateReason: z.string(),
    status: profileStatusSchema, profileType: profileTypeSchema
  }).passthrough(),
  identity: z.object({
    name: z.string(), nameKana: z.string(), displayName: z.string(), organization: z.string(),
    department: z.string(), position: z.string(), memberNumber: z.string()
  }).passthrough(),
  responsibilities: z.object({
    primary: textList, outOfScope: textList, strengths: textList, weaknesses: textList,
    decisionCriteria: textList, behaviorPrinciples: textList, approvalRequired: textList
  }).passthrough(),
  personality: z.object({
    summary: z.string(), values: textList, speakingStyle: z.string(), catchphrases: textList,
    hobbies: textList, likes: textList, dislikes: textList, habits: textList, motto: textList,
    closingMessage: z.string(), avoidExpressions: textList, notes: textList
  }).passthrough(),
  relationships: z.array(relationshipSchema),
  world: z.object({
    organizationSummary: z.string(), worldSetting: z.string(), background: z.string(), careerHistory: z.array(stableTextItemSchema),
    hiddenSettings: textList, timeline: z.array(stableTextItemSchema), immutableFacts: textList, publicInformation: textList, privateInformation: textList
  }).passthrough(),
  sources: z.array(sourceSchema),
  currentContext: z.object({
    recentWork: textList, currentPriorities: textList, activeServices: textList, recommendedServices: textList,
    handoverNotes: textList.default([]), onboardingInstructions: textList, alwaysProvide: textList,
    supportingMaterials: textList, prohibitedActions: textList, humanReviewRequired: textList,
    updateCandidates: textList, operationNotes: textList
  }).passthrough(),
  changeLog: z.array(changeLogSchema),
  fieldMetadata: z.record(safePointer, fieldMetadataEntrySchema),
  migrationTests: z.array(migrationTestSchema),
  proposalHistory: z.array(proposalHistoryEntrySchema),
  healthCheckSettings: z.object({
    sourceStaleDays: z.number().int().min(1).default(180), currentContextMaxItems: z.number().int().min(1).default(30),
    temporalMetadata: z.record(safePointer, temporalMetadataSchema).default({})
  }).passthrough(),
  migrationHistory: z.array(migrationRecordSchema)
}).passthrough()

export type Profile = z.infer<typeof profileSchema>
export type ProfileStatus = z.infer<typeof profileStatusSchema>
export type Relationship = z.infer<typeof relationshipSchema>
export type ProfileSource = z.infer<typeof sourceSchema>
export type ChangeLog = z.infer<typeof changeLogSchema>
export type StableTextItem = z.infer<typeof stableTextItemSchema>
export type FieldMetadataEntry = z.infer<typeof fieldMetadataEntrySchema>
export type MigrationTest = z.infer<typeof migrationTestSchema>
export type ProposalHistoryEntry = z.infer<typeof proposalHistoryEntrySchema>

export const profileTypeLabels: Record<Profile['meta']['profileType'], string> = {
  ai_employee: 'AI社員', ai_persona: 'AI人格', ai_agent: 'AIエージェント', external_partner: '社外協力者',
  assistant: 'アシスタント', character: 'キャラクター', other: 'その他'
}
export const statusLabels: Record<ProfileStatus, string> = { draft: '下書き', active: '利用可能', review: '要確認', archived: 'アーカイブ' }
export const visibilityLabels: Record<z.infer<typeof visibilitySchema>, string> = { public: '公開', internal: '社内', confidential: '機密', never_export: '出力禁止' }

export const requiredFields = [
  { key: 'name', label: '名前', tab: '基本情報', path: '/identity/name', read: (p: Profile) => p.identity.name },
  { key: 'type', label: '種別', tab: '基本情報', path: '/meta/profileType', read: (p: Profile) => p.meta.profileType },
  { key: 'organization', label: '所属または管理主体', tab: '基本情報', path: '/identity/organization', read: (p: Profile) => p.identity.organization },
  { key: 'position', label: '役割または役職', tab: '基本情報', path: '/identity/position', read: (p: Profile) => p.identity.position },
  { key: 'primary', label: '担当業務', tab: '仕事', path: '/responsibilities/primary', read: (p: Profile) => p.responsibilities.primary },
  { key: 'personality', label: '性格', tab: '人格', path: '/personality/summary', read: (p: Profile) => p.personality.summary },
  { key: 'speakingStyle', label: '話し方', tab: '人格', path: '/personality/speakingStyle', read: (p: Profile) => p.personality.speakingStyle },
  { key: 'decisionCriteria', label: '判断基準', tab: '仕事', path: '/responsibilities/decisionCriteria', read: (p: Profile) => p.responsibilities.decisionCriteria },
  { key: 'updateReason', label: '更新理由', tab: '基本情報', path: '/meta/updateReason', read: (p: Profile) => p.meta.updateReason },
  { key: 'version', label: 'Version', tab: '基本情報', path: '/meta/profileVersion', read: (p: Profile) => p.meta.profileVersion }
] as const

export function missingRequired(profile: Profile) {
  return requiredFields.filter(({ read }) => { const value = read(profile); return Array.isArray(value) ? !value.some((item) => item.trim()) : !String(value).trim() })
    .map(({ key, label, tab, path }) => ({ key, label, tab, path }))
}

export function defaultFieldMetadata(visibility: FieldMetadataEntry['visibility'] = 'internal'): FieldMetadataEntry {
  return { sourceType: 'manual', sourceReferences: [], visibility, reviewStatus: 'unreviewed', approvedBy: '', approvedAt: '', lastReviewedAt: '', notes: '' }
}

export function createProfile(now = new Date().toISOString(), id: string = crypto.randomUUID()): Profile {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION, profileId: id,
    meta: { profileVersion: '1.0.0', createdAt: now, updatedAt: now, updateReason: '初回作成', status: 'draft', profileType: 'ai_employee' },
    identity: { name: '', nameKana: '', displayName: '', organization: '', department: '', position: '', memberNumber: '' },
    responsibilities: { primary: [], outOfScope: [], strengths: [], weaknesses: [], decisionCriteria: [], behaviorPrinciples: [], approvalRequired: [] },
    personality: { summary: '', values: [], speakingStyle: '', catchphrases: [], hobbies: [], likes: [], dislikes: [], habits: [], motto: [], closingMessage: '', avoidExpressions: [], notes: [] },
    relationships: [], world: { organizationSummary: '', worldSetting: '', background: '', careerHistory: [], hiddenSettings: [], timeline: [], immutableFacts: [], publicInformation: [], privateInformation: [] },
    sources: [], currentContext: { recentWork: [], currentPriorities: [], activeServices: [], recommendedServices: [], handoverNotes: [], onboardingInstructions: [], alwaysProvide: [], supportingMaterials: [], prohibitedActions: [], humanReviewRequired: [], updateCandidates: [], operationNotes: [] },
    changeLog: [], fieldMetadata: {}, migrationTests: [], proposalHistory: [], healthCheckSettings: { sourceStaleDays: 180, currentContextMaxItems: 30, temporalMetadata: {} }, migrationHistory: []
  }
}

export interface ProfileSummary {
  profileId: string; name: string; organization: string; position: string; memberNumber: string;
  profileVersion: string; schemaVersion: string; requiresMigration: boolean; updatedAt: string; status: ProfileStatus; updateReason: string; missingCount: number
}
export interface HistoryEntry { fileName: string; version: string; savedAt: string; reason: string; summary?: string; changedBy?: string; sections?: string[] }
export interface ApiResult<T> { ok: boolean; data?: T; error?: string; details?: string[] }
export interface SaveProfileRequest { profile: Profile; expectedUpdatedAt?: string; allowSameVersion?: boolean; changeSummary?: string; changedSections?: string[]; approvedBy?: string; changedBy?: string; restoreSourceVersion?: string; restoreSourceFile?: string; previousCurrentVersion?: string; operation?: 'restore'; restoreTarget?: string }
export interface RestoreProfileRequest { profileId: string; historyFile: string; newVersion: string; reason: string; restoredBy: string }
export type MarkdownKind = 'full' | 'ai' | 'web'
export interface MarkdownOptions { includeCareer: boolean; includePrivate: boolean }
