import { CURRENT_SCHEMA_VERSION, profileSchema, type Profile, type ProfileSummary } from '../shared/profile'
import { migrateProfile } from '../shared/migration'

export function parseImportedProfile(raw: string): { profile: Profile; warnings: string[] } {
  let value: unknown
  try { value = JSON.parse(raw) } catch { throw new Error('JSONを解析できません。ファイル形式と文字コードを確認してください。元ファイルは変更されていません。') }
  let parsed: Profile
  let migrationWarnings: string[] = []
  try {
    const migrated = migrateProfile(value)
    parsed = migrated.profile
    migrationWarnings = migrated.warnings
  } catch (error) { throw new Error(error instanceof Error ? error.message : '必須構造が不足しています。') }
  const known = new Set(Object.keys(profileSchema.shape))
  const warnings = [...migrationWarnings, ...Object.keys(value as object).filter((key) => !known.has(key)).map((key) => `未知の項目「${key}」を保持します。`)]
  if ((value as Record<string, unknown>).schemaVersion !== CURRENT_SCHEMA_VERSION) warnings.push(`旧Schema ${(value as Record<string, unknown>).schemaVersion} を1.4.0の編集候補へ変換しました。元ファイルは変更していません。`)
  return { profile: parsed, warnings }
}

export function isDuplicateProfile(profile: Profile, summaries: Pick<ProfileSummary, 'profileId'>[]) {
  return summaries.some((item) => item.profileId === profile.profileId)
}
