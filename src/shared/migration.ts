import { z } from 'zod'
import { CURRENT_SCHEMA_VERSION, defaultFieldMetadata, profileSchema, type FieldMetadataEntry, type Profile } from './profile'

const uuidSchema = z.uuid()
const requiredSections = ['meta', 'identity', 'responsibilities', 'personality', 'relationships', 'world', 'sources', 'currentContext', 'changeLog'] as const
const sourceTypes = ['manual', 'ai_proposal', 'imported_json', 'imported_markdown', 'conversation_log', 'local_file', 'external_file', 'migrated', 'unknown'] as const
const visibilities = ['public', 'internal', 'confidential', 'never_export'] as const
const reviewStatuses = ['unreviewed', 'reviewed', 'approved', 'rejected', 'needs_review'] as const

export interface MigrationPreview {
  sourceVersion: string
  targetVersion: typeof CURRENT_SCHEMA_VERSION
  appliedMigrations: string[]
  warnings: string[]
  profile: Profile
  requiresMigration: boolean
}

function cloneRecord(input: unknown): Record<string, any> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('プロフィールのルートはJSONオブジェクトである必要があります。')
  return structuredClone(input as Record<string, any>)
}

function stableId(value: unknown, makeId: () => string, warnings: string[], label: string) {
  if (typeof value === 'string' && uuidSchema.safeParse(value).success) return value
  warnings.push(`${label}に安定IDを追加しました。`); return makeId()
}

function stableIsoDate(value: unknown, fallback: string, warnings: string[], label: string) {
  if (typeof value === 'string' && z.string().datetime({ offset: true }).safeParse(value).success) return value
  warnings.push(`${label}に現在日時を追加しました。`); return fallback
}

