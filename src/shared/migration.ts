import { z } from 'zod'
import { CURRENT_SCHEMA_VERSION, defaultFieldMetadata, profileSchema, type Profile } from './profile'

const uuidSchema = z.uuid()
const requiredSections = ['meta', 'identity', 'responsibilities', 'personality', 'relationships', 'world', 'sources', 'currentContext', 'changeLog'] as const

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
  const sourceVersion = typeof raw.schemaVersion === 'string' ? raw.schemaVersion : 'unknown'
  if (sourceVersion !== '1.0.0') throw new Error(`Schema ${sourceVersion} は自動移行の対象外です。元データは変更されていません。`)
  for (const section of requiredSections) if (!(section in raw)) throw new Error(`旧プロフィールの必須構造「${section}」が不足しています。元データは変更されていません。`)

  const makeId = options.makeId || (() => crypto.randomUUID())
  const now = options.now || new Date().toISOString()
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
