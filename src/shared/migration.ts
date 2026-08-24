import { z } from 'zod'
import { createProfile, CURRENT_SCHEMA_VERSION, defaultFieldMetadata, profileSchema, type FieldMetadataEntry, type Profile } from './profile'

const uuidSchema = z.uuid()
const requiredSections = ['meta', 'identity', 'responsibilities', 'personality', 'relationships', 'world', 'sources', 'currentContext', 'changeLog'] as const
const sourceTypes = ['manual', 'ai_proposal', 'imported_json', 'imported_markdown', 'conversation_log', 'local_file', 'external_file', 'migrated', 'unknown'] as const
const visibilities = ['public', 'internal', 'confidential', 'never_export'] as const
const reviewStatuses = ['unreviewed', 'reviewed', 'approved', 'rejected', 'needs_review'] as const
const semverPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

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

function semverValue(value: unknown, fallback: string) {
  return typeof value === 'string' && semverPattern.test(value) ? value : fallback
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function isPlainRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function fillMissing(target: Record<string, any>, fallback: Record<string, any>) {
  for (const [key, value] of Object.entries(fallback)) {
    if (target[key] === undefined) target[key] = structuredClone(value)
    else if (isPlainRecord(target[key]) && isPlainRecord(value)) fillMissing(target[key], value)
  }
}

function optionalDate(value: unknown) {
  return typeof value === 'string' && (value === '' || z.string().datetime({ offset: true }).safeParse(value).success) ? value : ''
}

function formatIssues(error: z.ZodError) {
  return error.issues.slice(0, 12).map((issue) => {
    const path = issue.path.length ? issue.path.join('.') : '(root)'
    return `${path}: ${issue.message}`
  }).join(' / ')
}

function metadataPointer(path: string) {
  if (path.startsWith('/')) return path
  return `/${path.replaceAll('.', '/')}`
}

function normalizeRelationship(item: unknown, makeId: () => string, warnings: string[]) {
  if (typeof item === 'string') {
    warnings.push('relationshipsの文章項目を関係性オブジェクトへ変換しました。')
    return {
      relationshipId: makeId(),
      targetProfileId: '',
      targetName: '',
      type: 'other',
      description: item,
      howToAddress: '',
      evaluationFromTarget: '',
      sharedResponsibilities: [],
      notes: [],
      importance: 3
    }
  }
  const record = isPlainRecord(item) ? item : {}
  return {
    ...record,
    relationshipId: stableId(record.relationshipId, makeId, warnings, 'relationship'),
    targetProfileId: typeof record.targetProfileId === 'string' ? record.targetProfileId : '',
    targetName: typeof record.targetName === 'string' ? record.targetName : '',
    type: typeof record.type === 'string' ? record.type : 'other',
    description: typeof record.description === 'string' ? record.description : '',
    howToAddress: typeof record.howToAddress === 'string' ? record.howToAddress : '',
    evaluationFromTarget: typeof record.evaluationFromTarget === 'string' ? record.evaluationFromTarget : '',
    sharedResponsibilities: stringList(record.sharedResponsibilities),
    notes: stringList(record.notes),
    importance: typeof record.importance === 'number' ? record.importance : 3
  }
}

function normalizeSource(item: unknown, makeId: () => string, warnings: string[], now: string) {
  if (typeof item === 'string') {
    warnings.push('sourcesの文字列項目を情報源オブジェクトへ変換しました。')
    return {
      sourceId: makeId(),
      name: item,
      type: 'local_file',
      location: item,
      purpose: '取り込み元',
      priority: 3,
      reliability: 3,
      updateFrequency: 'as_needed',
      lastCheckedAt: now,
      notes: '',
      isPublic: false,
      isCanonical: false
    }
  }
  const record = isPlainRecord(item) ? item : {}
  return {
    ...record,
    sourceId: stableId(record.sourceId, makeId, warnings, 'source'),
    name: typeof record.name === 'string' ? record.name : '',
    type: enumValue(record.type, ['local_file', 'website', 'google_drive', 'github', 'internal_document', 'conversation_log', 'database', 'other'] as const, 'other'),
    location: typeof record.location === 'string' ? record.location : '',
    purpose: typeof record.purpose === 'string' ? record.purpose : '',
    priority: typeof record.priority === 'number' ? record.priority : 3,
    reliability: typeof record.reliability === 'number' ? record.reliability : 3,
    updateFrequency: typeof record.updateFrequency === 'string' ? record.updateFrequency : 'as_needed',
    lastCheckedAt: typeof record.lastCheckedAt === 'string' ? record.lastCheckedAt : now,
    notes: typeof record.notes === 'string' ? record.notes : '',
    isPublic: typeof record.isPublic === 'boolean' ? record.isPublic : false,
    isCanonical: typeof record.isCanonical === 'boolean' ? record.isCanonical : false
  }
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
  fillMissing(raw, createProfile(now, raw.profileId))
  raw.meta.profileVersion = semverValue(raw.meta.profileVersion, '1.0.0')
  raw.meta.status = enumValue(raw.meta.status, ['draft', 'active', 'review', 'archived'] as const, 'draft')
  raw.meta.profileType = enumValue(raw.meta.profileType, ['ai_employee', 'ai_persona', 'ai_agent', 'external_partner', 'assistant', 'character', 'other'] as const, 'ai_employee')
  raw.relationships = Array.isArray(raw.relationships) ? raw.relationships.map((item: unknown) => normalizeRelationship(item, makeId, warnings)) : []
  raw.sources = Array.isArray(raw.sources) ? raw.sources.map((item: unknown) => normalizeSource(item, makeId, warnings, now)) : []
  raw.changeLog = Array.isArray(raw.changeLog) ? raw.changeLog.map((item: any) => ({ ...item, changeLogId: stableId(item?.changeLogId, makeId, warnings, 'changeLog') })) : []
  raw.world.careerHistory = (Array.isArray(raw.world.careerHistory) ? raw.world.careerHistory : []).map((item: any) => typeof item === 'string' ? { itemId: makeId(), text: item } : { ...item, itemId: stableId(item?.itemId, makeId, warnings, 'careerHistory') })
  raw.world.timeline = (Array.isArray(raw.world.timeline) ? raw.world.timeline : []).map((item: any) => typeof item === 'string' ? { itemId: makeId(), text: item } : { ...item, itemId: stableId(item?.itemId, makeId, warnings, 'timeline') })
  raw.migrationTests = Array.isArray(raw.migrationTests) ? raw.migrationTests : []
  raw.proposalHistory = Array.isArray(raw.proposalHistory) ? raw.proposalHistory : []
  raw.migrationHistory = Array.isArray(raw.migrationHistory) ? raw.migrationHistory : []
  raw.healthCheckSettings = raw.healthCheckSettings && typeof raw.healthCheckSettings === 'object' ? raw.healthCheckSettings : { sourceStaleDays: 180, currentContextMaxItems: 30, temporalMetadata: {} }
  raw.healthCheckSettings.temporalMetadata ??= {}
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
  const metadata: Record<string, unknown> = {}
  if (profile.fieldMetadata && typeof profile.fieldMetadata === 'object') {
    for (const [path, value] of Object.entries(profile.fieldMetadata)) metadata[metadataPointer(path)] = value
  }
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

  if (raw.schemaVersion === CURRENT_SCHEMA_VERSION) {
    const reparsed = profileSchema.safeParse(raw)
    if (!reparsed.success) throw new Error(`Schema ${CURRENT_SCHEMA_VERSION} のJSONとして読み込めません。必須項目の不足または型違いがあります: ${formatIssues(reparsed.error)}。元データは変更されていません。`)
  }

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