function enumValue<T extends readonly string[]>(value: unknown, options: T, fallback: T[number]): T[number] {
  return typeof value === 'string' && options.includes(value) ? value : fallback
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function optionalDate(value: unknown) {
  return typeof value === 'string' && (value === '' || z.string().datetime({ offset: true }).safeParse(value).success) ? value : ''
}

function metadataVisibility(path: string) {
  if (path === '/world/publicInformation') return 'public'
  if (['/world/privateInformation', '/world/hiddenSettings', '/currentContext/operationNotes', '/currentContext/handoverNotes'].includes(path)) return 'confidential'
  return 'internal'
}

function normalizeFieldMetadataEntry(path: string, value: unknown): FieldMetadataEntry {
  const fallback = defaultFieldMetadata(metadataVisibility(path))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback
  const record = value as Record<string, unknown>
  return {
    sourceType: enumValue(record.sourceType, sourceTypes, fallback.sourceType),
    sourceReferences: stringList(record.sourceReferences),
    visibility: enumValue(record.visibility, visibilities, fallback.visibility),
    reviewStatus: enumValue(record.reviewStatus, reviewStatuses, fallback.reviewStatus),
    approvedBy: typeof record.approvedBy === 'string' ? record.approvedBy : '',
    approvedAt: optionalDate(record.approvedAt),
    lastReviewedAt: optionalDate(record.lastReviewedAt),
    notes: typeof record.notes === 'string' ? record.notes : ''
  }
}

function repairCurrentSchemaProfile(raw: Record<string, any>, makeId: () => string, now: string): MigrationPreview | undefined {
  if (raw.schemaVersion !== CURRENT_SCHEMA_VERSION) return undefined

  const warnings: string[] = []
  raw.profileId = stableId(raw.profileId, makeId, warnings, 'profileId')
  raw.meta = raw.meta && typeof raw.meta === 'object' && !Array.isArray(raw.meta) ? raw.meta : {}
  raw.meta.createdAt = stableIsoDate(raw.meta.createdAt, now, warnings, 'createdAt')
  raw.meta.updatedAt = stableIsoDate(raw.meta.updatedAt, raw.meta.createdAt || now, warnings, 'updatedAt')
  raw.fieldMetadata = initializeMetadata(raw)
  if (!warnings.length) warnings.push('fieldMetadataを正規化しました。')

  const repaired = profileSchema.safeParse(raw)
  if (!repaired.success) return undefined
  return {
    sourceVersion: CURRENT_SCHEMA_VERSION,
    targetVersion: CURRENT_SCHEMA_VERSION,
    appliedMigrations: warnings.length ? ['現行Schemaの空ID・日時を補完'] : [],
    warnings,
    profile: repaired.data,
    requiresMigration: warnings.length > 0
  }
}

function initializeMetadata(profile: Record<string, any>) {
  const metadata: Record<string, unknown> = profile.fieldMetadata && typeof profile.fieldMetadata === 'object' ? profile.fieldMetadata : {}
  const confidential = ['/world/privateInformation', '/world/hiddenSettings', '/currentContext/operationNotes', '/currentContext/handoverNotes']
  const publicPaths = ['/world/publicInformation']
  const paths = [
    '/identity/name', '/identity/nameKana', '/identity/displayName', '/identity/organization', '/identity/department', '/identity/position', '/identity/memberNumber',
    '/responsibilities/primary', '/responsibilities/outOfScope', '/responsibilities/strengths', '/responsibilities/weaknesses', '/responsibilities/decisionCriteria', '/responsibilities/behaviorPrinciples', '/responsibilities/approvalRequired',
    '/personality/summary', '/personality/values', '/personality/speakingStyle', '/personality/catchphrases', '/personality/hobbies', '/personality/likes', '/personality/dislikes', '/personality/habits', '/personality/motto', '/personality/closingMessage', '/personality/avoidExpressions', '/personality/notes',
    '/world/organizationSummary', '/world/worldSetting', '/world/background', '/world/careerHistory', '/world/hiddenSettings', '/world/timeline', '/world/immutableFacts', '/world/publicInformation', '/world/privateInformation',
    '/currentContext/recentWork', '/currentContext/currentPriorities', '/currentContext/activeServices', '/currentContext/recommendedServices', '/currentContext/handoverNotes', '/currentContext/onboardingInstructions', '/currentContext/alwaysProvide', '/currentContext/supportingMaterials', '/currentContext/prohibitedActions', '/currentContext/humanReviewRequired', '/currentContext/updateCandidates', '/currentContext/operationNotes'
  ]
  for (const [path, value] of Object.entries(metadata)) metadata[path] = normalizeFieldMetadataEntry(path, value)
  for (const path of paths) {
    if (metadata[path]) continue
    metadata[path] = { ...defaultFieldMetadata(publicPaths.includes(path) ? 'public' : confidential.includes(path) ? 'confidential' : 'internal'), sourceType: 'migrated' }
  }
  return metadata
}

export function migrateProfile(input: unknown, options: { makeId?: () => string; now?: string; backupFile?: string } = {}): MigrationPreview {
  const current = profileSchema.safeParse(input)
  if (current.success) return { sourceVersion: CURRENT_SCHEMA_VERSION, targetVersion: CURRENT_SCHEMA_VERSION, appliedMigrations: [], warnings: [], profile: current.data, requiresMigration: false }

  const raw = cloneRecord(input)
  const makeId = options.makeId || (() => crypto.randomUUID())
  const now = options.now || new Date().toISOString()
  const repairedCurrent = repairCurrentSchemaProfile(raw, makeId, now)
  if (repairedCurrent) return repairedCurrent

  const sourceVersion = typeof raw.schemaVersion === 'string' ? raw.schemaVersion : 'unknown'
  if (sourceVersion !== '1.0.0') throw new Error(`Schema ${sourceVersion} は自動移行の対象外です。元データは変更されていません。`)
  for (const section of requiredSections) if (!(section in raw)) throw new Error(`旧プロフィールの必須構造「${section}」が不足しています。元データは変更されていません。`)

  const warnings: string[] = []
  const appliedMigrations = ['fieldMetadataの初期化', '移行テスト領域の追加', '提案履歴領域の追加', '配列要素への安定ID追加', '健診設定と期限管理領域の追加']
  raw.schemaVersion = CURRENT_SCHEMA_VERSION
  raw.profileId = stableId(raw.profileId, makeId, warnings, 'profileId')
  raw.relationships = (Array.isArray(raw.relationships) ? raw.relationships : []).map((item: any) => ({ ...item, relationshipId: stableId(item?.relationshipId, makeId, warnings, 'relationship'), importance: item?.importance ?? 3 }))
  raw.sources = (Array.isArray(raw.sources) ? raw.sources : []).map((item: any) => ({ ...item, sourceId: stableId(item?.sourceId, makeId, warnings, 'source'), isCanonical: item?.isCanonical ?? false }))
  raw.changeLog = (Array.isArray(raw.changeLog) ? raw.changeLog : []).map((item: any) => ({ ...item, changeLogId: stableId(item?.changeLogId, makeId, warnings, 'changeLog') }))
  raw.world.careerHistory = (Array.isArray(raw.world.careerHistory) ? raw.world.careerHistory : []).map((item: any) => typeof item === 'string' ? { itemId: makeId(), text: item } : { ...item, itemId: stableId(item?.itemId, makeId, warnings, 'careerHistory') })
  raw.world.timeline = (Array.isArray(raw.world.timeline) ? raw.world.timeline : []).map((item: any) => typeof item === 'string' ? { itemId: makeId(), text: item } : { ...item, itemId: stableId(item?.itemId, makeId, warnings, 'timeline') })
  raw.currentContext.handoverNotes ??= []
  raw.fieldMetadata = initializeMetadata(raw)
  raw.migrationTests = Array.isArray(raw.migrationTests) ? raw.migrationTests : []
  raw.proposalHistory = Array.isArray(raw.proposalHistory) ? raw.proposalHistory : []
  raw.healthCheckSettings = raw.healthCheckSettings || { sourceStaleDays: 180, currentContextMaxItems: 30, temporalMetadata: {} }
  raw.healthCheckSettings.temporalMetadata ??= {}
  raw.migrationHistory = Array.isArray(raw.migrationHistory) ? raw.migrationHistory : []
  raw.migrationHistory.push({ migrationId: makeId(), fromVersion: sourceVersion, toVersion: CURRENT_SCHEMA_VERSION, migratedAt: now, appliedMigrations, warnings, backupFile: options.backupFile || '' })
  const migrated = profileSchema.safeParse(raw)
  if (!migrated.success) throw new Error(`Schema 1.4.0へ安全に変換できません: ${migrated.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' / ')}`)
  return { sourceVersion, targetVersion: CURRENT_SCHEMA_VERSION, appliedMigrations, warnings, profile: migrated.data, requiresMigration: true }
}
