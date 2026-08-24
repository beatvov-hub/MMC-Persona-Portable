import { CURRENT_SCHEMA_VERSION, profileSchema, type Profile, type ProfileSummary } from '../shared/profile'
import { migrateProfile } from '../shared/migration'

export function extractJsonPayload(raw: string) {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) return fenced[1].trim()
  if (trimmed.startsWith('{')) return trimmed
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first >= 0 && last > first) return trimmed.slice(first, last + 1)
  return trimmed
}

export function parseImportedProfile(raw: string): { profile: Profile; warnings: string[] } {
  let value: unknown
  try {
    value = JSON.parse(extractJsonPayload(raw))
  } catch {
    throw new Error('JSONを解析できません。JSONだけ、または```jsonのコードブロックを貼り付けてください。元データは変更されていません。')
  }

  let parsed: Profile
  let migrationWarnings: string[] = []
  try {
    const migrated = migrateProfile(value)
    parsed = migrated.profile
    migrationWarnings = migrated.warnings
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : '必須構造が不足しています。元データは変更されていません。')
  }

  const known = new Set(Object.keys(profileSchema.shape))
  const warnings = [
    ...migrationWarnings,
    ...Object.keys(value as object).filter((key) => !known.has(key)).map((key) => `未知の項目「${key}」を保持します。`)
  ]
  if ((value as Record<string, unknown>).schemaVersion !== CURRENT_SCHEMA_VERSION) {
    warnings.push(`旧Schema ${(value as Record<string, unknown>).schemaVersion} を${CURRENT_SCHEMA_VERSION}の編集用構造へ変換しました。元データは変更していません。`)
  }
  return { profile: parsed, warnings }
}

export function isDuplicateProfile(profile: Profile, summaries: Pick<ProfileSummary, 'profileId'>[]) {
  return summaries.some((item) => item.profileId === profile.profileId)
}
